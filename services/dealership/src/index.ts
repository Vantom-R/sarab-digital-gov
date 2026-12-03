// A car dealership — one FICTIONAL private company per container, selling REAL car brands.
//
// Which company this container is comes from DEALER_ID (its slug); everything about it — name, city,
// the makes it represents, the data it declares it needs — is in packages/shared/src/dealers.ts.
//
// A dealership has no privileged access to anything:
//   * to learn who the buyer is it asks through IDHN (consent). The Trade & Consumer Authority caps what
//     the sector may ask for, and Idhn also holds this company to its own declared list. It receives a
//     name, "over 18: yes" and an address — never a birth date;
//   * to be paid it asks the BANK through Jisr. The answer says only whether the request was created;
//     the balance is never shown to it, and the money moves only when the citizen approves the payment
//     in Mithaq with a fresh confirmation and signs the authorisation with their own key;
//   * to register the car it asks the PROPERTY & VEHICLES AUTHORITY through Jisr, handing over the
//     bank's signed receipt. Without that receipt — or with one for another amount, another payer or
//     another company — the Authority registers nothing.
import { jwtVerify } from 'jose';
import { createService, start, httpError, HttpError, S } from '#shared/http.ts';
import { createDb, migrate, tx } from '#shared/db.ts';
import { installJisrGuard, requireJisr, jisrCall } from '#shared/jisr.ts';
import { memberPublicKey, randomId, trustList } from '#shared/crypto.ts';
import { verifySdJwtPresentation } from '#shared/sdjwt.ts';
import { CREDENTIALS, type Bilingual } from '#shared/catalog.ts';
import { requestLang } from '#shared/lang.ts';
import { dealerBySlug, stockFor, stockView, type DealerInfo, type StockCar, type TrimKey } from '#shared/dealers.ts';
import { isRoyal } from '#shared/royal.ts';

const SLUG = process.env.DEALER_ID ?? '';
const DEALER: DealerInfo | undefined = dealerBySlug(SLUG);
if (!DEALER) throw new Error(`DEALER_ID must name a company in packages/shared/src/dealers.ts (got "${SLUG}")`);
const ME = DEALER.id;
if (process.env.MEMBER_ID !== ME) throw new Error(`MEMBER_ID must be ${ME} for dealership ${SLUG}`);

const STOCK_GENERATION = 'showroom-1';
const FLOW_COOKIE = `dealer_${SLUG}_flow`;
const cookieOpts = { path: `/api/dealer-${SLUG}`, httpOnly: true, secure: process.env.COOKIE_SECURE !== 'false', sameSite: 'lax' as const, maxAge: 3600 };

const db = createDb();
await migrate(db, new URL('./schema.sql', import.meta.url));

// ---- The showroom: deterministic from the real catalog, stored so quantities can go down ----
{
  const current = (await db.query("SELECT value FROM dealer_state WHERE key = 'stock'")).rows[0]?.value;
  if (current !== STOCK_GENERATION) {
    const cars = stockFor(ME);
    await tx(db, async (c) => {
      for (const car of cars) {
        await c.query(
          `INSERT INTO stock (sku, make_code, model_code, body_type, year, trim, color_index, price, quantity)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (sku) DO UPDATE SET price = EXCLUDED.price, quantity = GREATEST(stock.quantity, EXCLUDED.quantity)`,
          [car.sku, car.make_code, car.model_code, car.body_type, car.year, car.trim, car.color_index, car.price, car.quantity],
        );
      }
      await c.query("INSERT INTO dealer_state (key, value) VALUES ('stock', $1) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now()", [STOCK_GENERATION]);
    });
    console.log(`${ME}: showroom "${STOCK_GENERATION}": ${cars.length} cars`);
  }
}

const app = await createService({
  prefix: `dealer-${SLUG}`,
  title: `${DEALER.name.en} (fictional car dealership)`,
  description: `A private company selling real car brands (${DEALER.makes.join(', ')}). It reaches a citizen's data only through Idhn (consent), and the bank and the Property & Vehicles Authority only through Jisr. It never sees a birth date or a bank balance.`,
});
await installJisrGuard(app);

const tags = ['showroom'];
const bi = (ar: string, en: string): Bilingual => ({ ar, en });
const row = (r: any): StockCar => ({
  sku: r.sku, make_code: r.make_code, model_code: r.model_code, body_type: r.body_type, year: r.year,
  trim: r.trim as TrimKey, color_index: r.color_index, price: Number(r.price), quantity: Math.max(0, r.quantity - r.sold),
});
const carOf = (p: any) => stockView(row({ ...p, quantity: 1, sold: 0 }));
const purchaseView = (p: any) => ({
  id: p.id, status: p.status, reason: p.reason, car: carOf(p), price: Number(p.price),
  buyer_name: p.buyer_name, buyer_address: p.buyer_address, buyer_id: p.buyer_id,
  payment_id: p.payment_id, plate: p.plate, registration_expiry: p.registration_expiry,
  created_at: p.created_at, updated_at: p.updated_at,
});

const CAR_SCHEMA = {
  type: 'object',
  properties: {
    sku: { type: 'string' }, make_code: { type: 'string' }, model_code: { type: 'string' },
    make: S.bilingual, model: S.bilingual, body_type: S.bilingual, year: { type: 'integer' },
    trim: { type: 'string' }, trim_name: S.bilingual, color: S.bilingual, price: { type: 'integer' }, quantity: { type: 'integer' },
  },
} as const;
const PURCHASE_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    status: { type: 'string', enum: ['started', 'rejected_by_policy', 'declined', 'refused', 'payment_pending', 'paid', 'registered', 'failed'] },
    reason: { type: ['string', 'null'] }, car: CAR_SCHEMA, price: { type: 'integer' },
    buyer_name: { anyOf: [S.bilingual, { type: 'null' }] }, buyer_address: { anyOf: [S.bilingual, { type: 'null' }] }, buyer_id: { type: ['string', 'null'] },
    payment_id: { type: ['string', 'null'] }, plate: { type: ['string', 'null'] }, registration_expiry: { type: ['string', 'null'] },
    created_at: { type: 'string' }, updated_at: { type: 'string' },
  },
} as const;

/** What this company tells the world about itself (the portal lists every dealership from here). */
const dealerPublic = () => ({
  id: ME, slug: SLUG, name: DEALER!.name, city: DEALER!.city, about: DEALER!.about,
  makes: DEALER!.makes, needs: DEALER!.needs,
});

app.get(`/api/dealer-${SLUG}/showroom`, {
  schema: {
    tags, summary: 'The cars this dealership has, with trims, colours and prices',
    response: { 200: { type: 'object', properties: {
      dealer: { type: 'object', properties: { id: { type: 'string' }, slug: { type: 'string' }, name: S.bilingual, city: S.bilingual, about: S.bilingual, makes: { type: 'array', items: { type: 'string' } }, needs: { type: 'array', items: { type: 'string' } } } },
      cars: { type: 'array', items: CAR_SCHEMA } } } },
  },
}, async () => {
  const { rows } = await db.query('SELECT * FROM stock ORDER BY make_code, model_code, year DESC, trim');
  return { dealer: dealerPublic(), cars: rows.map((r) => stockView(row(r))) };
});

// ---------------- Buying: 1. ask the citizen, through Idhn, for what the company needs ----------------

/** What this company asks for. The "overreach" scenarios exist to show the refusals. */
const claimsFor = (scenario: string): string[] => {
  if (scenario === 'overreach') return [...DEALER!.needs, 'birth_date', 'monthly_income'];   // outside the regulator's list
  if (scenario === 'beyond_own_list') return [...new Set([...DEALER!.needs, 'nationality', 'address_city'])]; // inside the sector list, outside this company's own
  return DEALER!.needs;
};

app.post(`/api/dealer-${SLUG}/purchases`, {
  schema: {
    tags, summary: 'Start buying a car: ask the citizen (via Idhn) for the name, "over 18" proof and address needed to register it',
    body: {
      type: 'object', additionalProperties: false, required: ['sku'],
      properties: { sku: { type: 'string', maxLength: 80 }, scenario: { type: 'string', enum: ['standard', 'overreach', 'beyond_own_list'], default: 'standard' } },
    },
  },
}, async (req, reply) => {
  const { sku, scenario } = req.body as { sku: string; scenario?: string };
  const kind = scenario ?? 'standard';
  const car = (await db.query('SELECT * FROM stock WHERE sku = $1', [sku])).rows[0];
  if (!car) throw httpError(404, 'unknown_car', 'This car is not in the showroom');
  if (car.quantity - car.sold <= 0) throw httpError(409, 'sold_out', 'This car is sold out');
  const id = `PU-${randomId(8)}`;
  const nonce = randomId(16);
  const claims = claimsFor(kind);
  const insert = (status: string, extra: { request_id?: string; reason?: string }) => db.query(
    `INSERT INTO purchases (id, sku, make_code, model_code, body_type, year, trim, color_index, price, scenario, request_id, nonce, status, reason, lang)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [id, car.sku, car.make_code, car.model_code, car.body_type, car.year, car.trim, car.color_index, car.price, kind,
      extra.request_id ?? null, nonce, status, extra.reason ?? null, requestLang(req)],
  );
  try {
    const out = await jisrCall<{ request_id: string; consent_url: string }>({
      target: 'idhn', method: 'POST', path: '/x/requests', purpose: 'vehicle-purchase',
      lang: requestLang(req), body: { claims, return_url: `/dealers/${SLUG}/callback`, validity_days: 1, nonce },
    });
    await insert('started', { request_id: out.request_id });
    reply.setCookie(FLOW_COOKIE, id, cookieOpts);
    return { status: 'redirect', redirect: out.consent_url, requested_claims: claims, purchase_id: id };
  } catch (e) {
    if (e instanceof HttpError && e.code === 'rejected_by_policy') {
      await insert('rejected_by_policy', { reason: e.message.slice(0, 300) });
      return { status: 'rejected_by_policy', message: e.message, requested_claims: claims, details: e.details };
    }
    throw e;
  }
});

// ---------------- 2. the citizen is back: verify the proofs, then ask the bank for the money ----------------

interface Presented { credential: string; vct: string; issuer: string; presentation: string }
const TRUSTED_ISSUER: Record<string, string> = Object.fromEntries(Object.values(CREDENTIALS).map((c) => [c.vct, c.issuer]));

/** Fetches the proofs the citizen approved and verifies every one cryptographically. */
async function claimsOf(consentId: string, requestId: string, nonce: string): Promise<Record<string, unknown>> {
  const out = await jisrCall<{ presentations: Presented[]; consent: any }>({
    target: 'idhn', method: 'GET',
    path: `/x/consents/${encodeURIComponent(consentId)}/presentation?nonce=${nonce}&request_id=${encodeURIComponent(requestId)}`,
    purpose: 'vehicle-purchase', consentId,
  });
  if (out.consent?.request_id !== requestId) throw httpError(400, 'consent_mismatch', 'This consent was given for a different request');
  const claims: Record<string, unknown> = {};
  let holder: string | null = null;
  for (const p of out.presentations) {
    const v = await verifySdJwtPresentation(p.presentation, {
      audience: ME, nonce,
      resolveIssuerKey: async (iss) => {
        const m = trustList()[iss];
        if (!m || m.class !== 'GOV') throw new Error(`untrusted issuer ${iss}`);
        return memberPublicKey(iss);
      },
    });
    if (TRUSTED_ISSUER[v.vct] !== v.issuer) throw httpError(502, 'wrong_issuer', `${v.issuer} is not authorised to issue ${v.vct}`);
    const thumb = JSON.stringify(v.holderJwk);
    if (holder && holder !== thumb) throw httpError(502, 'holder_mismatch', 'Credentials are bound to different holders');
    holder = thumb;
    Object.assign(claims, v.claims);
  }
  return claims;
}

app.post(`/api/dealer-${SLUG}/purchases/complete`, {
  schema: {
    tags, summary: 'After the citizen answered: verify the proofs and send the payment request to their bank',
    body: { type: 'object', additionalProperties: false, required: ['request_id'], properties: { request_id: { type: 'string', maxLength: 40 }, consent_id: { type: 'string', maxLength: 40 }, error: { type: 'string', maxLength: 40 } } },
    response: { 200: { type: 'object', properties: { purchase: PURCHASE_SCHEMA, payment: { type: ['object', 'null'], properties: { payment_id: { type: 'string' }, amount: { type: 'integer' }, expires_at: { type: 'string' } } }, not_received: { type: 'array', items: { type: 'string' } } } } },
  },
}, async (req) => {
  const { request_id, consent_id, error } = req.body as { request_id: string; consent_id?: string; error?: string };
  const p = (await db.query('SELECT * FROM purchases WHERE request_id = $1', [request_id])).rows[0];
  if (!p || p.id !== req.cookies[FLOW_COOKIE]) throw httpError(400, 'unknown_flow', 'This purchase was not started in this browser');
  if (p.status !== 'started') return { purchase: purchaseView(p), payment: null, not_received: [] };
  const set = (status: string, reason: string | null, extra: Record<string, unknown> = {}) => db.query(
    `UPDATE purchases SET status = $2, reason = $3, buyer_id = COALESCE($4, buyer_id), buyer_name = COALESCE($5, buyer_name),
       buyer_address = COALESCE($6, buyer_address), buyer_nationality = COALESCE($7, buyer_nationality),
       payment_id = COALESCE($8, payment_id), updated_at = now() WHERE id = $1 RETURNING *`,
    [p.id, status, reason, extra.buyer_id ?? null, extra.buyer_name ?? null, extra.buyer_address ?? null, extra.nationality ?? null, extra.payment_id ?? null],
  );
  if (error || !consent_id) {
    const { rows: [u] } = await set('declined', 'declined_by_citizen');
    return { purchase: purchaseView(u), payment: null, not_received: [] };
  }
  const claims = await claimsOf(consent_id, request_id, p.nonce);
  await db.query('UPDATE purchases SET consent_id = $2 WHERE id = $1', [p.id, consent_id]);
  // A minor cannot buy a car. The company sees only "over 18: yes/no" — never a birth date.
  if (claims.age_over_18 !== true) {
    const { rows: [u] } = await set('refused', 'under_18');
    return { purchase: purchaseView(u), payment: null, not_received: ['birth_date'] };
  }
  const buyer = String(claims.national_id ?? '');
  if (!/^1\d{9}$/.test(buyer)) throw httpError(502, 'no_national_id', 'The proof did not carry a national ID');
  const price = Number(p.price);
  const what = bi(`${carOf(p).make.ar} ${carOf(p).model.ar} ${p.year} — ${DEALER!.name.ar}`, `${carOf(p).make.en} ${carOf(p).model.en} ${p.year} — ${DEALER!.name.en}`);
  try {
    const pay = await jisrCall<{ payment_id: string; amount: number; expires_at: string }>({
      target: 'bank-alwaha', method: 'POST', path: '/x/payments', purpose: 'vehicle-payment',
      subject: buyer, consentId: consent_id, onBehalfOf: ME, lang: p.lang ?? requestLang(req),
      body: { payer_id: buyer, amount: price, description: what, reference: p.id },
    });
    const { rows: [u] } = await set('payment_pending', null, {
      buyer_id: buyer, buyer_name: claims.full_name ?? null, buyer_address: claims.address_full ?? claims.address_city ?? null,
      nationality: claims.nationality ?? null, payment_id: pay.payment_id,
    });
    return { purchase: purchaseView(u), payment: { payment_id: pay.payment_id, amount: pay.amount, expires_at: pay.expires_at }, not_received: ['birth_date'] };
  } catch (e) {
    const code = e instanceof HttpError ? e.code : 'payment_request_failed';
    const { rows: [u] } = await set('failed', code, {
      buyer_id: buyer, buyer_name: claims.full_name ?? null, buyer_address: claims.address_full ?? claims.address_city ?? null, nationality: claims.nationality ?? null,
    });
    return { purchase: purchaseView(u), payment: null, not_received: ['birth_date'] };
  }
});

app.get(`/api/dealer-${SLUG}/purchases/mine`, {
  schema: { tags, summary: 'The purchase started in this browser (demo), and how far it has got', response: { 200: { type: 'object', properties: { purchase: { anyOf: [PURCHASE_SCHEMA, { type: 'null' }] } } } } },
}, async (req) => {
  const id = req.cookies[FLOW_COOKIE];
  if (!id) return { purchase: null };
  const p = (await db.query('SELECT * FROM purchases WHERE id = $1', [id])).rows[0];
  return { purchase: p ? purchaseView(p) : null };
});

app.post(`/api/dealer-${SLUG}/purchases/mine/forget`, { schema: { tags, summary: 'Forget the purchase in this browser (demo reset)' } }, async (_req, reply) => {
  reply.clearCookie(FLOW_COOKIE, { path: `/api/dealer-${SLUG}` });
  return { ok: true };
});

// ---------------- 3. the bank says it was paid → the Authority registers the car ----------------

interface Receipt { payment_id: string; payer: string; payee: string; amount: number; reference: string | null; paid_at: string }

/** The bank's signed receipt. Nothing is registered on this company's word alone. */
async function readReceipt(receipt: string, expect: { paymentId: string; amount: number }): Promise<Receipt> {
  let claims: any;
  try {
    ({ payload: claims } = await jwtVerify(receipt, await memberPublicKey('bank-alwaha'), { issuer: 'bank-alwaha', audience: ME, typ: 'sarab-payment-receipt+jwt' }));
  } catch (e) {
    throw httpError(400, 'receipt_invalid', `The payment receipt could not be verified: ${(e as Error).message}`);
  }
  if (claims.payment_id !== expect.paymentId) throw httpError(400, 'receipt_invalid', 'The receipt is for a different payment');
  if (Number(claims.amount) !== expect.amount) throw httpError(400, 'receipt_invalid', 'The receipt is for a different amount');
  if (claims.payee !== ME) throw httpError(400, 'receipt_invalid', 'The receipt names a different payee');
  return claims as Receipt;
}

/** Registers the car to its first owner and returns the plate (idempotent per purchase). */
async function registerCar(p: any, receipt: string): Promise<any> {
  if (p.status === 'registered') return p;
  const out = await jisrCall<{ plate: string; registration_expiry: string }>({
    target: 'property', method: 'POST', path: '/x/vehicles/first-registration', purpose: 'first-registration',
    subject: p.buyer_id, consentId: p.consent_id ?? undefined, onBehalfOf: ME, lang: p.lang ?? undefined,
    body: {
      owner_id: p.buyer_id, make_code: p.make_code, model_code: p.model_code, year: p.year,
      color_index: p.color_index, trim: p.trim, price: Number(p.price), order_reference: p.id, receipt,
    },
  });
  const { rows: [u] } = await db.query(
    "UPDATE purchases SET status = 'registered', plate = $2, registration_expiry = $3, updated_at = now() WHERE id = $1 RETURNING *",
    [p.id, out.plate, out.registration_expiry]);
  // A presidential order is built to order: it is never refused for stock and never takes a car out of the
  // showroom. (Who the buyer is only becomes known after the consent, which is the whole point of the
  // design — so the showroom's "sold out" still applies to everyone when a purchase is STARTED.)
  if (!isRoyal(p.buyer_id)) await db.query('UPDATE stock SET sold = LEAST(quantity, sold + 1) WHERE sku = $1', [p.sku]);
  return u;
}

app.post('/x/payments/:id/settled', {
  schema: {
    tags: ['exchange (via Jisr only)'], security: [{ jisr: [] }],
    summary: 'The bank reports that a payment request of this company was paid; the car is then registered to the buyer',
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 40 } } },
    body: { type: 'object', additionalProperties: false, required: ['receipt'], properties: { receipt: { type: 'string', maxLength: 8000 } } },
  },
}, async (req) => {
  const ctx = requireJisr(req);
  const { id } = req.params as { id: string };
  const { receipt } = req.body as { receipt: string };
  if (ctx.client !== 'bank-alwaha') throw httpError(403, 'bank_only', 'Only the bank reports a payment');
  const p = (await db.query('SELECT * FROM purchases WHERE payment_id = $1', [id])).rows[0];
  if (!p) throw httpError(404, 'not_found', 'No purchase of this company waits for that payment');
  const r = await readReceipt(receipt, { paymentId: id, amount: Number(p.price) });
  if (r.payer !== p.buyer_id) throw httpError(400, 'receipt_invalid', 'The receipt names a different payer');
  if (p.status === 'registered') return { status: 'registered', plate: p.plate, registration_expiry: p.registration_expiry };
  await db.query("UPDATE purchases SET status = 'paid', receipt = $2, updated_at = now() WHERE id = $1 AND status <> 'registered'", [p.id, receipt]);
  const done = await registerCar({ ...p, status: 'paid' }, receipt);
  return { status: done.status, plate: done.plate, registration_expiry: done.registration_expiry };
});

/** Catches up on a purchase whose registration did not finish (the bank's call was lost, say). */
app.post(`/api/dealer-${SLUG}/purchases/mine/check`, {
  schema: { tags, summary: 'Ask the bank how the payment went, and finish the registration if it was paid', response: { 200: { type: 'object', properties: { purchase: { anyOf: [PURCHASE_SCHEMA, { type: 'null' }] } } } } },
}, async (req) => {
  const flow = req.cookies[FLOW_COOKIE];
  if (!flow) return { purchase: null };
  const p = (await db.query('SELECT * FROM purchases WHERE id = $1', [flow])).rows[0];
  if (!p?.payment_id || ['registered', 'declined', 'refused'].includes(p.status)) return { purchase: p ? purchaseView(p) : null };
  const ans = await jisrCall<{ status: string; reason: string | null; receipt: string | null }>({
    target: 'bank-alwaha', method: 'GET', path: `/x/payment-requests/${encodeURIComponent(p.payment_id)}`, purpose: 'vehicle-payment', subject: p.buyer_id,
  });
  if (ans.status === 'paid' && ans.receipt) {
    await readReceipt(ans.receipt, { paymentId: p.payment_id, amount: Number(p.price) });
    const done = await registerCar({ ...p, status: 'paid', receipt: ans.receipt }, ans.receipt);
    return { purchase: purchaseView(done) };
  }
  if (['refused', 'declined', 'expired'].includes(ans.status)) {
    // All the company is told is that it was not paid: why is between the citizen and their bank.
    const { rows: [u] } = await db.query("UPDATE purchases SET status = 'refused', reason = 'not_paid', updated_at = now() WHERE id = $1 RETURNING *", [p.id]);
    return { purchase: purchaseView(u) };
  }
  return { purchase: purchaseView(p) };
});

// What this company has sold recently. Deliberately anonymous: the car, the price and the day — never a
// plate, a name or a national ID, because this list is as public as the showroom.
app.get(`/api/dealer-${SLUG}/sales`, {
  schema: {
    tags, summary: 'Cars this dealership sold recently (the car and the price only: no buyer, no plate)',
    response: { 200: { type: 'object', properties: { dealer: { type: 'object', additionalProperties: true }, sales: { type: 'array', items: { type: 'object', properties: { car: CAR_SCHEMA, price: { type: 'integer' }, on: { type: 'string' } } } } } } },
  },
}, async () => {
  const { rows } = await db.query("SELECT * FROM purchases WHERE status = 'registered' ORDER BY updated_at DESC LIMIT 20");
  return { dealer: dealerPublic(), sales: rows.map((r) => ({ car: carOf(r), price: Number(r.price), on: String(r.updated_at).slice(0, 10) })) };
});

await start(app);
