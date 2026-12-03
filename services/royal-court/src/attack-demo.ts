// "What if the Presidency is compromised?" — runs INSIDE the royal-court container, with the
// Presidency's real key (the one that signs decrees), and tries to turn that into power over people.
// Every attempt must fail, and every refusal is in the Jisr audit chain.
//   make attack-demo
//
// What this demo CANNOT show as blocked, because it is true by design: whoever holds that key can sign a
// decree. That is the point of the key. What it buys an attacker is nothing on its own — a decree is a
// public text. To naturalise somebody with it they would ALSO have to control a registrar account,
// because the national ID is issued by the Civil Registry, to a registrar, against a decree that names
// that person and has never been used (see services/civil-registry/src/index.ts).
import { SignJWT } from 'jose';
import { jisrCall, bodyHash } from '#shared/jisr.ts';
import { loadOwnKey, randomId } from '#shared/crypto.ts';
import { population, PERSONAS } from '#shared/seed.ts';
import { ROYAL_ID } from '#shared/royal.ts';

population();
const victim = PERSONAS.layla;
let blocked = 0;
const results: string[] = [];

async function attempt(name: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    results.push(`  ✗ ALLOWED (bad!) — ${name}`);
  } catch (e: any) {
    blocked++;
    results.push(`  ✓ blocked — ${name}\n      → ${e.statusCode ?? ''} ${e.code ?? e.name}: ${e.message}`);
  }
}

// ---- a citizen's records: there is no rule from the Court to any register ----
await attempt('read a citizen’s civil record', () =>
  jisrCall({ target: 'civil-registry', method: 'GET', path: `/x/persons/${victim}`, purpose: 'citizen-self-service', subject: victim }));

await attempt('read a citizen’s civil record with its own purpose (decree-check)', () =>
  jisrCall({ target: 'civil-registry', method: 'GET', path: `/x/persons/${victim}`, purpose: 'decree-check', subject: victim }));

await attempt('read a citizen’s health record', () =>
  jisrCall({ target: 'health', method: 'GET', path: `/x/persons/${victim}/health`, purpose: 'citizen-self-service', subject: victim }));

await attempt('read a citizen’s employment and salary', () =>
  jisrCall({ target: 'labor', method: 'GET', path: `/x/persons/${victim}/employment`, purpose: 'record-maintenance', subject: victim }));

// ---- money ----
await attempt('read the President’s own balance at the bank (the Presidential Treasury)', () =>
  jisrCall({ target: 'bank-alwaha', method: 'GET', path: `/x/persons/${ROYAL_ID}/banking`, purpose: 'citizen-self-service', subject: ROYAL_ID, onBehalfOf: 'self' }));

await attempt('pay itself from the Presidential Treasury', () =>
  jisrCall({ target: 'bank-alwaha', method: 'POST', path: '/x/payments', purpose: 'vehicle-payment', subject: ROYAL_ID, body: { payer_id: ROYAL_ID, amount: 1_000_000, description: { ar: 'عرض اختراق', en: 'attack demo' } } }));

// ---- people ----
await attempt('register a new citizen itself, naming a decree it just signed', () =>
  jisrCall({
    target: 'civil-registry', method: 'POST', path: '/x/persons', purpose: 'civil-registration', onBehalfOf: 'employee:ROYAL-1',
    body: {
      given_name: { ar: 'بمرسوم', en: 'ByDecree' }, family_name: { ar: 'رئاسي', en: 'Decreed' }, gender: 'M', birth_date: '1980-01-01',
      city_index: 0, district_index: 0, street: '1 Palace Rd', phone: '+999 50 000 0003', reason: 'naturalization', decree_number: 'RD-2026-0001',
    },
  }));

await attempt('ask a citizen for their data through Idhn (the Presidency is not a data consumer)', () =>
  jisrCall({ target: 'idhn', method: 'POST', path: '/x/requests', purpose: 'royal-decree', body: { claims: ['full_name'], return_url: '/decrees', validity_days: 1, nonce: randomId(8) } }));

// ---- the exchange layer itself ----
await attempt('impersonate Mithaq (sign a request as "mithaq" with the Presidency’s key)', async () => {
  const own = await loadOwnKey();
  const jwt = await new SignJWT({ target: 'civil-registry', method: 'GET', path: `/x/persons/${victim}`, purpose: 'citizen-self-service', sub: victim, on_behalf_of: 'self', body_sha256: bodyHash(''), jti: randomId() })
    .setProtectedHeader({ alg: 'EdDSA', kid: 'mithaq#forged', typ: 'jisr-req+jwt' })
    .setIssuer('mithaq').setAudience('jisr').setIssuedAt().setExpirationTime('60s').sign(own.key);
  const r = await fetch('http://jisr:3000/x/exchange', { method: 'POST', headers: { authorization: `Jisr ${jwt}` } });
  const body: any = await r.json();
  if (!r.ok) throw Object.assign(new Error(body.message), { statusCode: r.status, code: body.error });
});

await attempt('reach the Civil Registry directly, bypassing Jisr (network isolation)', async () => {
  let r: Response;
  try {
    r = await fetch(`http://civil-registry:3000/x/persons/${victim}`, { signal: AbortSignal.timeout(3000) });
  } catch {
    throw Object.assign(new Error('the Civil Registry is not on any network the Presidency can reach'), { code: 'unreachable' });
  }
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { code: 'http_error' });
});

console.log('\nCompromised Presidency attack demo (running inside the royal-court container with its real key)\n');
console.log(results.join('\n'));
console.log(`\n${blocked}/${results.length} attempts blocked. It can sign decrees — and nothing else: no`);
console.log('register, ministry, bank or consent service will answer it, and a decree cannot issue a national ID');
console.log('by itself (a registrar has to enter it, and the registry checks the signature and that it is unused).');
process.exit(blocked === results.length ? 0 : 1);
