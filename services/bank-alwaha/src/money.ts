// Bank Al-Waha — money: balances, transaction history, payment requests and personal loans.
//
// The bank is a PRIVATE company and a Jisr member like any other. It therefore:
//   * shows a citizen their own balance only when Mithaq asks for it on that citizen's behalf
//     (purpose citizen-self-service, subject = that citizen) — and that read appears in the citizen's
//     own "who accessed my data", like every other exchange;
//   * accepts a payment request from a business, but tells the business NOTHING about the account: not
//     the balance, not the account number, only whether the request was paid;
//   * moves money only on the citizen's own signature. The authorisation text the bank writes names the
//     payee, the amount and the payment id; the citizen signs its hash in Mithaq after a fresh
//     confirmation (passkey, or password + one-time code), and the bank verifies that signature against
//     the citizen's public keys — which it fetches from Mithaq itself. So an amount changed after the
//     approval, or a signature copied from another payment, never verifies;
//   * debits in ONE conditional UPDATE guarded by `balance >= amount` and a `balance >= 0` CHECK, inside
//     the transaction that writes both transaction rows: two approvals of the same payment at the same
//     moment cannot both succeed, and the balance can never go negative;
//   * decides a loan from PROOFS: "employed: yes/no" and the income bracket, signed by the Ministry of
//     Labor for this bank. The exact salary is not asked for, not received and not stored.
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { compactVerify, decodeProtectedHeader, importJWK, jwtVerify, SignJWT, type CryptoKey, type JWK } from 'jose';
import type { Db } from '#shared/db.ts';
import { tx } from '#shared/db.ts';
import { httpError, S } from '#shared/http.ts';
import { jisrCall, requireJisr, type JisrContext } from '#shared/jisr.ts';
import { loadOwnKey, memberPublicKey, randomId, sha256hex } from '#shared/crypto.ts';
import { emitEvent } from '#shared/events.ts';
import { asLang, type Lang } from '#shared/lang.ts';
import { population } from '#shared/seed.ts';
import { bankingFor, type IncomeBracketCode } from '#shared/seed-ministries.ts';
import { DEALERS } from '#shared/dealers.ts';
import type { Bilingual } from '#shared/catalog.ts';
import { amountText, COUNTRY } from '#shared/catalog.ts';
import { isRoyal, ROYAL_ID } from '#shared/royal.ts';

const ME = 'bank-alwaha';
/** How long a payment request waits for the citizen. */
export const PAYMENT_MINUTES = 30;
/** How long a loan offer waits for the citizen's signature. */
export const LOAN_DAYS = 7;
const MAX_AMOUNT = 5_000_000;
const RATE_PERCENT = 6.5;
const TERMS = [12, 24, 36, 48, 60];
const MIN_LOAN = 5_000;

/** Seeded accounts: this generation marker re-seeds them when the generator changes. */
const SEED_GENERATION = 'balances-3';

const bi = (ar: string, en: string): Bilingual => ({ ar, en });
const ID = { type: 'string', pattern: '^1\\d{9}$' } as const;
const money = { type: 'integer' } as const;

/** The most a bracket can borrow. Derived from the PROOF, never from a salary figure. */
const LOAN_LIMIT: Record<IncomeBracketCode, number> = { none: 0, under_5k: 25_000, '5k_10k': 60_000, '10k_20k': 150_000, over_20k: 400_000 };

// ---------------- Seeding ----------------

/**
 * The limits that stop a citizen holding two loans at once are partial unique indexes. They are a
 * protection for a customer of this bank, not a rule of the republic, and they do not apply to the
 * President's own affairs — so the indexes are rebuilt here to exclude that one ID (royal.ts). Everyone
 * else is still held to one offer and one running loan at a time, by the database itself.
 */
async function royalLoanExemption(db: Db): Promise<void> {
  if (!/^\d{10}$/.test(ROYAL_ID)) throw new Error('ROYAL_ID must be ten digits');
  for (const status of ['offered', 'active']) {
    const name = `loans_one_${status}`;
    const { rows: [idx] } = await db.query('SELECT indexdef FROM pg_indexes WHERE indexname = $1', [name]);
    if (idx && String(idx.indexdef).includes(ROYAL_ID)) continue;
    await db.query(`DROP INDEX IF EXISTS ${name}`);
    await db.query(`CREATE UNIQUE INDEX ${name} ON loans (national_id) WHERE status = '${status}' AND national_id <> '${ROYAL_ID}'`);
  }
}

/** Citizens' accounts (this bank's own records) and one company account per dealership. */
export async function seedAccounts(db: Db): Promise<void> {
  await royalLoanExemption(db);
  const current = (await db.query("SELECT value FROM bank_state WHERE key = 'accounts'")).rows[0]?.value;
  if (current === SEED_GENERATION) return;
  await tx(db, async (c) => {
    // A new generation of seeded balances replaces the old one: the citizens' accounts and their history
    // are rebuilt from the generator (payments and loans of those accounts go with them). Company
    // accounts are kept. Same contract as the vehicle catalog generation in the Property Authority.
    if (current) {
      await c.query('DELETE FROM loans');
      await c.query('DELETE FROM payment_requests');
      await c.query("DELETE FROM transactions WHERE account_number IN (SELECT account_number FROM accounts WHERE holder_kind = 'citizen')");
      await c.query("DELETE FROM accounts WHERE holder_kind = 'citizen'");
      await c.query("UPDATE accounts SET balance = 0 WHERE holder_kind = 'company'");
    }
    for (const d of DEALERS) {
      await c.query(
        `INSERT INTO accounts (account_number, holder_kind, member_id, holder_name, balance) VALUES ($1,'company',$2,$3,0)
         ON CONFLICT (member_id) DO NOTHING`,
        [`SRB10 WAHA ${String(2000 + DEALERS.indexOf(d))} 0000 ${String(1000 + DEALERS.indexOf(d))}`, d.id, d.name],
      );
    }
    for (const p of population()) {
      const seed = bankingFor(p);
      if (!seed) continue;
      // The name is on file because the account was opened with it years ago (the consent flow in
      // index.ts is how a NEW customer hands it over).
      const name = bi(`${p.given_name.ar} ${p.family_name.ar}`, `${p.given_name.en} ${p.family_name.en}`);
      const ins = await c.query(
        `INSERT INTO accounts (account_number, holder_kind, national_id, holder_name, balance, opened_at, unlimited) VALUES ($1,'citizen',$2,$3,$4,$5,$6)
         ON CONFLICT (national_id) DO NOTHING RETURNING account_number`,
        [seed.account_number, p.national_id, name, seed.balance, seed.transactions[0]?.at ?? new Date().toISOString(), seed.unlimited === true],
      );
      if (!ins.rowCount) continue;
      let balance = 0;
      for (const t of seed.transactions) {
        balance += t.direction === 'in' ? t.amount : -t.amount;
        await c.query(
          'INSERT INTO transactions (account_number, at, direction, amount, balance_after, kind, description) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [seed.account_number, t.at, t.direction, t.amount, balance, t.kind, t.description],
        );
      }
    }
    await c.query("INSERT INTO bank_state (key, value) VALUES ('accounts', $1) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now()", [SEED_GENERATION]);
  });
  const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM accounts WHERE holder_kind = 'citizen'");
  console.log(`bank: seeded balances "${SEED_GENERATION}": ${n} citizen accounts`);
}

// ---------------- Views ----------------

const accountView = (a: any) => ({
  account_number: a.account_number, holder_name: a.holder_name, balance: Number(a.balance), currency: a.currency, opened_at: a.opened_at,
  // The Presidential Treasury: no balance to show, and a running total of what it has paid out.
  unlimited: a.unlimited === true, total_spent: Number(a.total_spent ?? 0),
});
const txView = (t: any) => ({
  id: Number(t.id), at: t.at, direction: t.direction, amount: Number(t.amount), balance_after: Number(t.balance_after),
  kind: t.kind, description: t.description, counterparty: t.counterparty ?? null, reference: t.reference ?? null,
});
const paymentView = (r: any) => ({
  id: r.id, payee: r.payee_member, payee_name: memberName(r.payee_member), amount: Number(r.amount), description: r.description,
  reference: r.reference, status: r.status, reason: r.reason, contract: r.contract, contract_sha256: r.contract_sha256,
  signed_by: r.signed_by, created_at: r.created_at, expires_at: r.expires_at, decided_at: r.decided_at,
});
const loanView = (r: any) => ({
  id: r.id, amount: Number(r.amount), term_months: r.term_months, rate_percent: Number(r.rate_percent),
  monthly_payment: Number(r.monthly_payment), total_payable: Number(r.total_payable), status: r.status, reason: r.reason,
  employed: r.employed, income_bracket: r.income_bracket, max_amount: r.max_amount === null ? null : Number(r.max_amount),
  agreement: r.agreement, agreement_sha256: r.agreement_sha256,
  created_at: r.created_at, expires_at: r.expires_at, decided_at: r.decided_at, disbursed_at: r.disbursed_at,
});

const PAYMENT_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' }, payee: { type: 'string' }, payee_name: S.bilingual, amount: money, description: S.bilingual,
    reference: { type: ['string', 'null'] }, status: { type: 'string', enum: ['pending', 'paid', 'declined', 'refused', 'expired'] },
    reason: { type: ['string', 'null'] }, contract: { type: 'string' }, contract_sha256: { type: 'string' },
    signed_by: { type: ['string', 'null'] }, created_at: { type: 'string' }, expires_at: { type: 'string' }, decided_at: { type: ['string', 'null'] },
  },
} as const;
const LOAN_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' }, amount: money, term_months: { type: 'integer' }, rate_percent: { type: 'number' },
    monthly_payment: money, total_payable: money,
    status: { type: 'string', enum: ['offered', 'declined', 'active', 'cancelled', 'expired'] }, reason: { type: 'string' },
    employed: { type: ['boolean', 'null'] }, income_bracket: { anyOf: [S.bilingual, { type: 'null' }] }, max_amount: { type: ['integer', 'null'] },
    agreement: { type: 'string' }, agreement_sha256: { type: 'string' },
    created_at: { type: 'string' }, expires_at: { type: 'string' }, decided_at: { type: ['string', 'null'] }, disbursed_at: { type: ['string', 'null'] },
  },
} as const;

/** Names of the businesses this bank deals with (from the shared company list). */
export function memberName(id: string): Bilingual {
  const d = DEALERS.find((x) => x.id === id);
  return d ? d.name : bi(id, id);
}

// ---------------- Who is asking ----------------

const subjectOf = (ctx: JisrContext): string => {
  if (!ctx.subject) throw httpError(400, 'subject_required', 'This request must declare the person it is about');
  return ctx.subject;
};

/** Only Mithaq may act for a citizen, and only for the citizen the request is about. */
function citizenAction(ctx: JisrContext, id: string): string {
  if (ctx.client !== 'mithaq') throw httpError(403, 'mithaq_only', 'Only Mithaq may act for a citizen');
  if (ctx.onBehalfOf !== 'self') throw httpError(403, 'self_only', 'Only the account holder themselves can do this');
  if (subjectOf(ctx) !== id) throw httpError(403, 'subject_mismatch', 'Declared subject does not match');
  return id;
}

async function accountOf(c: PoolClient | Db, nationalId: string, lock = false) {
  const r = (await c.query(`SELECT * FROM accounts WHERE national_id = $1 AND holder_kind = 'citizen'${lock ? ' FOR UPDATE' : ''}`, [nationalId])).rows[0];
  if (!r) throw httpError(404, 'no_account', 'There is no Bank Al-Waha account for this person');
  return r;
}

// ---------------- Signatures (the citizen's own key, verified by this bank) ----------------

/** A citizen's public signing keys, straight from Mithaq (purpose signature-check). */
async function citizenKeys(id: string): Promise<{ kid: string; public_jwk: JWK }[]> {
  const r = await jisrCall<{ keys: { kid: string; public_jwk: JWK }[] }>({
    target: 'mithaq', method: 'GET', path: `/x/citizens/${id}/signing-keys`, purpose: 'signature-check', subject: id,
  });
  return r.keys ?? [];
}

/**
 * Verifies the citizen's signature on a document this bank wrote. The signature must be made with that
 * citizen's own key, cover exactly the stored text, and name this very payment/loan and amount.
 */
async function verifySignature(jws: string, expect: { signer: string; docHash: string; kind: 'payment' | 'loan'; id: string; amount: number }): Promise<string> {
  let kid: string | undefined;
  try { kid = decodeProtectedHeader(jws).kid; } catch { throw httpError(400, 'signature_invalid', 'That is not a signature'); }
  if (!kid?.startsWith('citizen:')) throw httpError(400, 'signature_invalid', 'The authorisation must be signed with the citizen’s own key');
  const key = (await citizenKeys(expect.signer)).find((k) => k.kid === kid);
  if (!key) throw httpError(400, 'signature_invalid', 'The signature was not made with a key of that citizen');
  let payload: any;
  try {
    const v = await compactVerify(jws, (await importJWK(key.public_jwk, (key.public_jwk.alg as string) ?? 'EdDSA')) as CryptoKey);
    payload = JSON.parse(new TextDecoder().decode(v.payload));
  } catch (e) {
    throw httpError(400, 'signature_invalid', `The signature does not verify: ${(e as Error).message}`);
  }
  if (payload?.typ !== 'sarab-document-signature') throw httpError(400, 'signature_invalid', 'The signature is not over a document');
  if (payload.signer !== expect.signer) throw httpError(400, 'signature_invalid', 'The signature names a different signer');
  if (payload[`${expect.kind}_id`] !== expect.id) throw httpError(400, 'signature_invalid', `The signature belongs to a different ${expect.kind}`);
  if (Number(payload.amount) !== expect.amount) throw httpError(400, 'amount_changed', 'The signed amount is not the amount of this request');
  if (payload.doc_sha256 !== expect.docHash) throw httpError(400, 'document_changed', 'The signed text is not the text of this request');
  return payload.signer as string;
}

// ---------------- The documents the citizen signs ----------------

function paymentText(x: { id: string; payee: Bilingual; payer: string; amount: number; what: Bilingual; reference: string | null; date: string }): string {
  return [
    `أمر دفع — بنك الواحة (${COUNTRY.ar})`,
    `رقم أمر الدفع: ${x.id}`,
    `المستفيد: ${x.payee.ar}`,
    `المبلغ: ${amountText(x.amount, 'ar')}`,
    `البيان: ${x.what.ar}`,
    ...(x.reference ? [`مرجع الطلب: ${x.reference}`] : []),
    `هوية الدافع: ${x.payer}`,
    `التاريخ: ${x.date}`,
    'بتوقيعي على هذا النص بمفتاحي الشخصي، أصرّح للبنك بخصم هذا المبلغ من حسابي وتحويله إلى المستفيد المذكور. لا يُخصم أي مبلغ آخر بموجب هذا التوقيع.',
    '—',
    `Payment authorisation — Bank Al-Waha (${COUNTRY.en})`,
    `Payment no.: ${x.id}`,
    `Payee: ${x.payee.en}`,
    `Amount: ${amountText(x.amount, 'en')}`,
    `For: ${x.what.en}`,
    ...(x.reference ? [`Order reference: ${x.reference}`] : []),
    `Payer national ID: ${x.payer}`,
    `Date: ${x.date}`,
    'By signing this exact text with my personal key I authorise the bank to debit this amount from my account and pay it to the payee named above. No other amount may be taken on this signature.',
  ].join('\n');
}

function loanText(x: { id: string; borrower: string; amount: number; term: number; monthly: number; total: number; date: string; royal?: boolean }): string {
  return [
    `عقد تمويل شخصي — بنك الواحة (${COUNTRY.ar})`,
    `رقم العقد: ${x.id}`,
    `هوية المقترض: ${x.borrower}`,
    `مبلغ التمويل: ${amountText(x.amount, 'ar')}`,
    `المدة: ${x.term} شهرًا`,
    `القسط الشهري: ${amountText(x.monthly, 'ar')}`,
    `إجمالي المبلغ المستحق: ${amountText(x.total, 'ar')} (نسبة ${RATE_PERCENT}% سنويًا)`,
    `التاريخ: ${x.date}`,
    x.royal
      ? 'بُني القرار على الخزينة الرئاسية: لم يطلب البنك أي إثبات عمل أو دخل.'
      : 'بُني القرار على إثباتات فقط: "على رأس العمل: نعم" وفئة الدخل، موقَّعتين من وزارة العمل. لم يطّلع البنك على راتبك الفعلي.',
    'بتوقيعي على هذا النص بمفتاحي الشخصي أقبل التمويل بشروطه، ويُودع المبلغ في حسابي فورًا.',
    '—',
    `Personal loan agreement — Bank Al-Waha (${COUNTRY.en})`,
    `Agreement no.: ${x.id}`,
    `Borrower national ID: ${x.borrower}`,
    `Loan amount: ${amountText(x.amount, 'en')}`,
    `Term: ${x.term} months`,
    `Monthly payment: ${amountText(x.monthly, 'en')}`,
    `Total payable: ${amountText(x.total, 'en')} (${RATE_PERCENT}% a year)`,
    `Date: ${x.date}`,
    x.royal
      ? 'The decision rests on the Presidential Treasury: the bank asked for no employment or income proof.'
      : 'The decision used proofs only: "employed: yes" and an income bracket, both signed by the Ministry of Labor. The bank never saw your actual salary.',
    'By signing this exact text with my personal key I accept the loan on these terms; the amount is paid into my account at once.',
  ].join('\n');
}

// ---------------- The receipt the bank hands the payee ----------------

/** A signed fact: this payment moved this amount from this payer to this payee. */
async function issueReceipt(p: { id: string; payer: string; payee: string; amount: number; reference: string | null }): Promise<string> {
  const own = await loadOwnKey();
  return new SignJWT({ payment_id: p.id, payer: p.payer, payee: p.payee, amount: p.amount, reference: p.reference, paid_at: new Date().toISOString() })
    .setProtectedHeader({ alg: 'EdDSA', kid: own.kid, typ: 'sarab-payment-receipt+jwt' })
    .setIssuer(ME).setAudience(p.payee).setIssuedAt().setExpirationTime('24h')
    .sign(own.key);
}

// ---------------- Employment proof (Labor), and adulthood (Mithaq) ----------------

interface EmploymentProof { employed: boolean; bracket: IncomeBracketCode; bracket_label: Bilingual }

async function employmentProof(id: string): Promise<EmploymentProof> {
  const answer = await jisrCall<{ national_id: string; proof: string }>({
    target: 'labor', method: 'GET', path: `/x/persons/${id}/employment-proof`, purpose: 'loan-assessment', subject: id,
  });
  let claims: any;
  try {
    ({ payload: claims } = await jwtVerify(answer.proof, await memberPublicKey('labor'), { issuer: 'labor', audience: ME, typ: 'sarab-proof+jwt' }));
  } catch (e) {
    throw httpError(502, 'proof_invalid', `The employment proof from the Ministry of Labor could not be verified: ${(e as Error).message}`);
  }
  if (claims.sub !== id) throw httpError(502, 'proof_invalid', 'The proof is about a different person');
  if (typeof claims.employed !== 'boolean' || typeof claims.income_bracket !== 'string') throw httpError(502, 'proof_invalid', 'The proof is incomplete');
  // A proof that carried an exact salary would be a policy breach: refuse it rather than use it.
  if ('monthly_income' in claims) throw httpError(502, 'proof_too_much', 'The proof contains an exact salary: refused');
  return { employed: claims.employed, bracket: claims.income_bracket as IncomeBracketCode, bracket_label: claims.income_bracket_label as Bilingual };
}

async function isAdult(id: string): Promise<boolean> {
  const answer = await jisrCall<{ national_id: string; proof: string }>({
    target: 'mithaq', method: 'GET', path: `/x/persons/${id}/adulthood`, purpose: 'adulthood-check', subject: id,
  });
  let claims: any;
  try {
    ({ payload: claims } = await jwtVerify(answer.proof, await memberPublicKey('mithaq'), { issuer: 'mithaq', audience: ME, typ: 'sarab-proof+jwt' }));
  } catch (e) {
    throw httpError(502, 'proof_invalid', `The adulthood proof could not be verified: ${(e as Error).message}`);
  }
  if (claims.sub !== id) throw httpError(502, 'proof_invalid', 'The proof is about a different person');
  return claims.age_over_18 === true && claims.alive === true;
}

// ---------------- Moving money ----------------

/**
 * Debits one account and credits another inside one transaction. Never lets a balance go below zero.
 *
 * The Presidential Treasury is the one account with nothing to run down: it is not debited, the amount is
 * added to its running total spent instead, and the movement is written to the history like any other.
 */
async function transfer(c: PoolClient, x: { from: string; to: string; amount: number; kind: string; reference: string; out: Bilingual; in: Bilingual; fromParty: Bilingual; toParty: Bilingual }): Promise<void> {
  const spent = await c.query('UPDATE accounts SET total_spent = total_spent + $2 WHERE account_number = $1 AND unlimited RETURNING balance', [x.from, x.amount]);
  let balanceAfter = 0;
  if (!spent.rowCount) {
    const { rows: [debited] } = await c.query(
      'UPDATE accounts SET balance = balance - $2 WHERE account_number = $1 AND balance >= $2 AND NOT unlimited RETURNING balance',
      [x.from, x.amount]);
    if (!debited) throw httpError(409, 'insufficient_funds', 'There is not enough money in the account for this payment');
    balanceAfter = Number(debited.balance);
  }
  const { rows: [credited] } = await c.query('UPDATE accounts SET balance = balance + $2 WHERE account_number = $1 RETURNING balance', [x.to, x.amount]);
  await c.query('INSERT INTO transactions (account_number, direction, amount, balance_after, kind, description, counterparty, reference) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    [x.from, 'out', x.amount, balanceAfter, x.kind, x.out, x.toParty, x.reference]);
  await c.query('INSERT INTO transactions (account_number, direction, amount, balance_after, kind, description, counterparty, reference) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    [x.to, 'in', x.amount, Number(credited.balance), x.kind, x.in, x.fromParty, x.reference]);
}

// ---------------- Routes ----------------

export function registerMoney(app: FastifyInstance, db: Db): void {
  const tags = ['money (via Jisr only)'];
  const sec = [{ jisr: [] }];

  // ---- What the citizen sees: balance, history, what is waiting for them ----
  app.get('/x/persons/:id/banking', {
    schema: {
      tags, security: sec, summary: 'A citizen’s own account: balance, recent transactions, payment requests and loans',
      params: { type: 'object', required: ['id'], properties: { id: ID } },
      response: {
        200: {
          type: 'object',
          properties: {
            national_id: { type: 'string' },
            account: { anyOf: [{ type: 'object', properties: { account_number: { type: 'string' }, holder_name: S.bilingual, balance: money, currency: { type: 'string' }, opened_at: { type: 'string' }, unlimited: { type: 'boolean' }, total_spent: money } }, { type: 'null' }] },
            transactions: { type: 'array', items: { type: 'object', properties: {
              id: { type: 'integer' }, at: { type: 'string' }, direction: { type: 'string', enum: ['in', 'out'] }, amount: money,
              balance_after: money, kind: { type: 'string' }, description: S.bilingual, counterparty: { anyOf: [S.bilingual, { type: 'null' }] }, reference: { type: ['string', 'null'] } } } },
            payment_requests: { type: 'array', items: PAYMENT_SCHEMA },
            loans: { type: 'array', items: LOAN_SCHEMA },
            loan_terms: { type: 'object', properties: { terms: { type: 'array', items: { type: 'integer' } }, rate_percent: { type: 'number' }, min_amount: money, max_amount: money } },
          },
        },
      },
    },
  }, async (req) => {
    const ctx = requireJisr(req);
    const { id } = req.params as { id: string };
    if (ctx.client !== 'mithaq') throw httpError(403, 'mithaq_only', 'Only Mithaq may ask for a citizen’s own banking view');
    if (ctx.purpose !== 'citizen-self-service' || ctx.onBehalfOf !== 'self' || subjectOf(ctx) !== id) {
      throw httpError(403, 'self_only', 'An account can only be shown to its own holder');
    }
    const a = (await db.query("SELECT * FROM accounts WHERE national_id = $1 AND holder_kind = 'citizen'", [id])).rows[0] ?? null;
    const { rows: txs } = a ? await db.query('SELECT * FROM transactions WHERE account_number = $1 ORDER BY at DESC, id DESC LIMIT 25', [a.account_number]) : { rows: [] };
    const { rows: pays } = await db.query("SELECT * FROM payment_requests WHERE payer_id = $1 ORDER BY created_at DESC LIMIT 10", [id]);
    const { rows: loans } = await db.query('SELECT * FROM loans WHERE national_id = $1 ORDER BY created_at DESC LIMIT 10', [id]);
    return {
      national_id: id,
      account: a ? accountView(a) : null,
      transactions: txs.map(txView),
      payment_requests: pays.map(paymentView),
      loans: loans.map(loanView),
      // What this person could ask for at most. No bracket limit applies to the President's own affairs.
      loan_terms: { terms: TERMS, rate_percent: RATE_PERCENT, min_amount: MIN_LOAN, max_amount: isRoyal(id) ? MAX_AMOUNT : LOAN_LIMIT.over_20k },
    };
  });

  // ---- A business asks for money (it learns nothing about the account) ----
  app.post('/x/payments', {
    schema: {
      tags, security: sec, summary: 'A business asks a citizen to pay (the answer says nothing about the account or its balance)',
      body: {
        type: 'object', additionalProperties: false, required: ['payer_id', 'amount', 'description'],
        properties: {
          payer_id: ID, amount: { type: 'integer', minimum: 1, maximum: MAX_AMOUNT },
          description: { type: 'object', additionalProperties: false, required: ['ar', 'en'], properties: { ar: { type: 'string', maxLength: 140 }, en: { type: 'string', maxLength: 140 } } },
          reference: { type: 'string', maxLength: 60 },
        },
      },
      response: { 201: { type: 'object', properties: { payment_id: { type: 'string' }, status: { type: 'string' }, amount: money, expires_at: { type: 'string' }, approve_in: { type: 'string' } } } },
    },
  }, async (req, reply) => {
    const ctx = requireJisr(req);
    const b = req.body as { payer_id: string; amount: number; description: Bilingual; reference?: string };
    if (ctx.purpose !== 'vehicle-payment') throw httpError(403, 'wrong_purpose', 'This route only serves a vehicle payment');
    if (subjectOf(ctx) !== b.payer_id) throw httpError(403, 'subject_mismatch', 'The declared subject is not the payer');
    const payee = (await db.query("SELECT * FROM accounts WHERE member_id = $1 AND holder_kind = 'company'", [ctx.client])).rows[0];
    if (!payee) throw httpError(403, 'not_a_business_customer', 'This business has no account at Bank Al-Waha');
    // The payer must exist as a customer, but the business is told only that the request was created.
    if (!(await db.query("SELECT 1 FROM accounts WHERE national_id = $1 AND holder_kind = 'citizen'", [b.payer_id])).rowCount) {
      throw httpError(422, 'payer_not_a_customer', 'The person named has no account at this bank');
    }
    const id = `PM-${randomId(8)}`;
    const contract = paymentText({
      id, payee: memberName(ctx.client), payer: b.payer_id, amount: b.amount, what: b.description,
      reference: b.reference ?? null, date: new Date().toISOString().slice(0, 10),
    });
    const r = await tx(db, async (c) => {
      const { rows: [row] } = await c.query(
        `INSERT INTO payment_requests (id, payee_member, payee_account, payer_id, amount, description, reference, consent_id, status, lang, contract, contract_sha256, jisr_request_id, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10,$11,$12, now() + make_interval(mins => $13)) RETURNING *`,
        [id, ctx.client, payee.account_number, b.payer_id, b.amount, b.description, b.reference ?? null, ctx.consentId ?? null, asLang(ctx.lang), contract, sha256hex(contract), ctx.requestId, PAYMENT_MINUTES],
      );
      // The citizen is told at once: the request appears in their inbox with a link to approve it.
      await emitEvent(c, 'bank.payment.requested', {
        subjects: [b.payer_id], correlationId: id, lang: asLang(ctx.lang),
        data: { payment_id: id, amount: b.amount, payee: ctx.client, payee_name: memberName(ctx.client), description: b.description, reference: b.reference ?? null, expires_at: row.expires_at, minutes: PAYMENT_MINUTES },
      });
      return row;
    });
    reply.status(201);
    return { payment_id: id, status: 'pending', amount: Number(r.amount), expires_at: r.expires_at, approve_in: 'the citizen approves it in Mithaq' };
  });

  // ---- The payee asks how its own payment request ended ----
  app.get('/x/payment-requests/:id', {
    schema: {
      tags, security: sec, summary: 'The payee checks its own payment request (status and, once paid, the signed receipt)',
      params: { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 40 } } },
    },
  }, async (req) => {
    const ctx = requireJisr(req);
    const { id } = req.params as { id: string };
    const r = (await db.query('SELECT * FROM payment_requests WHERE id = $1', [id])).rows[0];
    if (!r || r.payee_member !== ctx.client) throw httpError(404, 'not_found', 'No such payment request for this business');
    // The payee learns whether it was paid — never why it was not. "Too little money in the account" is
    // between the bank and its customer, so every failure looks the same from outside.
    return { payment_id: r.id, status: r.status, amount: Number(r.amount), reference: r.reference, receipt: r.receipt, decided_at: r.decided_at };
  });

  /** The citizen's own pending request, locked. */
  const pending = async (c: PoolClient, id: string, person: string) => {
    const r = (await c.query('SELECT * FROM payment_requests WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!r || r.payer_id !== person) throw httpError(404, 'not_found', 'No such payment request for this person');
    if (r.status !== 'pending') throw httpError(409, 'not_pending', `This payment request is ${r.status}`, { status: r.status });
    if (new Date(r.expires_at).getTime() < Date.now()) throw httpError(409, 'payment_expired', 'This payment request has expired');
    return r;
  };

  // ---- The citizen approves: their signature moves the money ----
  app.post('/x/payment-requests/:id/approve', {
    schema: {
      tags, security: sec, summary: 'The citizen approves and signs: the amount moves at once (one conditional debit, never below zero)',
      params: { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 40 } } },
      body: { type: 'object', additionalProperties: false, required: ['signature'], properties: { signature: { type: 'string', maxLength: 20_000 } } },
      response: { 200: { type: 'object', properties: { payment: PAYMENT_SCHEMA, balance: money, receipt: { type: 'string' } } }, 409: S.error },
    },
  }, async (req) => {
    const ctx = requireJisr(req);
    const { id } = req.params as { id: string };
    const { signature } = req.body as { signature: string };
    const person = subjectOf(ctx);
    if (ctx.purpose !== 'payment-approval') throw httpError(403, 'wrong_purpose', 'A payment is approved with purpose payment-approval');
    citizenAction(ctx, person);
    const pre = (await db.query('SELECT * FROM payment_requests WHERE id = $1', [id])).rows[0];
    if (!pre || pre.payer_id !== person) throw httpError(404, 'not_found', 'No such payment request for this person');
    if (pre.status !== 'pending') throw httpError(409, 'not_pending', `This payment request is ${pre.status}`, { status: pre.status });
    // The signature is checked before anything is locked: it must cover this payment and this amount.
    const signer = await verifySignature(signature, { signer: person, docHash: pre.contract_sha256, kind: 'payment', id, amount: Number(pre.amount) });
    const receipt = await issueReceipt({ id, payer: person, payee: pre.payee_member, amount: Number(pre.amount), reference: pre.reference });
    const out = await tx(db, async (c) => {
      const r = await pending(c, id, person);
      const acct = await accountOf(c, person, true);
      const amount = Number(r.amount);
      // The Presidential Treasury always has the money; every other account must actually hold it.
      if (!acct.unlimited && Number(acct.balance) < amount) {
        const { rows: [refused] } = await c.query(
          "UPDATE payment_requests SET status = 'refused', reason = 'insufficient_funds', decided_at = now() WHERE id = $1 AND status = 'pending' RETURNING *", [id]);
        await emitEvent(c, 'bank.payment.refused', {
          subjects: [person], correlationId: id, lang: asLang(ctx.lang),
          data: { payment_id: id, amount, payee: r.payee_member, payee_name: memberName(r.payee_member), description: r.description, balance: Number(acct.balance), reference: r.reference },
        });
        return { refused: refused ?? r, balance: Number(acct.balance) };
      }
      // One conditional UPDATE decides it: a replayed approval finds nothing pending.
      const { rows: [paid] } = await c.query(
        `UPDATE payment_requests SET status = 'paid', decided_at = now(), signature = $2, signed_by = $3, receipt = $4
         WHERE id = $1 AND status = 'pending' RETURNING *`, [id, signature, signer, receipt]);
      if (!paid) throw httpError(409, 'not_pending', 'This payment request is no longer pending');
      await transfer(c, {
        from: acct.account_number, to: r.payee_account, amount, kind: 'purchase', reference: id,
        out: bi(`دفع إلى ${memberName(r.payee_member).ar} — ${r.description.ar}`, `Payment to ${memberName(r.payee_member).en} — ${r.description.en}`),
        in: bi(`مبيعات — ${r.description.ar}`, `Sale — ${r.description.en}`),
        fromParty: acct.holder_name, toParty: memberName(r.payee_member),
      });
      const balance = Number((await c.query('SELECT balance FROM accounts WHERE account_number = $1', [acct.account_number])).rows[0].balance);
      await emitEvent(c, 'bank.payment.completed', {
        subjects: [person], correlationId: id, lang: asLang(ctx.lang),
        data: { payment_id: id, amount, payee: r.payee_member, payee_name: memberName(r.payee_member), description: r.description, reference: r.reference, balance },
      });
      return { paid, balance };
    });
    if ('refused' in out) {
      throw httpError(409, 'insufficient_funds', 'There is not enough money in your account for this payment', {
        amount: Number(out.refused.amount), balance: out.balance, status: 'refused', payment_id: id,
      });
    }
    // Tell the payee, so it can hand over the car. It can also ask (GET above) if this call does not land.
    void tellPayee(out.paid.payee_member, id, receipt, person, app.log);
    return { payment: paymentView(out.paid), balance: out.balance, receipt };
  });

  app.post('/x/payment-requests/:id/decline', {
    schema: {
      tags, security: sec, summary: 'The citizen declines a payment request',
      params: { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 40 } } },
      body: { type: 'object', additionalProperties: false, properties: {} },
      response: { 200: { type: 'object', properties: { payment: PAYMENT_SCHEMA } } },
    },
  }, async (req) => {
    const ctx = requireJisr(req);
    const { id } = req.params as { id: string };
    const person = subjectOf(ctx);
    if (ctx.purpose !== 'payment-approval') throw httpError(403, 'wrong_purpose', 'A payment is answered with purpose payment-approval');
    citizenAction(ctx, person);
    return tx(db, async (c) => {
      const r = await pending(c, id, person);
      const { rows: [done] } = await c.query(
        "UPDATE payment_requests SET status = 'declined', reason = 'declined_by_citizen', decided_at = now() WHERE id = $1 AND status = 'pending' RETURNING *", [id]);
      if (!done) throw httpError(409, 'not_pending', 'This payment request is no longer pending');
      await emitEvent(c, 'bank.payment.declined', {
        subjects: [person], correlationId: id, lang: asLang(ctx.lang),
        data: { payment_id: id, amount: Number(r.amount), payee: r.payee_member, payee_name: memberName(r.payee_member), description: r.description, reference: r.reference },
      });
      return { payment: paymentView(done) };
    });
  });

  // ---- Personal loans: decided from proofs only ----
  app.post('/x/loan-applications', {
    schema: {
      tags, security: sec, summary: 'Apply for a personal loan. The bank asks the Ministry of Labor for "employed: yes/no" and an income bracket — never the salary',
      body: {
        type: 'object', additionalProperties: false, required: ['amount', 'term_months'],
        // Anything above the applicant's own limit is DECLINED with a reason ("over_limit"), not
        // rejected as invalid input — and the President has no bracket limit at all.
        properties: { amount: { type: 'integer', minimum: MIN_LOAN, maximum: MAX_AMOUNT }, term_months: { type: 'integer', enum: TERMS } },
      },
      response: { 201: { type: 'object', properties: { loan: LOAN_SCHEMA } }, 409: S.error, 422: S.error },
    },
  }, async (req, reply) => {
    const ctx = requireJisr(req);
    const person = subjectOf(ctx);
    const { amount, term_months } = req.body as { amount: number; term_months: number };
    if (ctx.purpose !== 'loan-application') throw httpError(403, 'wrong_purpose', 'A loan is applied for with purpose loan-application');
    citizenAction(ctx, person);
    // A minor cannot borrow, whatever else is true: a signed "over 18" proof decides it first of all.
    const adult = await isAdult(person);
    const acct = (await db.query("SELECT * FROM accounts WHERE national_id = $1 AND holder_kind = 'citizen'", [person])).rows[0] ?? { account_number: null };
    // "One loan at a time" protects a customer from themselves; it is not a rule the President is held
    // to for his own affairs (the database indexes exempt that one ID too — royalLoanExemption above).
    const royal = isRoyal(person);
    if (!royal && (await db.query("SELECT 1 FROM loans WHERE national_id = $1 AND status IN ('offered','active')", [person])).rowCount) {
      throw httpError(409, 'loan_in_progress', 'You already have a loan offer waiting, or a running loan');
    }
    const id = `LN-${randomId(8)}`;
    const lang = asLang(ctx.lang);
    const date = new Date().toISOString().slice(0, 10);
    const store = async (x: { status: 'offered' | 'declined'; reason: string; employed: boolean | null; bracket: Bilingual | null; max: number | null; monthly: number; total: number; agreement: string }) => {
      const { rows: [r] } = await db.query(
        `INSERT INTO loans (id, national_id, account_number, amount, term_months, rate_percent, monthly_payment, total_payable, status, reason, employed, income_bracket, max_amount, agreement, agreement_sha256, lang, jisr_request_id, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17, now() + make_interval(days => $18)) RETURNING *`,
        [id, person, acct.account_number, amount, term_months, RATE_PERCENT, x.monthly, x.total, x.status, x.reason, x.employed, x.bracket, x.max, x.agreement, sha256hex(x.agreement), lang, ctx.requestId, LOAN_DAYS]);
      return r;
    };
    const refuse = async (reason: string, employed: boolean | null, bracket: Bilingual | null, max: number | null) => {
      const agreement = `طلب تمويل ${id} — مرفوض (${reason})\n—\nLoan application ${id} — declined (${reason})`;
      const r = await store({ status: 'declined', reason, employed, bracket, max, monthly: 0, total: 0, agreement });
      await tx(db, async (c) => {
        await c.query("UPDATE loans SET decided_at = now() WHERE id = $1", [id]);
        await emitEvent(c, 'bank.loan.declined', { subjects: [person], correlationId: id, lang, data: { loan_id: id, amount, term_months, reason, max_amount: max } });
      });
      reply.status(201);
      return { loan: { ...loanView(r), decided_at: new Date().toISOString() } };
    };
    if (!adult) return refuse('under_18', null, null, null);
    // The money has to go somewhere: without an account here, there is nothing to pay it into.
    if (!acct.account_number) return refuse('no_account', null, null, null);
    // The President's own affairs: no income proof is asked for and no bracket limit applies. The bank
    // is lending against the Presidential Treasury, which it can see has no ceiling.
    const proof = royal ? null : await employmentProof(person);
    const max = royal ? MAX_AMOUNT : LOAN_LIMIT[proof!.bracket] ?? 0;
    if (proof && !proof.employed) return refuse('not_employed', false, proof.bracket_label, 0);
    if (proof && amount > max) return refuse('over_limit', true, proof.bracket_label, max);
    const total = Math.round(amount * (1 + (RATE_PERCENT / 100) * (term_months / 12)));
    const monthly = Math.ceil(total / term_months);
    const agreement = loanText({ id, borrower: person, amount, term: term_months, monthly, total, date, royal });
    const r = await store({ status: 'offered', reason: royal ? 'approved_royal' : 'approved', employed: proof ? true : null, bracket: proof?.bracket_label ?? null, max, monthly, total, agreement });
    await tx(db, async (c) => {
      await emitEvent(c, 'bank.loan.approved', {
        subjects: [person], correlationId: id, lang,
        data: { loan_id: id, amount, term_months, monthly_payment: monthly, total_payable: total, rate_percent: RATE_PERCENT, income_bracket: proof?.bracket_label ?? null, expires_at: r.expires_at },
      });
    });
    reply.status(201);
    return { loan: loanView(r) };
  });

  app.post('/x/loans/:id/accept', {
    schema: {
      tags, security: sec, summary: 'Accept a loan offer by signing the agreement: the money is paid into the account at once',
      params: { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 40 } } },
      body: { type: 'object', additionalProperties: false, required: ['signature'], properties: { signature: { type: 'string', maxLength: 20_000 } } },
      response: { 200: { type: 'object', properties: { loan: LOAN_SCHEMA, balance: money } } },
    },
  }, async (req) => {
    const ctx = requireJisr(req);
    const { id } = req.params as { id: string };
    const { signature } = req.body as { signature: string };
    const person = subjectOf(ctx);
    if (ctx.purpose !== 'loan-application') throw httpError(403, 'wrong_purpose', 'A loan is answered with purpose loan-application');
    citizenAction(ctx, person);
    const pre = (await db.query('SELECT * FROM loans WHERE id = $1', [id])).rows[0];
    if (!pre || pre.national_id !== person) throw httpError(404, 'not_found', 'No such loan offer for this person');
    if (pre.status !== 'offered') throw httpError(409, 'not_offered', `This loan is ${pre.status}`, { status: pre.status });
    const signer = await verifySignature(signature, { signer: person, docHash: pre.agreement_sha256, kind: 'loan', id, amount: Number(pre.amount) });
    return tx(db, async (c) => {
      const r = (await c.query('SELECT * FROM loans WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (r.status !== 'offered') throw httpError(409, 'not_offered', `This loan is ${r.status}`, { status: r.status });
      if (new Date(r.expires_at).getTime() < Date.now()) throw httpError(409, 'loan_expired', 'This loan offer has expired');
      const { rows: [done] } = await c.query(
        `UPDATE loans SET status = 'active', decided_at = now(), disbursed_at = now(), signature = $2, signed_by = $3
         WHERE id = $1 AND status = 'offered' RETURNING *`, [id, signature, signer]);
      if (!done) throw httpError(409, 'not_offered', 'This loan offer is no longer open');
      const amount = Number(r.amount);
      const { rows: [credited] } = await c.query('UPDATE accounts SET balance = balance + $2 WHERE account_number = $1 RETURNING balance', [r.account_number, amount]);
      await c.query('INSERT INTO transactions (account_number, direction, amount, balance_after, kind, description, counterparty, reference) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [r.account_number, 'in', amount, Number(credited.balance), 'loan',
          bi(`تمويل شخصي ${id} — إيداع`, `Personal loan ${id} — paid in`), bi('بنك الواحة', 'Bank Al-Waha'), id]);
      await emitEvent(c, 'bank.loan.disbursed', {
        subjects: [person], correlationId: id, lang: asLang(ctx.lang),
        data: { loan_id: id, amount, term_months: r.term_months, monthly_payment: Number(r.monthly_payment), balance: Number(credited.balance) },
      });
      return { loan: loanView(done), balance: Number(credited.balance) };
    });
  });

  app.post('/x/loans/:id/decline', {
    schema: {
      tags, security: sec, summary: 'Turn down a loan offer',
      params: { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 40 } } },
      body: { type: 'object', additionalProperties: false, properties: {} },
      response: { 200: { type: 'object', properties: { loan: LOAN_SCHEMA } } },
    },
  }, async (req) => {
    const ctx = requireJisr(req);
    const { id } = req.params as { id: string };
    const person = subjectOf(ctx);
    if (ctx.purpose !== 'loan-application') throw httpError(403, 'wrong_purpose', 'A loan is answered with purpose loan-application');
    citizenAction(ctx, person);
    const { rows: [done] } = await db.query(
      `UPDATE loans SET status = 'cancelled', decided_at = now() WHERE id = $1 AND national_id = $2 AND status = 'offered' RETURNING *`, [id, person]);
    if (!done) throw httpError(409, 'not_offered', 'There is no loan offer of yours waiting for an answer');
    return { loan: loanView(done) };
  });
}

/** Hands the payee its signed receipt (through Jisr, audited). Best effort: the payee can also ask. */
async function tellPayee(payee: string, paymentId: string, receipt: string, payer: string, log: { warn: (o: object, m: string) => void }): Promise<void> {
  try {
    await jisrCall({ target: payee, method: 'POST', path: `/x/payments/${encodeURIComponent(paymentId)}/settled`, purpose: 'vehicle-payment', subject: payer, body: { receipt } });
  } catch (err) {
    log.warn({ err, payee, paymentId }, 'bank: could not tell the payee about a completed payment (it can still ask)');
  }
}

// ---------------- Housekeeping ----------------

/** Payment requests nobody answered, and loan offers nobody signed, expire. Runs every minute. */
export async function expireStale(db: Db): Promise<{ payments: number; loans: number }> {
  const p = await db.query("UPDATE payment_requests SET status = 'expired', reason = 'not_answered', decided_at = expires_at WHERE status = 'pending' AND expires_at < now()");
  const l = await db.query("UPDATE loans SET status = 'expired', decided_at = expires_at WHERE status = 'offered' AND expires_at < now()");
  return { payments: p.rowCount ?? 0, loans: l.rowCount ?? 0 };
}

export function startExpiry(db: Db, log: { error: (o: object, m: string) => void; info: (o: object, m: string) => void }): void {
  const run = () => expireStale(db)
    .then(({ payments, loans }) => { if (payments || loans) log.info({ payments, loans }, 'bank: stale payment requests and loan offers expired'); })
    .catch((err) => log.error({ err }, 'bank: expiry sweep failed'));
  run();
  setInterval(run, 60_000).unref();
}
