// Selling a vehicle between two citizens — Mithaq's side.
//
// The Property & Vehicles Authority owns the sale (services/property/src/sales.ts). Mithaq does three
// things: it carries the two citizens' wishes to the Authority THROUGH JISR, it signs the contract with
// the right person's key (the owner, the delegate acting for them, or — for a citizen whose key is on a
// device they did not bring to a service centre — an attestation that they confirmed in person), and it
// keeps the signed contract in that person's documents.
//
// Who may do what:
//   * the owner / the buyer themselves, after a FRESH strong sign-in (passkey, or password + one-time
//     code within the last 15 minutes) — a contract is signed, so a stale session is not enough;
//   * a delegate, only with "vehicles.sell" (to offer or cancel) or "vehicles.buy" (to accept or
//     decline) in their mandate — a renewal mandate never allows a sale;
//   * a service-centre employee, inside a confirmed counter session with the citizen present
//     (services/identity/src/counter.ts), logged with the employee ID.
//
// Mithaq never decides the sale: every check (ownership, a valid registration, one open sale per
// vehicle, the buyer being an adult) belongs to the Authority, and the Authority verifies both
// signatures itself against the public keys Mithaq publishes.
import { CompactSign } from 'jose';
import type { FastifyInstance } from 'fastify';
import type { Db } from '#shared/db.ts';
import { httpError } from '#shared/http.ts';
import { jisrCall } from '#shared/jisr.ts';
import { loadOwnKey, randomId, sha256hex } from '#shared/crypto.ts';
import { requireSession, type Session } from '#shared/session.ts';
import { requestLang, type Lang } from '#shared/lang.ts';
import { ID_SCHEMA } from '#shared/records.ts';
import type { Bilingual } from '#shared/catalog.ts';
import { citizenKey, isDeviceBound } from './citizen.ts';
import { useDelegation } from './delegations.ts';
import { issueActToken, delegateTag } from '#shared/delegation.ts';
import { isStrongRecentSignIn } from './apps.ts';

const RECENT_AUTH_SECONDS = 15 * 60;
export const SALE_SCOPES = { sell: 'vehicles.sell', buy: 'vehicles.buy' } as const;
type Role = 'seller' | 'buyer';

export const saleBody = {
  type: 'object', additionalProperties: false, required: ['buyer_id', 'price'],
  properties: { buyer_id: ID_SCHEMA, price: { type: 'integer', minimum: 1, maximum: 5_000_000 } },
} as const;

/** Who is acting, for whom, and whose key signs. */
export interface SaleActor {
  /** the citizen whose sale it is: the owner when selling, the buyer when buying */
  person: string;
  /** 'self', 'delegate:<id>' or 'employee:<id>' — what the Authority and the audit log see */
  tag: string;
  purpose: 'citizen-self-service' | 'delegated-service' | 'assisted-service';
  /** Mithaq-signed act-as token when it is not the citizen themselves */
  act?: string;
  /** the citizen whose key signs the contract (the delegate signs in their own name) */
  signer: string;
  signerName: Bilingual;
  /** at a service centre the citizen is present, so Mithaq may attest for a device-held key */
  attestIfOnDevice: boolean;
  lang: Lang;
}

const api = <T = any>(a: SaleActor, method: 'GET' | 'POST', path: string, body?: unknown) =>
  jisrCall<T>({ target: 'property', method, path, purpose: a.purpose, subject: a.person, onBehalfOf: a.tag, act: a.act, lang: a.lang, body });

/** The citizen acting for themselves (needs a fresh strong sign-in before a contract is signed). */
function selfActor(s: Session, lang: Lang, fresh = true): SaleActor {
  if (fresh && !isStrongRecentSignIn(s, RECENT_AUTH_SECONDS)) {
    throw httpError(401, 'reauth_required', 'For your security, sign in again before signing a sale contract');
  }
  return { person: s.sub, tag: 'self', purpose: 'citizen-self-service', signer: s.sub, signerName: s.name, attestIfOnDevice: false, lang };
}

// ---------------- Signing the contract ----------------

/** The document the person signs: the contract's hash, which side they are, and which sale. */
const signaturePayload = (x: { saleId: string; plate: string; contractHash: string; role: Role; signer: string; signerName: Bilingual; amr: string[]; extra?: Record<string, unknown> }) => ({
  typ: 'sarab-document-signature',
  title: `عقد بيع مركبة ${x.saleId} — Vehicle sale contract (${x.plate})`,
  doc_sha256: x.contractHash,
  signer: x.signer,
  signer_name: x.signerName,
  signed_at: new Date().toISOString(),
  amr: x.amr,
  sale_id: x.saleId,
  role: x.role,
  ...(x.extra ?? {}),
});

/** Keeps the signed contract in a person's documents ("Sign a document" shows it, and anyone can verify it). */
export async function keepDocument(db: Db, subjects: string[], payload: { title: string; doc_sha256: string }, jws: string): Promise<void> {
  for (const subject of [...new Set(subjects)]) {
    if (!(await db.query('SELECT 1 FROM accounts WHERE subject = $1', [subject])).rowCount) continue;
    await db.query('INSERT INTO signatures (id, subject, title, doc_sha256, jws) VALUES ($1,$2,$3,$4,$5)', [randomId(9), subject, payload.title, payload.doc_sha256, jws]);
  }
}

/**
 * Signs the contract with the signer's own key. When their key lives on their device Mithaq cannot sign:
 * at a service centre (the citizen is present and confirmed with a code) it attests instead, exactly as
 * it does for a delegation mandate; anywhere else the person must sign on their device.
 */
async function signContract(db: Db, a: SaleActor, sale: { id: string; plate: string; contract: string; contract_sha256: string }, role: Role, amr: string[]): Promise<{ jws: string; payload: any }> {
  if (sha256hex(sale.contract) !== sale.contract_sha256) throw httpError(502, 'contract_mismatch', 'The contract text does not match its hash');
  const onDevice = await isDeviceBound(db, a.signer);
  const payload = signaturePayload({ saleId: sale.id, plate: sale.plate, contractHash: sale.contract_sha256, role, signer: a.signer, signerName: a.signerName, amr });
  if (!onDevice) {
    const key = await citizenKey(db, a.signer);
    const jws = await new CompactSign(new TextEncoder().encode(JSON.stringify(payload))).setProtectedHeader({ alg: 'EdDSA', kid: key.kid }).sign(key.privateKey);
    return { jws, payload };
  }
  if (!a.attestIfOnDevice) throw httpError(409, 'device_signature_required', 'Your key is on your device: sign the sale contract there');
  const attested = { ...payload, attested_by: 'mithaq', attestation: 'the citizen confirmed in person at a service centre (device-held key not present)' };
  const own = await loadOwnKey();
  const jws = await new CompactSign(new TextEncoder().encode(JSON.stringify(attested))).setProtectedHeader({ alg: 'EdDSA', kid: own.kid }).sign(own.key);
  return { jws, payload: attested };
}

// ---------------- The operations ----------------

export const listSales = (a: SaleActor) => api(a, 'GET', `/x/persons/${a.person}/vehicle-sales`);

/** Step 1: ask the Authority to check everything and write the contract (nothing is stored yet). */
export const quoteSale = (a: SaleActor, plate: string, body: { buyer_id: string; price: number }) =>
  api(a, 'POST', `/x/vehicles/${encodeURIComponent(plate)}/sales/quote`, body);

/** Step 1+2 in one request from the portal: prepare, sign with the seller's key, create the offer. */
export async function offerSale(db: Db, a: SaleActor, plate: string, body: { buyer_id: string; price: number }, amr: string[]) {
  const q = await quoteSale(a, plate, body);
  if (q.signer !== a.signer) throw httpError(409, 'signer_mismatch', 'The Authority expects a different person to sign');
  const { jws, payload } = await signContract(db, a, { id: q.sale_id, plate, contract: q.contract, contract_sha256: q.contract_sha256 }, 'seller', amr);
  const sale = await api(a, 'POST', `/x/vehicles/${encodeURIComponent(plate)}/sales`, { quote: q.quote, signature: jws });
  await keepDocument(db, [a.person, a.signer], payload, jws);
  return { ...sale, buyer: q.buyer, contract: q.contract };
}

/** The buyer accepts: signs the SAME contract; the Authority verifies both signatures and moves ownership. */
export async function acceptSale(db: Db, a: SaleActor, saleId: string, amr: string[]) {
  const mine = await listSales(a);
  const sale = (mine.buying ?? []).find((x: any) => x.id === saleId);
  if (!sale) throw httpError(404, 'not_found', 'No such offer for you');
  if (sale.status !== 'offered') throw httpError(409, 'sale_not_open', `This sale is ${sale.status}`);
  const { jws, payload } = await signContract(db, a, sale, 'buyer', amr);
  const done = await api(a, 'POST', `/x/vehicle-sales/${encodeURIComponent(saleId)}/accept`, { signature: jws });
  await keepDocument(db, [a.person, a.signer], payload, jws);
  return done;
}

export const declineSale = (a: SaleActor, saleId: string) => api(a, 'POST', `/x/vehicle-sales/${encodeURIComponent(saleId)}/decline`, {});
export const cancelSale = (a: SaleActor, saleId: string) => api(a, 'POST', `/x/vehicle-sales/${encodeURIComponent(saleId)}/cancel`, {});

// ---------------- Device-held keys: the signing ceremony (device-keys.ts) ----------------

export interface SalePrepared { action: 'offer' | 'accept'; sale_id: string; plate: string; quote?: string; buyer_id?: string; price?: number }

/** Prepares exactly what a device key must sign, for a citizen acting for themselves. */
export async function prepareSaleCeremony(db: Db, s: Session, lang: Lang, input: { action: 'offer' | 'accept'; plate?: string; buyer_id?: string; price?: number; sale_id?: string }): Promise<{ payload: Record<string, unknown>; prepared: SalePrepared; contract: string }> {
  const a = selfActor(s, lang);
  if (input.action === 'offer') {
    const plate = String(input.plate ?? '');
    const buyer_id = String(input.buyer_id ?? '');
    const price = Number(input.price);
    if (!plate || !/^1\d{9}$/.test(buyer_id) || !Number.isInteger(price) || price < 1) throw httpError(400, 'validation_error', 'plate, buyer_id and price are required');
    const q = await quoteSale(a, plate, { buyer_id, price });
    return {
      payload: signaturePayload({ saleId: q.sale_id, plate, contractHash: q.contract_sha256, role: 'seller', signer: s.sub, signerName: s.name, amr: [...s.amr, 'device-key'] }),
      prepared: { action: 'offer', sale_id: q.sale_id, plate, quote: q.quote, buyer_id, price },
      contract: q.contract,
    };
  }
  const saleId = String(input.sale_id ?? '');
  const mine = await listSales(a);
  const sale = (mine.buying ?? []).find((x: any) => x.id === saleId);
  if (!sale) throw httpError(404, 'not_found', 'No such offer for you');
  if (sale.status !== 'offered') throw httpError(409, 'sale_not_open', `This sale is ${sale.status}`);
  return {
    payload: signaturePayload({ saleId: sale.id, plate: sale.plate, contractHash: sale.contract_sha256, role: 'buyer', signer: s.sub, signerName: s.name, amr: [...s.amr, 'device-key'] }),
    prepared: { action: 'accept', sale_id: sale.id, plate: sale.plate },
    contract: sale.contract,
  };
}

/** Finishes the ceremony: the device's signature goes to the Authority, and into the citizen's documents. */
export async function completeSaleCeremony(db: Db, s: Session, lang: Lang, prepared: SalePrepared, jws: string, payload: any) {
  const a = selfActor(s, lang, false);   // the passkey check in the ceremony is the fresh confirmation
  const sale = prepared.action === 'offer'
    ? await api(a, 'POST', `/x/vehicles/${encodeURIComponent(prepared.plate)}/sales`, { quote: prepared.quote, signature: jws })
    : await api(a, 'POST', `/x/vehicle-sales/${encodeURIComponent(prepared.sale_id)}/accept`, { signature: jws });
  await keepDocument(db, [s.sub], payload, jws);
  return sale;
}

// ---------------- Routes: the citizen, and a delegate acting for someone ----------------

export function registerVehicleSales(app: FastifyInstance, db: Db): void {
  const tags = ['vehicle sales'];
  const security = [{ session: [] }];
  const saleId = { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 40 } } } as const;
  // Answering an offer takes NO data: the citizen never hands in a signature or a price — Mithaq signs
  // the contract the Authority wrote. Anything else in the body is refused rather than ignored.
  const noBody = { type: 'object', additionalProperties: false, properties: {} } as const;

  app.get('/api/identity/me/vehicle-sales', {
    schema: { tags, security, summary: 'Vehicles I am selling and offers made to me (from the Property & Vehicles Authority, via Jisr)' },
  }, async (req) => {
    const s = await requireSession(req, ['citizen']);
    return listSales(selfActor(s, requestLang(req), false));
  });

  app.post('/api/identity/me/vehicles/:plate/sale', {
    schema: {
      tags, security, summary: 'Offer one of my vehicles to a buyer (I sign the contract with my key; needs a sign-in within 15 minutes)',
      params: { type: 'object', required: ['plate'], properties: { plate: { type: 'string', maxLength: 20 } } }, body: saleBody,
    },
  }, async (req, reply) => {
    const s = await requireSession(req, ['citizen']);
    const { plate } = req.params as { plate: string };
    const out = await offerSale(db, selfActor(s, requestLang(req)), plate, req.body as any, s.amr);
    reply.status(201);
    return out;
  });

  app.post('/api/identity/me/vehicle-sales/:id/accept', {
    schema: { tags, security, summary: 'Accept an offer: sign the same contract; ownership moves at once (needs a sign-in within 15 minutes)', params: saleId, body: noBody },
  }, async (req) => {
    const s = await requireSession(req, ['citizen']);
    return acceptSale(db, selfActor(s, requestLang(req)), (req.params as { id: string }).id, s.amr);
  });

  app.post('/api/identity/me/vehicle-sales/:id/decline', { schema: { tags, security, summary: 'Decline an offer made to me', params: saleId, body: noBody } }, async (req) => {
    const s = await requireSession(req, ['citizen']);
    return declineSale(selfActor(s, requestLang(req), false), (req.params as { id: string }).id);
  });

  app.post('/api/identity/me/vehicle-sales/:id/cancel', { schema: { tags, security, summary: 'Cancel a sale I started, while the buyer has not accepted', params: saleId, body: noBody } }, async (req) => {
    const s = await requireSession(req, ['citizen']);
    return cancelSale(selfActor(s, requestLang(req), false), (req.params as { id: string }).id);
  });

  // ---- A delegate acting for the person who authorised them ----
  /** The delegate's actor, with the mandate scope the operation needs. */
  const asDelegate = async (req: any, delegationId: string, scope: string | string[], fresh: boolean): Promise<SaleActor> => {
    const s = await requireSession(req, ['citizen']);
    if (fresh && !isStrongRecentSignIn(s, RECENT_AUTH_SECONDS)) throw httpError(401, 'reauth_required', 'For your security, sign in again before signing a sale contract');
    const d = await useDelegation(db, s, delegationId, scope);
    return {
      person: d.grantor, tag: delegateTag(s.sub), purpose: 'delegated-service',
      act: await issueActToken({ grantor: d.grantor, delegate: s.sub, scopes: d.scopes, delegationId: d.id, audience: 'property' }),
      signer: s.sub, signerName: s.name, attestIfOnDevice: false, lang: requestLang(req),
    };
  };

  app.get('/api/identity/acting/:id/vehicle-sales', {
    schema: { tags, security, summary: 'As a delegate: the vehicle sales of the person I represent', params: saleId },
  }, async (req) => listSales(await asDelegate(req, (req.params as { id: string }).id, ['assets.view', SALE_SCOPES.sell, SALE_SCOPES.buy], false)));

  app.post('/api/identity/acting/:id/vehicles/:plate/sale', {
    schema: {
      tags, security,
      summary: 'As a delegate with the "vehicles.sell" permission: offer the vehicle for sale and sign the contract (a renewal mandate is not enough)',
      params: { type: 'object', required: ['id', 'plate'], properties: { id: { type: 'string', maxLength: 40 }, plate: { type: 'string', maxLength: 20 } } }, body: saleBody,
    },
  }, async (req, reply) => {
    const s = await requireSession(req, ['citizen']);
    const { id, plate } = req.params as { id: string; plate: string };
    const a = await asDelegate(req, id, SALE_SCOPES.sell, true);
    const out = await offerSale(db, a, plate, req.body as any, s.amr);
    reply.status(201);
    return out;
  });

  app.post('/api/identity/acting/:id/vehicle-sales/:sale/accept', {
    schema: { tags, security, summary: 'As a delegate with the "vehicles.buy" permission: accept an offer made to the person I represent', body: noBody },
  }, async (req) => {
    const s = await requireSession(req, ['citizen']);
    const { id, sale } = req.params as { id: string; sale: string };
    return acceptSale(db, await asDelegate(req, id, SALE_SCOPES.buy, true), sale, s.amr);
  });

  app.post('/api/identity/acting/:id/vehicle-sales/:sale/decline', {
    schema: { tags, security, summary: 'As a delegate with the "vehicles.buy" permission: decline an offer made to the person I represent', body: noBody },
  }, async (req) => {
    const { id, sale } = req.params as { id: string; sale: string };
    return declineSale(await asDelegate(req, id, SALE_SCOPES.buy, false), sale);
  });

  app.post('/api/identity/acting/:id/vehicle-sales/:sale/cancel', {
    schema: { tags, security, summary: 'As a delegate with the "vehicles.sell" permission: cancel a sale of the person I represent', body: noBody },
  }, async (req) => {
    const { id, sale } = req.params as { id: string; sale: string };
    return cancelSale(await asDelegate(req, id, SALE_SCOPES.sell, false), sale);
  });
}
