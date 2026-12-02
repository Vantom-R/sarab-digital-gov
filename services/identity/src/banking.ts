// The citizen's money at Bank Al-Waha — Mithaq's side.
//
// The bank owns the account (services/bank-alwaha/src/money.ts). Mithaq does three things:
//   * it shows the citizen their own balance, history, payment requests and loans, by asking the bank
//     THROUGH JISR on their behalf (so the read is signed, policy-checked, written to the audit chain,
//     and visible in the citizen's own "who accessed my data");
//   * it signs the bank's authorisation text with the citizen's own key, after a FRESH confirmation
//     (passkey, or password + one-time code within the last 15 minutes) — money moves, so a stale
//     session is never enough. When the key lives on the citizen's device, the signature is made there
//     in a ceremony (services/identity/src/device-keys.ts); Mithaq cannot sign for them;
//   * it keeps the signed authorisation and the loan agreement in the citizen's documents.
//
// Mithaq never decides anything about the money: the balance, the limit and the loan decision belong to
// the bank, which verifies the citizen's signature itself against the public keys Mithaq publishes.
import { CompactSign } from 'jose';
import type { FastifyInstance } from 'fastify';
import type { Db } from '#shared/db.ts';
import { httpError } from '#shared/http.ts';
import { jisrCall } from '#shared/jisr.ts';
import { requestLang, type Lang } from '#shared/lang.ts';
import { requireSession, type Session } from '#shared/session.ts';
import type { Bilingual } from '#shared/catalog.ts';
import { citizenKey, isDeviceBound } from './citizen.ts';
import { isStrongRecentSignIn } from './apps.ts';
import { keepDocument } from './vehicle-sales.ts';

const RECENT_AUTH_SECONDS = 15 * 60;

type Kind = 'payment' | 'loan';

export interface BankingView {
  national_id: string;
  account: { account_number: string; holder_name: Bilingual; balance: number; currency: string; opened_at: string } | null;
  transactions: unknown[];
  payment_requests: { id: string; status: string; amount: number; contract: string; contract_sha256: string; payee_name: Bilingual }[];
  loans: { id: string; status: string; amount: number; agreement: string; agreement_sha256: string }[];
  loan_terms: { terms: number[]; rate_percent: number; min_amount: number; max_amount: number };
}

const bank = <T = any>(s: Session, lang: Lang, method: 'GET' | 'POST', path: string, purpose: string, body?: unknown) =>
  jisrCall<T>({ target: 'bank-alwaha', method, path, purpose, subject: s.sub, onBehalfOf: 'self', lang, body });

export const myBanking = (s: Session, lang: Lang) =>
  bank<BankingView>(s, lang, 'GET', `/x/persons/${s.sub}/banking`, 'citizen-self-service');

/** Money is about to move: the citizen must have signed in strongly in the last 15 minutes. */
function fresh(s: Session): void {
  if (!isStrongRecentSignIn(s, RECENT_AUTH_SECONDS)) {
    throw httpError(401, 'reauth_required', 'For your security, sign in again before approving a payment or signing a loan');
  }
}

/** What the citizen signs: the hash of the bank's text, which request it is, and the exact amount. */
const authorisationPayload = (x: { kind: Kind; id: string; title: string; docHash: string; amount: number; signer: string; signerName: Bilingual; amr: string[] }) => ({
  typ: 'sarab-document-signature',
  title: x.title,
  doc_sha256: x.docHash,
  signer: x.signer,
  signer_name: x.signerName,
  signed_at: new Date().toISOString(),
  amr: x.amr,
  [`${x.kind}_id`]: x.id,
  amount: x.amount,
});

const titleOf = (kind: Kind, id: string, what: string) => kind === 'payment'
  ? `أمر دفع ${id} — Payment authorisation (${what})`
  : `عقد تمويل شخصي ${id} — Personal loan agreement`;

/** Signs with the citizen's own key. A key that lives on their device must sign there, not here. */
async function signHere(db: Db, s: Session, payload: Record<string, unknown>): Promise<string> {
  if (await isDeviceBound(db, s.sub)) {
    throw httpError(409, 'device_signature_required', 'Your key is on your device: confirm this there');
  }
  const key = await citizenKey(db, s.sub);
  return new CompactSign(new TextEncoder().encode(JSON.stringify(payload)))
    .setProtectedHeader({ alg: 'EdDSA', kid: key.kid })
    .sign(key.privateKey);
}

/** The payment request or loan offer this citizen is about to answer, straight from the bank. */
async function waiting(s: Session, lang: Lang, kind: Kind, id: string) {
  const view = await myBanking(s, lang);
  if (kind === 'payment') {
    const p = (view.payment_requests ?? []).find((x) => x.id === id);
    if (!p) throw httpError(404, 'not_found', 'No such payment request for you');
    if (p.status !== 'pending') throw httpError(409, 'not_pending', `This payment request is ${p.status}`, { status: p.status });
    return { amount: Number(p.amount), doc: p.contract, docHash: p.contract_sha256, what: p.payee_name?.en ?? '' };
  }
  const l = (view.loans ?? []).find((x) => x.id === id);
  if (!l) throw httpError(404, 'not_found', 'No such loan offer for you');
  if (l.status !== 'offered') throw httpError(409, 'not_offered', `This loan is ${l.status}`, { status: l.status });
  return { amount: Number(l.amount), doc: l.agreement, docHash: l.agreement_sha256, what: '' };
}

const act = (kind: Kind, id: string) => kind === 'payment'
  ? { path: `/x/payment-requests/${encodeURIComponent(id)}/approve`, purpose: 'payment-approval' }
  : { path: `/x/loans/${encodeURIComponent(id)}/accept`, purpose: 'loan-application' };

/** Approve a payment / accept a loan: sign the bank's text here, then send the signature to the bank. */
async function confirm(db: Db, s: Session, lang: Lang, kind: Kind, id: string, amr: string[]) {
  const w = await waiting(s, lang, kind, id);
  const payload = authorisationPayload({ kind, id, title: titleOf(kind, id, w.what), docHash: w.docHash, amount: w.amount, signer: s.sub, signerName: s.name, amr });
  const jws = await signHere(db, s, payload);
  const { path, purpose } = act(kind, id);
  const out = await bank(s, lang, 'POST', path, purpose, { signature: jws });
  await keepDocument(db, [s.sub], payload as { title: string; doc_sha256: string }, jws);
  return { ...out, document: { title: payload.title, content: w.doc } };
}

// ---------------- Device-held keys: the ceremony (device-keys.ts) ----------------

export interface BankingPrepared { kind: Kind; id: string; title: string; doc: string }

export async function prepareBankingCeremony(db: Db, s: Session, lang: Lang, input: { kind?: string; id?: string }): Promise<{ payload: Record<string, unknown>; prepared: BankingPrepared }> {
  fresh(s);
  const kind = input.kind === 'loan' ? 'loan' : 'payment';
  const id = String(input.id ?? '');
  if (!id) throw httpError(400, 'validation_error', 'id is required');
  const w = await waiting(s, lang, kind, id);
  const title = titleOf(kind, id, w.what);
  return {
    payload: authorisationPayload({ kind, id, title, docHash: w.docHash, amount: w.amount, signer: s.sub, signerName: s.name, amr: [...s.amr, 'device-key'] }),
    prepared: { kind, id, title, doc: w.doc },
  };
}

export async function completeBankingCeremony(db: Db, s: Session, lang: Lang, prepared: BankingPrepared, jws: string, payload: any) {
  const { path, purpose } = act(prepared.kind, prepared.id);
  const out = await bank(s, lang, 'POST', path, purpose, { signature: jws });
  await keepDocument(db, [s.sub], payload, jws);
  return { ...out, document: { title: prepared.title, content: prepared.doc } };
}

// ---------------- Routes ----------------

export function registerBanking(app: FastifyInstance, db: Db): void {
  const tags = ['banking'];
  const security = [{ session: [] }];
  const idParam = { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 40 } } } as const;
  const noBody = { type: 'object', additionalProperties: false, properties: {} } as const;

  app.get('/api/identity/me/banking', {
    schema: { tags, security, summary: 'My account at Bank Al-Waha: balance, transactions, payment requests and loans (from the bank, via Jisr)' },
  }, async (req) => {
    const s = await requireSession(req, ['citizen']);
    return myBanking(s, requestLang(req));
  });

  app.post('/api/identity/me/payments/:id/approve', {
    schema: { tags, security, summary: 'Approve a payment request: sign the authorisation with my key (needs a sign-in within 15 minutes)', params: idParam, body: noBody },
  }, async (req) => {
    const s = await requireSession(req, ['citizen']);
    fresh(s);
    return confirm(db, s, requestLang(req), 'payment', (req.params as { id: string }).id, s.amr);
  });

  app.post('/api/identity/me/payments/:id/decline', {
    schema: { tags, security, summary: 'Decline a payment request', params: idParam, body: noBody },
  }, async (req) => {
    const s = await requireSession(req, ['citizen']);
    const { id } = req.params as { id: string };
    return bank(s, requestLang(req), 'POST', `/x/payment-requests/${encodeURIComponent(id)}/decline`, 'payment-approval', {});
  });

  app.post('/api/identity/me/loans', {
    schema: {
      tags, security, summary: 'Apply for a personal loan (the bank decides from proofs: employed yes/no and an income bracket)',
      body: { type: 'object', additionalProperties: false, required: ['amount', 'term_months'], properties: { amount: { type: 'integer', minimum: 1, maximum: 5_000_000 }, term_months: { type: 'integer', minimum: 1, maximum: 120 } } },
    },
  }, async (req, reply) => {
    const s = await requireSession(req, ['citizen']);
    const out = await bank(s, requestLang(req), 'POST', '/x/loan-applications', 'loan-application', req.body);
    reply.status(201);
    return out;
  });

  app.post('/api/identity/me/loans/:id/accept', {
    schema: { tags, security, summary: 'Accept a loan offer: sign the agreement with my key; the money is paid in at once (needs a sign-in within 15 minutes)', params: idParam, body: noBody },
  }, async (req) => {
    const s = await requireSession(req, ['citizen']);
    fresh(s);
    return confirm(db, s, requestLang(req), 'loan', (req.params as { id: string }).id, s.amr);
  });

  app.post('/api/identity/me/loans/:id/decline', {
    schema: { tags, security, summary: 'Turn down a loan offer', params: idParam, body: noBody },
  }, async (req) => {
    const s = await requireSession(req, ['citizen']);
    const { id } = req.params as { id: string };
    return bank(s, requestLang(req), 'POST', `/x/loans/${encodeURIComponent(id)}/decline`, 'loan-application', {});
  });
}
