// The Presidency — it signs and publishes presidential decrees, and does nothing else.
//
// Its member id, routes and JWT typ say "royal": that is this part's internal code name (like "sarab"
// itself), unchanged because existing signatures, sessions and Jisr rules depend on it.
//
// What this member can and cannot do:
//   * it holds the key that signs a decree. The President writes the decree in Mithaq, which sends it
//     here through Jisr (purpose royal-decree, on behalf of the President himself). No other member,
//     and no staff account, can reach this route: there is exactly one Jisr rule that leads to it;
//   * it publishes every decree openly, with its signature, so ANYONE can check it: /api/royal/decrees
//     lists them, /api/royal/key hands out the Presidency's public key, and /api/royal/verify checks a
//     signature that was pasted in — so an altered text fails in front of the reader;
//   * the Civil Registry asks it for one decree (purpose decree-check) before issuing a national ID for
//     the reason "naturalisation";
//   * it has NO access to any person's record. There is no Jisr rule from royal-court to the registry,
//     to a ministry, to the bank or to Idhn. It never learns anything about a citizen.
import { SignJWT, jwtVerify } from 'jose';
import { createService, start, httpError, S } from '#shared/http.ts';
import { createDb, migrate, tx } from '#shared/db.ts';
import { installJisrGuard, requireJisr } from '#shared/jisr.ts';
import { loadOwnKey, memberPublicKey, sha256hex } from '#shared/crypto.ts';
import { initEvents, emitEvent, startOutboxPump } from '#shared/events.ts';
import { asLang } from '#shared/lang.ts';
import { COUNTRY, type Bilingual } from '#shared/catalog.ts';
import { DECREE_KINDS, ROYAL_ID, decreeNumber, presidentName, type DecreeKind } from '#shared/royal.ts';

const ME = 'royal-court';
const DECREE_TYP = 'sarab-royal-decree+jwt';

const db = createDb();
await migrate(db, new URL('./schema.sql', import.meta.url));
await initEvents(db);
const own = await loadOwnKey();

const app = await createService({
  prefix: 'royal',
  title: 'Presidency',
  description: 'Publishes the presidential decrees the President signs with the Presidency’s key. Every decree is public, with its signature; anyone can verify one here or with the Presidency’s public key. The Presidency holds no citizen data.',
});
await installJisrGuard(app);

const TEXT = { type: 'string', minLength: 1, maxLength: 4000 } as const;
const SHORT = { type: 'string', minLength: 1, maxLength: 120 } as const;
const biOf = (x: typeof TEXT | typeof SHORT) => ({ type: 'object', required: ['ar', 'en'], additionalProperties: false, properties: { ar: x, en: x } }) as const;

const DECREE_SCHEMA = {
  type: 'object',
  properties: {
    number: { type: 'string' }, kind: { type: 'string', enum: [...DECREE_KINDS] }, title: S.bilingual, body: S.bilingual,
    subject_name: { anyOf: [S.bilingual, { type: 'null' }] }, document: { type: 'string' }, document_sha256: { type: 'string' },
    signature: { type: 'string' }, signed_by: { type: 'string' }, signed_kid: { type: 'string' }, published_at: { type: 'string' },
  },
} as const;

const view = (r: any) => ({
  number: r.number, kind: r.kind, title: r.title, body: r.body, subject_name: r.subject_name ?? null,
  document: r.document, document_sha256: r.document_sha256, signature: r.signature,
  signed_by: ME, signed_kid: r.signed_kid, published_at: r.published_at,
});

/** The exact text that is signed and published. The President's name comes from the register of persons. */
function decreeText(x: { number: string; kind: DecreeKind; title: Bilingual; body: Bilingual; subjectName: Bilingual | null; president: Bilingual; date: string }): string {
  const lines = [
    `مرسوم رئاسي — ${COUNTRY.ar}`,
    `رقم المرسوم: ${x.number}`,
    `الموضوع: ${x.title.ar}`,
    ...(x.subjectName ? [`بشأن: ${x.subjectName.ar}`] : []),
    `التاريخ: ${x.date}`,
    '',
    x.body.ar,
    '',
    `${x.president.ar} — رئاسة الجمهورية`,
    '—',
    `Presidential decree — ${COUNTRY.en}`,
    `Decree no.: ${x.number}`,
    `Subject: ${x.title.en}`,
    ...(x.subjectName ? [`Concerning: ${x.subjectName.en}`] : []),
    `Date: ${x.date}`,
    '',
    x.body.en,
    '',
    `${x.president.en} — Presidency`,
  ];
  return lines.join('\n');
}

// ---------------- The President publishes a decree (through Mithaq, through Jisr) ----------------

app.post('/x/decrees', {
  schema: {
    tags: ['exchange (via Jisr only)'], security: [{ jisr: [] }],
    summary: 'The President issues a presidential decree: the Presidency signs it with its own key and publishes it',
    body: {
      type: 'object', additionalProperties: false, required: ['title', 'body'],
      properties: {
        kind: { type: 'string', enum: [...DECREE_KINDS], default: 'general' },
        title: biOf(SHORT), body: biOf(TEXT),
        // Required for a naturalisation decree: the person it is about, as the registrar will enter them.
        subject_name: biOf(SHORT),
      },
    },
    response: { 201: { type: 'object', properties: { decree: DECREE_SCHEMA } }, 403: S.error, 422: S.error },
  },
}, async (req, reply) => {
  const ctx = requireJisr(req);
  const b = req.body as { kind?: DecreeKind; title: Bilingual; body: Bilingual; subject_name?: Bilingual };
  const kind: DecreeKind = b.kind ?? 'general';
  // Only the President, only himself, only through Mithaq. (Jisr has already checked the rule and the
  // purpose; this is the Presidency's own check, and it is the one that names the President.)
  if (ctx.client !== 'mithaq') throw httpError(403, 'mithaq_only', 'Only Mithaq may bring a decree to the Presidency');
  if (ctx.purpose !== 'royal-decree') throw httpError(403, 'wrong_purpose', 'A decree is issued with purpose royal-decree');
  if (ctx.onBehalfOf !== 'self' || ctx.subject !== ROYAL_ID) throw httpError(403, 'president_only', 'Only the President can issue a presidential decree');
  if (kind === 'naturalisation' && !b.subject_name) throw httpError(422, 'subject_name_required', 'A naturalisation decree must name the person it is for');

  const president = presidentName();
  const date = new Date().toISOString().slice(0, 10);
  const year = Number(date.slice(0, 4));
  const out = await tx(db, async (c) => {
    const { rows: [seq] } = await c.query(
      `INSERT INTO decree_numbers (year, last) VALUES ($1, 1)
       ON CONFLICT (year) DO UPDATE SET last = decree_numbers.last + 1 RETURNING last`, [year]);
    const number = decreeNumber(year, Number(seq.last));
    const document = decreeText({ number, kind, title: b.title, body: b.body, subjectName: b.subject_name ?? null, president, date });
    const hash = sha256hex(document);
    const signature = await new SignJWT({
      number, kind, title: b.title, body: b.body, subject_name: b.subject_name ?? null,
      document_sha256: hash, issued_by: ROYAL_ID, published_at: new Date().toISOString(),
    })
      .setProtectedHeader({ alg: 'EdDSA', kid: own.kid, typ: DECREE_TYP })
      .setIssuer(ME).setSubject(number).setIssuedAt()
      .sign(own.key);
    const { rows: [r] } = await c.query(
      `INSERT INTO decrees (number, kind, title, body, subject_name, issued_by, lang, document, document_sha256, signature, signed_kid, jisr_request_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [number, kind, b.title, b.body, b.subject_name ?? null, ROYAL_ID, asLang(ctx.lang), document, hash, signature, own.kid, ctx.requestId]);
    await emitEvent(c, 'royal.decree.published', {
      subjects: [ROYAL_ID], correlationId: number, lang: asLang(ctx.lang),
      data: { number, kind, title: b.title, subject_name: b.subject_name ?? null, document_sha256: hash },
    });
    return r;
  });
  reply.status(201);
  return { decree: view(out) };
});

// ---------------- The Civil Registry checks a decree before a naturalisation ----------------

app.get('/x/decrees/:number', {
  schema: {
    tags: ['exchange (via Jisr only)'], security: [{ jisr: [] }],
    summary: 'A decree with its signature (the Civil Registry reads it before issuing a national ID for a naturalisation)',
    params: { type: 'object', required: ['number'], properties: { number: { type: 'string', maxLength: 20 } } },
    response: { 200: { type: 'object', properties: { decree: DECREE_SCHEMA } }, 404: S.error },
  },
}, async (req) => {
  const ctx = requireJisr(req);
  const { number } = req.params as { number: string };
  if (ctx.purpose !== 'decree-check') throw httpError(403, 'wrong_purpose', 'This route serves a decree check');
  const r = (await db.query('SELECT * FROM decrees WHERE number = $1', [number])).rows[0];
  if (!r) throw httpError(404, 'not_found', 'There is no presidential decree with that number');
  return { decree: view(r) };
});

// ---------------- Public: anyone can read a decree and check its signature ----------------

app.get('/api/royal/decrees', {
  schema: {
    tags: ['presidential decrees'], summary: 'Every presidential decree, newest first, each with the signature it can be verified by',
    response: { 200: { type: 'object', properties: { decrees: { type: 'array', items: DECREE_SCHEMA }, key: { type: 'object', additionalProperties: true } } } },
  },
}, async () => {
  const { rows } = await db.query('SELECT * FROM decrees ORDER BY published_at DESC, number DESC LIMIT 50');
  return { decrees: rows.map(view), key: { member: ME, kid: own.kid, public_jwk: own.publicJwk } };
});

app.get('/api/royal/decrees/:number', {
  schema: {
    tags: ['presidential decrees'], summary: 'One presidential decree',
    params: { type: 'object', required: ['number'], properties: { number: { type: 'string', maxLength: 20 } } },
    response: { 200: { type: 'object', properties: { decree: DECREE_SCHEMA } }, 404: S.error },
  },
}, async (req) => {
  const { number } = req.params as { number: string };
  const r = (await db.query('SELECT * FROM decrees WHERE number = $1', [number])).rows[0];
  if (!r) throw httpError(404, 'not_found', 'There is no presidential decree with that number');
  return { decree: view(r) };
});

app.get('/api/royal/key', {
  schema: {
    tags: ['presidential decrees'], summary: 'The Presidency’s public signing key, so anyone can verify a decree themselves',
    response: { 200: { type: 'object', properties: { member: { type: 'string' }, kid: { type: 'string' }, alg: { type: 'string' }, typ: { type: 'string' }, public_jwk: { type: 'object', additionalProperties: true } } } },
  },
}, async () => ({ member: ME, kid: own.kid, alg: 'EdDSA', typ: DECREE_TYP, public_jwk: own.publicJwk }));

app.post('/api/royal/verify', {
  schema: {
    tags: ['presidential decrees'],
    summary: 'Check a decree signature (paste one in: a forged or altered decree fails here, in front of the reader)',
    body: { type: 'object', additionalProperties: false, required: ['signature'], properties: { signature: { type: 'string', maxLength: 20_000 }, document: { type: 'string', maxLength: 20_000 } } },
    response: {
      200: {
        type: 'object',
        properties: {
          valid: { type: 'boolean' }, reason: { type: ['string', 'null'] }, number: { type: ['string', 'null'] },
          signed_by: { type: ['string', 'null'] }, signed_kid: { type: ['string', 'null'] },
          matches_published: { type: 'boolean' }, document_matches: { type: ['boolean', 'null'] }, payload: { type: ['object', 'null'], additionalProperties: true },
        },
      },
    },
  },
}, async (req) => {
  const { signature, document } = req.body as { signature: string; document?: string };
  let payload: any;
  try {
    ({ payload } = await jwtVerify(signature, await memberPublicKey(ME), { issuer: ME, typ: DECREE_TYP }));
  } catch (e) {
    return { valid: false, reason: (e as Error).message, number: null, signed_by: null, signed_kid: null, matches_published: false, document_matches: null, payload: null };
  }
  const stored = (await db.query('SELECT * FROM decrees WHERE number = $1', [String(payload.number ?? '')])).rows[0] ?? null;
  // Was the text altered after it was signed? The signature covers the hash of the document.
  const documentMatches = document === undefined ? null : sha256hex(document) === String(payload.document_sha256 ?? '');
  return {
    valid: true, reason: null, number: String(payload.number ?? ''), signed_by: ME, signed_kid: own.kid,
    matches_published: !!stored && stored.signature === signature,
    document_matches: documentMatches,
    payload,
  };
});

startOutboxPump(db);

await start(app);
