// Selling a vehicle between two citizens — the Property & Vehicles Authority's side.
//
// The Authority owns vehicle records, so it owns the sale: Mithaq only carries the citizens' wishes to it
// through Jisr (every call signed, policy-checked and written to the audit chain), and holds the keys the
// two parties sign with.
//
// The flow, and where each rule is enforced:
//   1. The seller asks for a QUOTE (POST /x/vehicles/:plate/sales/quote). The Authority checks that the
//      seller owns the vehicle, that its registration is valid, that the vehicle has no sale already in
//      progress, that the buyer is not the seller, that the buyer EXISTS and is an ADULT — using an
//      "over 18" proof from Mithaq, never a birth date — and reads the buyer's NAME only (so the seller
//      can confirm it is the right person, and nothing else). It then writes the contract text and
//      returns it together with a short-lived quote signed with its own key. Nothing is stored yet.
//   2. The seller signs that exact contract with their own key and sends it back with the quote
//      (POST /x/vehicles/:plate/sales). One atomic INSERT creates the offer; the partial unique index
//      vehicle_sales_one_open makes "at most one open sale per vehicle" a database guarantee, so two
//      buyers can never both be promised the same car, however the requests race.
//   3. The buyer accepts (POST /x/vehicle-sales/:id/accept) by signing the SAME contract text. The
//      Authority verifies both signatures against the public keys Mithaq publishes, checks that the
//      signed document hash is the contract it stored (so a price changed after signing never verifies),
//      and only then moves ownership — in the same transaction, by one conditional UPDATE, so a replayed
//      acceptance finds the offer no longer open and changes nothing.
//   4. The buyer can decline, the seller can cancel while the offer is open, and an offer nobody answered
//      expires after 72 hours (swept every minute).
//
// A delegate may sell for someone ONLY with the "vehicles.sell" scope in their mandate; a service-centre
// employee may act for a citizen who is present in a confirmed counter session. In both cases the
// Authority checks the Mithaq-signed act-as token itself, as well as Jisr having checked it.
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { compactVerify, decodeProtectedHeader, importJWK, jwtVerify, SignJWT, type CryptoKey, type JWK } from 'jose';
import type { Db } from '#shared/db.ts';
import { tx } from '#shared/db.ts';
import { httpError, S } from '#shared/http.ts';
import { jisrCall, requireJisr, type JisrContext } from '#shared/jisr.ts';
import { loadOwnKey, memberPublicKey, randomId, sha256hex } from '#shared/crypto.ts';
import { actorTag, verifyActToken } from '#shared/delegation.ts';
import { emitEvent } from '#shared/events.ts';
import { asLang, type Lang } from '#shared/lang.ts';
import { isValidNationalId } from '#shared/seed.ts';
import { ID_SCHEMA } from '#shared/records.ts';
import type { Bilingual } from '#shared/catalog.ts';
import { amountText, COUNTRY } from '#shared/catalog.ts';
import { daysLeft, iso, vehicleFields, vehicleView, VEHICLE_SCHEMA } from './vehicle.ts';

/** How long the buyer has to answer. */
export const SALE_HOURS = 72;
/** How long the seller has to sign the contract the Authority just wrote. */
const QUOTE_SECONDS = 600;
const MAX_PRICE = 5_000_000;
const PLATE = { type: 'string', minLength: 3, maxLength: 20 } as const;
const SALE_ID = { type: 'string', pattern: '^VS-[A-Za-z0-9_-]{4,20}$' } as const;

/** Every read of a sale brings its vehicle along. */
const SALE_SELECT = `SELECT s.*, v.make_code, v.model_code, v.body_type, v.year, v.color, v.registration_expiry
  FROM vehicle_sales s JOIN vehicles v ON v.plate = s.plate`;

export interface SaleRow {
  id: string; plate: string; seller_id: string; buyer_id: string; price: number; status: string; lang: Lang;
  contract: string; contract_sha256: string; seller_signature: string; seller_signed_by: string;
  started_by: string; buyer_signature: string | null; buyer_signed_by: string | null; accepted_by: string | null;
  created_at: string; expires_at: string; decided_at: string | null;
  make_code: string; model_code: string; body_type: string | null; year: number; color: Bilingual; registration_expiry: unknown;
}

/** What the APIs return for one sale (the contract text travels with it: both sides sign that exact text). */
export const saleView = (r: SaleRow) => ({
  id: r.id, plate: r.plate, seller_id: r.seller_id, buyer_id: r.buyer_id, price: r.price, status: r.status,
  vehicle: r.make_code ? vehicleView(r) : null,
  contract: r.contract, contract_sha256: r.contract_sha256,
  started_by: r.started_by, accepted_by: r.accepted_by,
  seller_signed_by: r.seller_signed_by, buyer_signed_by: r.buyer_signed_by,
  signatures: { seller: !!r.seller_signature, buyer: !!r.buyer_signature },
  created_at: r.created_at, expires_at: r.expires_at, decided_at: r.decided_at,
});

export const SALE_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' }, plate: { type: 'string' }, seller_id: { type: 'string' }, buyer_id: { type: 'string' },
    price: { type: 'integer' }, status: { type: 'string', enum: ['offered', 'completed', 'declined', 'cancelled', 'expired'] },
    vehicle: VEHICLE_SCHEMA, contract: { type: 'string' }, contract_sha256: { type: 'string' },
    started_by: { type: 'string' }, accepted_by: { type: ['string', 'null'] },
    seller_signed_by: { type: 'string' }, buyer_signed_by: { type: ['string', 'null'] },
    signatures: { type: 'object', properties: { seller: { type: 'boolean' }, buyer: { type: 'boolean' } } },
    seller_name: S.bilingual, buyer_name: S.bilingual,
    created_at: { type: 'string' }, expires_at: { type: 'string' }, decided_at: { type: ['string', 'null'] },
  },
} as const;

/** The person the request is about (Jisr always carries one for these routes). */
const subjectOf = (ctx: JisrContext): string => {
  if (!ctx.subject) throw httpError(400, 'subject_required', 'This request must declare the person it is about');
  return ctx.subject;
};

/** The open offer of a vehicle, if any (used by the record-maintenance screens too). */
export async function openSaleOf(c: PoolClient | Db, plate: string): Promise<{ id: string; buyer_id: string } | null> {
  const r = (await c.query("SELECT id, buyer_id FROM vehicle_sales WHERE plate = $1 AND status = 'offered'", [plate])).rows[0];
  return r ?? null;
}

// ---------------- Who is acting ----------------

interface Acting {
  /** The national ID of the person who must sign (the owner, or the delegate acting for them). */
  signer: string;
  /** 'self', 'delegate:<id>' or 'employee:<id>' — stored and shown to both parties. */
  tag: string;
}

/**
 * Who is acting for `person`, and may they? Only through Mithaq, and only:
 *   * the person themself (citizen-self-service),
 *   * a delegate whose mandate carries `scope` (delegated-service) — for selling that is
 *     "vehicles.sell", which today's renewal mandates deliberately do NOT include,
 *   * a service-centre employee in a confirmed counter session (assisted-service); the citizen is
 *     present, so the citizen's own key signs.
 */
async function acting(ctx: JisrContext, person: string, scope: string): Promise<Acting> {
  if (ctx.client !== 'mithaq') throw httpError(403, 'mithaq_only', 'Vehicle sales must come through Mithaq');
  if (ctx.purpose === 'citizen-self-service' && ctx.onBehalfOf === 'self') return { signer: person, tag: 'self' };
  if (ctx.purpose === 'delegated-service' || ctx.purpose === 'assisted-service') {
    const act = await verifyActToken(ctx.act, { subject: person, audience: 'property', scope });
    const tag = actorTag(act.act);
    if (ctx.onBehalfOf !== tag) throw httpError(403, 'actor_mismatch', 'on_behalf_of does not name the holder of the mandate');
    // A delegate signs in their own name on behalf of the owner; with an employee the citizen is
    // present at the counter and their own key signs.
    return { signer: act.act.kind === 'employee' ? person : act.act.sub, tag };
  }
  throw httpError(403, 'not_allowed', 'Only the owner, a delegate with the "sell" permission, or a service centre may do this');
}

// ---------------- The buyer: an adult who exists, and a name — nothing else ----------------

/**
 * Is the buyer an adult? Mithaq answers with a derived proof ("over 18: yes") signed for this Authority
 * and this person. The Authority never sees, asks for or stores a birth date.
 */
export async function buyerIsAdult(buyer: string): Promise<void> {
  let answer: { national_id: string; proof: string };
  try {
    answer = await jisrCall({ target: 'mithaq', method: 'GET', path: `/x/persons/${buyer}/adulthood`, purpose: 'adulthood-check', subject: buyer });
  } catch (e: any) {
    if (e?.statusCode === 404) throw httpError(422, 'buyer_not_found', 'There is no citizen with that national ID', { problems: [{ field: 'buyer_id', code: 'not_found' }] });
    throw e;
  }
  let claims: any;
  try {
    ({ payload: claims } = await jwtVerify(answer.proof, await memberPublicKey('mithaq'), { issuer: 'mithaq', audience: 'property', typ: 'sarab-proof+jwt' }));
  } catch (e) {
    throw httpError(502, 'proof_invalid', `The adulthood proof from Mithaq could not be verified: ${(e as Error).message}`);
  }
  if (claims.sub !== buyer) throw httpError(502, 'proof_invalid', 'The proof is about a different person');
  if (claims.alive !== true) throw httpError(422, 'buyer_not_eligible', 'The buyer is not a living citizen', { problems: [{ field: 'buyer_id', code: 'not_eligible' }] });
  if (claims.age_over_18 !== true) throw httpError(422, 'buyer_under_18', 'The buyer must be 18 or older', { problems: [{ field: 'buyer_id', code: 'under_18' }] });
}

/** The name of one party — the only thing the other party learns about them (read at the source, audited). */
const names = new Map<string, { name: Bilingual; at: number }>();
async function nameOf(id: string): Promise<Bilingual | null> {
  const hit = names.get(id);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.name;
  try {
    const r = await jisrCall<{ name: Bilingual }>({ target: 'civil-registry', method: 'GET', path: `/x/persons/${id}/name`, purpose: 'ownership-transfer', subject: id });
    names.set(id, { name: r.name, at: Date.now() });
    if (names.size > 2000) names.delete(names.keys().next().value!);
    return r.name;
  } catch {
    return null;
  }
}

// ---------------- The contract ----------------

/** The exact text both parties sign. One document, in both languages, so neither signs a text they cannot read. */
function contractText(x: { id: string; vehicle: ReturnType<typeof vehicleView>; seller: string; buyer: string; price: number; date: string; by: string }): string {
  const v = x.vehicle;
  const onBehalf = x.by.startsWith('delegate:') ? x.by.slice(9) : x.by.startsWith('employee:') ? x.by.slice(9) : '';
  const arBy = x.by === 'self' ? 'المالك نفسه' : x.by.startsWith('delegate:') ? `المفوَّض ${onBehalf} نيابةً عن البائع` : `موظف مركز خدمة (${onBehalf}) بحضور البائع`;
  const enBy = x.by === 'self' ? 'the owner in person' : x.by.startsWith('delegate:') ? `delegate ${onBehalf}, acting for the seller` : `a service-centre employee (${onBehalf}), with the seller present`;
  return [
    `عقد بيع مركبة — ${COUNTRY.ar}`,
    `رقم العقد: ${x.id}`,
    `المركبة: ${v.make.ar} ${v.model.ar} ${v.year} — اللوحة ${v.plate}`,
    `اللون: ${v.color.ar} — نوع الهيكل: ${v.body_type.ar}`,
    `هوية البائع: ${x.seller}`,
    `هوية المشتري: ${x.buyer}`,
    `السعر المتفق عليه: ${amountText(Number(x.price), 'ar')}`,
    `تاريخ العقد: ${x.date}`,
    `بدأ البيع: ${arBy}`,
    'يوقّع الطرفان هذا النص نفسه بمفتاحيهما الشخصيين، ولا تُنقل الملكية إلا بعد التحقق من التوقيعين. تبقى اللوحة كما هي.',
    '—',
    `Vehicle sale contract — ${COUNTRY.en}`,
    `Contract no.: ${x.id}`,
    `Vehicle: ${v.make.en} ${v.model.en} ${v.year} — plate ${v.plate}`,
    `Colour: ${v.color.en} — body type: ${v.body_type.en}`,
    `Seller national ID: ${x.seller}`,
    `Buyer national ID: ${x.buyer}`,
    `Agreed price: ${amountText(Number(x.price), 'en')}`,
    `Contract date: ${x.date}`,
    `Sale started by: ${enBy}`,
    'Both parties sign this exact text with their own personal keys; ownership moves only once both signatures verify. The plate stays with the vehicle.',
  ].join('\n');
}

// ---------------- Signatures ----------------

/** The public keys Mithaq holds for a citizen (current and retired, so an older signature still verifies). */
async function citizenKeys(id: string): Promise<{ kid: string; public_jwk: JWK }[]> {
  const r = await jisrCall<{ keys: { kid: string; public_jwk: JWK }[] }>({
    target: 'mithaq', method: 'GET', path: `/x/citizens/${id}/signing-keys`, purpose: 'signature-check', subject: id,
  });
  return r.keys ?? [];
}

/**
 * Verifies one party's signature on the contract: it must be made with THAT person's own key (or, at a
 * service centre, attested by Mithaq for a citizen whose key is on a device they did not bring), and it
 * must cover exactly the contract text the Authority stored — so a price changed after signing, a
 * signature copied from another sale, or a forged signature all fail here.
 */
async function verifyContractSignature(jws: string, expect: { signer: string; contractHash: string; saleId: string; role: 'seller' | 'buyer'; allowAttested: boolean }): Promise<{ signed_by: string; attested: boolean }> {
  let kid: string | undefined;
  try { kid = decodeProtectedHeader(jws).kid; } catch { throw httpError(400, 'signature_invalid', 'That is not a signature'); }
  let payload: any;
  let attested = false;
  if (kid?.startsWith('citizen:')) {
    const keys = await citizenKeys(expect.signer);
    const key = keys.find((k) => k.kid === kid);
    if (!key) throw httpError(400, 'signature_invalid', 'The signature was not made with a key of that citizen');
    try {
      const v = await compactVerify(jws, (await importJWK(key.public_jwk, (key.public_jwk.alg as string) ?? 'EdDSA')) as CryptoKey);
      payload = JSON.parse(new TextDecoder().decode(v.payload));
    } catch (e) {
      throw httpError(400, 'signature_invalid', `The signature does not verify: ${(e as Error).message}`);
    }
  } else {
    // Mithaq attesting that the citizen confirmed in person (their key lives on a device).
    if (!expect.allowAttested) throw httpError(400, 'signature_invalid', 'The contract must be signed with the citizen’s own key');
    try {
      const v = await compactVerify(jws, await memberPublicKey('mithaq'));
      payload = JSON.parse(new TextDecoder().decode(v.payload));
    } catch (e) {
      throw httpError(400, 'signature_invalid', `The attestation does not verify: ${(e as Error).message}`);
    }
    if (payload?.attested_by !== 'mithaq') throw httpError(400, 'signature_invalid', 'Not a Mithaq attestation');
    attested = true;
  }
  if (payload?.typ !== 'sarab-document-signature') throw httpError(400, 'signature_invalid', 'The signature is not over a document');
  if (payload.sale_id !== expect.saleId || payload.role !== expect.role) throw httpError(400, 'signature_invalid', 'The signature belongs to a different sale');
  if (payload.signer !== expect.signer) throw httpError(400, 'signature_invalid', 'The signature names a different signer');
  if (payload.doc_sha256 !== expect.contractHash) throw httpError(400, 'contract_changed', 'The signed contract is not the contract of this sale');
  return { signed_by: payload.signer as string, attested };
}

// ---------------- Quotes (the contract, before anything is stored) ----------------

interface QuoteClaims { sale_id: string; plate: string; seller: string; buyer: string; price: number; contract_sha256: string; by: string; signer: string; lang: Lang }

async function signQuote(c: QuoteClaims): Promise<string> {
  const own = await loadOwnKey();
  return new SignJWT({ ...c })
    .setProtectedHeader({ alg: 'EdDSA', kid: own.kid, typ: 'sarab-sale-quote+jwt' })
    .setIssuer('property').setAudience('property').setIssuedAt().setExpirationTime(`${QUOTE_SECONDS}s`)
    .sign(own.key);
}

async function readQuote(quote: string): Promise<QuoteClaims> {
  try {
    const { payload } = await jwtVerify(quote, await memberPublicKey('property'), { issuer: 'property', audience: 'property', typ: 'sarab-sale-quote+jwt' });
    return payload as unknown as QuoteClaims;
  } catch {
    throw httpError(409, 'quote_expired', 'This sale was prepared too long ago, or was changed. Start again.');
  }
}

// ---------------- Routes ----------------

export function registerSales(app: FastifyInstance, db: Db): void {
  const tags = ['vehicle sales (via Jisr only)'];
  const sec = [{ jisr: [] }];

  /** The vehicle, if this person owns it and it can be sold. */
  const sellable = async (c: PoolClient | Db, seller: string, plate: string) => {
    const v = (await c.query('SELECT * FROM vehicles WHERE plate = $1 AND owner_id = $2 AND deregistered_at IS NULL', [plate, seller])).rows[0];
    if (!v) throw httpError(404, 'not_found', 'No such vehicle registered to this person');
    if (daysLeft(iso(v.registration_expiry)) < 0) {
      throw httpError(409, 'registration_expired', 'The registration has expired: renew it before selling', { registration_expiry: iso(v.registration_expiry) });
    }
    return v;
  };

  // ---- 1. Prepare: checks, the buyer's name, and the contract to sign (nothing is stored) ----
  app.post('/x/vehicles/:plate/sales/quote', {
    schema: {
      tags, security: sec, summary: 'Prepare a sale: check the seller, the buyer and the vehicle, and write the contract to be signed',
      params: { type: 'object', required: ['plate'], properties: { plate: PLATE } },
      body: { type: 'object', additionalProperties: false, required: ['buyer_id', 'price'], properties: { buyer_id: ID_SCHEMA, price: { type: 'integer', minimum: 1, maximum: MAX_PRICE } } },
    },
  }, async (req) => {
    const ctx = requireJisr(req);
    const { plate } = req.params as { plate: string };
    const { buyer_id, price } = req.body as { buyer_id: string; price: number };
    const seller = subjectOf(ctx);
    const who = await acting(ctx, seller, 'vehicles.sell');
    const v = await sellable(db, seller, plate);
    if (buyer_id === seller) throw httpError(422, 'validation_failed', 'You cannot sell a vehicle to yourself', { problems: [{ field: 'buyer_id', code: 'same_person' }] });
    if (!isValidNationalId(buyer_id)) throw httpError(422, 'validation_failed', 'That national ID is not valid', { problems: [{ field: 'buyer_id', code: 'invalid_id' }] });
    const open = await openSaleOf(db, plate);
    if (open) throw httpError(409, 'sale_in_progress', 'This vehicle already has a sale waiting for the buyer', { sale_id: open.id });
    await buyerIsAdult(buyer_id);
    const buyerName = await nameOf(buyer_id);
    const id = `VS-${randomId(8)}`;
    const vehicle = vehicleView(v);
    const contract = contractText({ id, vehicle, seller, buyer: buyer_id, price, date: new Date().toISOString().slice(0, 10), by: who.tag });
    const contract_sha256 = sha256hex(contract);
    const quote = await signQuote({ sale_id: id, plate, seller, buyer: buyer_id, price, contract_sha256, by: who.tag, signer: who.signer, lang: asLang(ctx.lang) });
    return {
      sale_id: id, quote, contract, contract_sha256, price, vehicle,
      buyer: { national_id: buyer_id, name: buyerName },   // the name only: nothing else about the buyer
      signer: who.signer, started_by: who.tag, hours: SALE_HOURS, expires_in_seconds: QUOTE_SECONDS,
    };
  });

  // ---- 2. Offer: the seller's signature creates the one open sale of this vehicle ----
  app.post('/x/vehicles/:plate/sales', {
    schema: {
      tags, security: sec, summary: `Create the offer: store the seller's signature on the contract (the buyer has ${SALE_HOURS} hours)`,
      params: { type: 'object', required: ['plate'], properties: { plate: PLATE } },
      body: { type: 'object', additionalProperties: false, required: ['quote', 'signature'], properties: { quote: { type: 'string', maxLength: 4000 }, signature: { type: 'string', maxLength: 20_000 } } },
      response: { 201: SALE_SCHEMA },
    },
  }, async (req, reply) => {
    const ctx = requireJisr(req);
    const { plate } = req.params as { plate: string };
    const { quote, signature } = req.body as { quote: string; signature: string };
    const q = await readQuote(quote);
    const seller = subjectOf(ctx);
    const who = await acting(ctx, seller, 'vehicles.sell');
    if (q.plate !== plate || q.seller !== seller || q.by !== who.tag || q.signer !== who.signer) {
      throw httpError(409, 'quote_mismatch', 'This contract was prepared for a different sale');
    }
    // The contract text is rebuilt from the Authority's own data, never taken from the request.
    const v = await sellable(db, q.seller, plate);
    const signed = await verifyContractSignature(signature, {
      signer: q.signer, contractHash: q.contract_sha256, saleId: q.sale_id, role: 'seller', allowAttested: who.tag.startsWith('employee:'),
    });
    const contract = contractText({ id: q.sale_id, vehicle: vehicleView(v), seller: q.seller, buyer: q.buyer, price: q.price, date: new Date().toISOString().slice(0, 10), by: q.by });
    if (sha256hex(contract) !== q.contract_sha256) throw httpError(409, 'quote_expired', 'The vehicle details changed while the contract was being signed. Start again.');
    const row = await tx(db, async (c) => {
      try {
        const { rows: [r] } = await c.query(
          `INSERT INTO vehicle_sales (id, plate, seller_id, buyer_id, price, status, lang, contract, contract_sha256, seller_signature, seller_signed_by, started_by, jisr_request_id, expires_at)
           VALUES ($1,$2,$3,$4,$5,'offered',$6,$7,$8,$9,$10,$11,$12, now() + make_interval(hours => $13)) RETURNING *`,
          [q.sale_id, plate, q.seller, q.buyer, q.price, q.lang, contract, q.contract_sha256, signature, signed.signed_by, q.by, ctx.requestId, SALE_HOURS]);
        await emitEvent(c, 'property.vehicle.sale.offered', {
          subjects: [q.seller, q.buyer], correlationId: q.sale_id, lang: q.lang,
          data: { sale_id: q.sale_id, ...vehicleFields(v), seller_id: q.seller, buyer_id: q.buyer, price: q.price, started_by: q.by, expires_at: r.expires_at },
        });
        return r;
      } catch (e: any) {
        // The partial unique index: another request created the one open sale of this vehicle first.
        if (e?.code === '23505' || e?.code === '23P01') throw httpError(409, 'sale_in_progress', 'This vehicle already has a sale waiting for the buyer');
        throw e;
      }
    });
    reply.status(201);
    return saleView({ ...v, ...row });
  });

  // ---- 3. What a person is selling and buying ----
  app.get('/x/persons/:id/vehicle-sales', {
    schema: {
      tags, security: sec, summary: 'The sales this person is part of, as seller and as buyer (with the other party’s name only)',
      params: { type: 'object', required: ['id'], properties: { id: ID_SCHEMA } },
      response: { 200: { type: 'object', properties: { national_id: { type: 'string' }, selling: { type: 'array', items: SALE_SCHEMA }, buying: { type: 'array', items: SALE_SCHEMA } } } },
    },
  }, async (req) => {
    const ctx = requireJisr(req);
    const { id } = req.params as { id: string };
    if (ctx.subject !== id) throw httpError(403, 'subject_mismatch', 'Declared subject does not match the requested person');
    // Seeing the sales needs only the right to see this person's vehicles, or to sell / buy for them.
    if (ctx.purpose !== 'citizen-self-service' || ctx.onBehalfOf !== 'self') {
      const act = await verifyActToken(ctx.act, { subject: id, audience: 'property' });
      if (ctx.onBehalfOf !== actorTag(act.act)) throw httpError(403, 'actor_mismatch', 'on_behalf_of does not name the holder of the mandate');
      if (!['assets.view', 'vehicles.sell', 'vehicles.buy'].some((sc) => act.scope.includes(sc))) {
        throw httpError(403, 'mandate_scope', 'The mandate does not cover seeing this person’s vehicle sales');
      }
    }
    const { rows } = await db.query(`${SALE_SELECT} WHERE s.seller_id = $1 OR s.buyer_id = $1 ORDER BY s.created_at DESC LIMIT 20`, [id]);
    const withNames = await Promise.all(rows.map(async (r) => ({
      ...saleView(r),
      // Each party sees the other party's name (nothing else about them).
      seller_name: r.seller_id === id ? null : await nameOf(r.seller_id),
      buyer_name: r.buyer_id === id ? null : await nameOf(r.buyer_id),
    })));
    return {
      national_id: id,
      selling: withNames.filter((s) => s.seller_id === id),
      buying: withNames.filter((s) => s.buyer_id === id),
    };
  });

  /** An offer this person may answer, locked for the decision. */
  const openSale = async (c: PoolClient, id: string, side: 'seller' | 'buyer', person: string): Promise<SaleRow> => {
    const r = (await c.query(`${SALE_SELECT} WHERE s.id = $1 FOR UPDATE OF s`, [id])).rows[0];
    if (!r || r[`${side}_id`] !== person) throw httpError(404, 'not_found', 'No such sale for this person');
    if (r.status !== 'offered') throw httpError(409, 'sale_not_open', `This sale is ${r.status}`, { status: r.status });
    if (new Date(r.expires_at).getTime() < Date.now()) throw httpError(409, 'sale_expired', 'This offer has expired');
    return r;
  };

  // ---- 4. The buyer accepts: the second signature moves ownership, in one transaction ----
  app.post('/x/vehicle-sales/:id/accept', {
    schema: {
      tags, security: sec, summary: 'The buyer accepts and signs: both signatures are verified and the vehicle changes owner',
      params: { type: 'object', required: ['id'], properties: { id: SALE_ID } },
      body: { type: 'object', additionalProperties: false, required: ['signature'], properties: { signature: { type: 'string', maxLength: 20_000 } } },
      response: { 200: SALE_SCHEMA },
    },
  }, async (req) => {
    const ctx = requireJisr(req);
    const { id } = req.params as { id: string };
    const { signature } = req.body as { signature: string };
    const buyer = subjectOf(ctx);
    const who = await acting(ctx, buyer, 'vehicles.buy');
    // Read the offer first (outside the transaction) to know what must have been signed.
    const pre = (await db.query(`${SALE_SELECT} WHERE s.id = $1`, [id])).rows[0];
    if (!pre || pre.buyer_id !== buyer) throw httpError(404, 'not_found', 'No such offer for this person');
    if (pre.status !== 'offered') throw httpError(409, 'sale_not_open', `This sale is ${pre.status}`, { status: pre.status });
    const buyerSig = await verifyContractSignature(signature, {
      signer: who.signer, contractHash: pre.contract_sha256, saleId: id, role: 'buyer', allowAttested: who.tag.startsWith('employee:'),
    });
    // The seller's signature is checked again now, so ownership never moves on one valid signature.
    await verifyContractSignature(pre.seller_signature, {
      signer: pre.seller_signed_by, contractHash: pre.contract_sha256, saleId: id, role: 'seller', allowAttested: String(pre.started_by).startsWith('employee:'),
    });
    return tx(db, async (c) => {
      const s = await openSale(c, id, 'buyer', buyer);
      // One conditional UPDATE decides it: a replayed acceptance finds nothing to update.
      const { rows: [done] } = await c.query(
        `UPDATE vehicle_sales SET status = 'completed', decided_at = now(), buyer_signature = $2, buyer_signed_by = $3, accepted_by = $4
         WHERE id = $1 AND status = 'offered' RETURNING *`, [id, signature, buyerSig.signed_by, who.tag]);
      if (!done) throw httpError(409, 'sale_not_open', 'This offer is no longer open');
      const v = (await c.query('SELECT * FROM vehicles WHERE plate = $1 AND owner_id = $2 AND deregistered_at IS NULL FOR UPDATE', [s.plate, s.seller_id])).rows[0];
      if (!v) throw httpError(409, 'owner_changed', 'The seller no longer owns this vehicle');
      await c.query('UPDATE vehicles SET owner_id = $2 WHERE plate = $1', [s.plate, s.buyer_id]);
      await c.query('INSERT INTO transfers (plate, from_id, to_id, actor, jisr_request_id, sale_id) VALUES ($1,$2,$3,$4,$5,$6)',
        [s.plate, s.seller_id, s.buyer_id, who.tag === 'self' ? `citizen:${s.buyer_id}` : who.tag, ctx.requestId, id]);
      await c.query('INSERT INTO record_changes (national_id, action, detail, actor, jisr_request_id) VALUES ($1,$2,$3,$4,$5), ($6,$2,$3,$4,$5)',
        [s.seller_id, 'vehicle.sold', { sale_id: id, plate: s.plate, price: s.price, to_id: s.buyer_id, from_id: s.seller_id }, who.tag === 'self' ? `citizen:${s.buyer_id}` : who.tag, ctx.requestId, s.buyer_id]);
      await emitEvent(c, 'property.vehicle.sold', {
        subjects: [s.seller_id, s.buyer_id], correlationId: id, lang: asLang(ctx.lang),
        data: {
          sale_id: id, ...vehicleFields(s), seller_id: s.seller_id, buyer_id: s.buyer_id, price: s.price,
          contract_sha256: s.contract_sha256, accepted_by: who.tag, started_by: s.started_by,
        },
      });
      return saleView({ ...s, ...done });
    });
  });

  // ---- 5. The buyer declines / the seller cancels ----
  const decide = (route: 'decline' | 'cancel', side: 'buyer' | 'seller', status: 'declined' | 'cancelled', type: string, summary: string) =>
    app.post(`/x/vehicle-sales/:id/${route}`, {
      schema: { tags, security: sec, summary, params: { type: 'object', required: ['id'], properties: { id: SALE_ID } }, response: { 200: SALE_SCHEMA } },
    }, async (req) => {
      const ctx = requireJisr(req);
      const { id } = req.params as { id: string };
      const person = subjectOf(ctx);
      const who = await acting(ctx, person, side === 'buyer' ? 'vehicles.buy' : 'vehicles.sell');
      return tx(db, async (c) => {
        const s = await openSale(c, id, side, person);
        const { rows: [done] } = await c.query(
          `UPDATE vehicle_sales SET status = $2, decided_at = now() WHERE id = $1 AND status = 'offered' RETURNING *`, [id, status]);
        if (!done) throw httpError(409, 'sale_not_open', 'This offer is no longer open');
        await emitEvent(c, type, {
          subjects: [s.seller_id, s.buyer_id], correlationId: id, lang: asLang(ctx.lang),
          data: { sale_id: id, ...vehicleFields(s), seller_id: s.seller_id, buyer_id: s.buyer_id, price: s.price, by: who.tag },
        });
        return saleView({ ...s, ...done });
      });
    });
  decide('decline', 'buyer', 'declined', 'property.vehicle.sale.declined', 'The buyer declines the offer');
  decide('cancel', 'seller', 'cancelled', 'property.vehicle.sale.cancelled', 'The seller cancels the offer (only while the buyer has not accepted)');
}

// ---------------- Offers nobody answered ----------------

/**
 * An offer the buyer never answered expires after 72 hours: the vehicle is free to be sold again and both
 * parties are told. Runs every minute (and from services/property/src/sale-expiry-check.ts in tests).
 */
export async function expireSales(db: Db, onlyId?: string): Promise<number> {
  return tx(db, async (c) => {
    const { rows } = await c.query(
      `UPDATE vehicle_sales SET status = 'expired', decided_at = expires_at
       WHERE status = 'offered' AND expires_at < now() AND ($1::text IS NULL OR id = $1) RETURNING *`, [onlyId ?? null]);
    for (const s of rows) {
      const v = (await c.query('SELECT * FROM vehicles WHERE plate = $1', [s.plate])).rows[0];
      await emitEvent(c, 'property.vehicle.sale.expired', {
        subjects: [s.seller_id, s.buyer_id], correlationId: s.id, lang: asLang(s.lang),
        data: { sale_id: s.id, ...(v ? vehicleFields(v) : { plate: s.plate }), seller_id: s.seller_id, buyer_id: s.buyer_id, price: s.price, hours: SALE_HOURS },
      });
    }
    return rows.length;
  });
}

export function startSaleExpiry(db: Db, log: { error: (o: object, m: string) => void; info: (o: object, m: string) => void }): void {
  const run = () => expireSales(db).then((n) => { if (n) log.info({ n }, 'vehicle sale offers expired'); }).catch((err) => log.error({ err }, 'vehicle sale expiry failed'));
  run();
  setInterval(run, 60_000).unref();
}
