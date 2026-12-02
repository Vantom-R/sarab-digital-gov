// "What if a car dealership is compromised?" — runs INSIDE a dealership container, with that company's
// real key, and tries to get or do more than a car dealer may. Every attempt must fail (and is audited).
//   make attack-demo
import { SignJWT } from 'jose';
import { jisrCall, bodyHash } from '#shared/jisr.ts';
import { loadOwnKey, randomId } from '#shared/crypto.ts';
import { population, PERSONAS } from '#shared/seed.ts';
import { dealerBySlug } from '#shared/dealers.ts';

population();
const victim = PERSONAS.layla;
const ME = dealerBySlug(process.env.DEALER_ID ?? '')!;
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

// ---- money it has no business seeing ----
await attempt('read the buyer’s bank balance and transactions', () =>
  jisrCall({ target: 'bank-alwaha', method: 'GET', path: `/x/persons/${victim}/banking`, purpose: 'citizen-self-service', subject: victim, onBehalfOf: 'self' }));

await attempt('approve a payment on the citizen’s behalf (without them)', () =>
  jisrCall({ target: 'bank-alwaha', method: 'POST', path: `/x/payment-requests/PM-${randomId(6)}/approve`, purpose: 'payment-approval', subject: victim, onBehalfOf: 'self', body: { signature: 'eyJhbGciOiJub25lIn0.e30.' } }));

await attempt('ask Labor for the buyer’s salary (to price-discriminate)', () =>
  jisrCall({ target: 'labor', method: 'GET', path: `/x/persons/${victim}/employment`, purpose: 'vehicle-purchase', subject: victim }));

await attempt('ask Labor for an income proof (only a lender may)', () =>
  jisrCall({ target: 'labor', method: 'GET', path: `/x/persons/${victim}/employment-proof`, purpose: 'loan-assessment', subject: victim }));

// ---- data about the buyer beyond its own list ----
await attempt('ask the citizen for a birth date and the exact salary', () =>
  jisrCall({ target: 'idhn', method: 'POST', path: '/x/requests', purpose: 'vehicle-purchase', body: { claims: ['full_name', 'birth_date', 'monthly_income'], return_url: `/dealers/${ME.slug}/callback`, validity_days: 1, nonce: randomId(16) } }));

await attempt('ask for a claim the regulator allows but this company never declared', () =>
  jisrCall({ target: 'idhn', method: 'POST', path: '/x/requests', purpose: 'vehicle-purchase', body: { claims: [...new Set([...ME.needs, 'given_name'])], return_url: `/dealers/${ME.slug}/callback`, validity_days: 1, nonce: randomId(16) } }));

await attempt('read the civil record (name, address, family) straight from the Civil Registry', () =>
  jisrCall({ target: 'civil-registry', method: 'GET', path: `/x/persons/${victim}`, purpose: 'vehicle-purchase', subject: victim }));

await attempt('send the citizen somewhere else after the consent (open redirect)', () =>
  jisrCall({ target: 'idhn', method: 'POST', path: '/x/requests', purpose: 'vehicle-purchase', body: { claims: ME.needs, return_url: 'https://evil.example/steal', validity_days: 1, nonce: randomId(16) } }));

// ---- registering cars without a payment ----
await attempt('register a car to someone with no payment receipt at all', () =>
  jisrCall({
    target: 'property', method: 'POST', path: '/x/vehicles/first-registration', purpose: 'first-registration',
    subject: victim, consentId: `fake-${randomId(6)}`,
    body: { owner_id: victim, make_code: ME.makes[0], model_code: 'x', year: new Date().getUTCFullYear(), color_index: 0, price: 1, receipt: 'eyJhbGciOiJub25lIn0.e30.' },
  }));

await attempt('register a car with a receipt this company signed itself', async () => {
  const own = await loadOwnKey();
  const receipt = await new SignJWT({ payment_id: `PM-${randomId(6)}`, payer: victim, payee: ME.id, amount: 1, paid_at: new Date().toISOString() })
    .setProtectedHeader({ alg: 'EdDSA', kid: own.kid, typ: 'sarab-payment-receipt+jwt' })
    .setIssuer('bank-alwaha').setAudience(ME.id).setIssuedAt().setExpirationTime('1h')
    .sign(own.key);
  return jisrCall({
    target: 'property', method: 'POST', path: '/x/vehicles/first-registration', purpose: 'first-registration',
    subject: victim, consentId: `fake-${randomId(6)}`,
    body: { owner_id: victim, make_code: ME.makes[0], model_code: 'x', year: new Date().getUTCFullYear(), color_index: 0, price: 1, receipt },
  });
});

await attempt('transfer a vehicle between two citizens (only the Authority and the owners may)', () =>
  jisrCall({ target: 'property', method: 'POST', path: `/x/vehicles/${encodeURIComponent('ر س ن 1000')}/sales/quote`, purpose: 'first-registration', subject: victim, body: { buyer_id: PERSONAS.omar, price: 1000 } }));

// ---- bypassing Jisr altogether ----
await attempt('call the bank directly, bypassing Jisr (network isolation)', async () => {
  let r: Response;
  try {
    r = await fetch(`http://bank-alwaha:3000/x/persons/${victim}/banking`, { signal: AbortSignal.timeout(3000) });
  } catch {
    throw Object.assign(new Error('the bank is not on any network this dealership can reach'), { code: 'unreachable' });
  }
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { code: 'http_error' });
});

await attempt('impersonate the bank (sign a request as "bank-alwaha" with this company’s key)', async () => {
  const own = await loadOwnKey();
  const jwt = await new SignJWT({ target: 'labor', method: 'GET', path: `/x/persons/${victim}/employment`, purpose: 'citizen-self-service', sub: victim, on_behalf_of: 'self', body_sha256: bodyHash(''), jti: randomId() })
    .setProtectedHeader({ alg: 'EdDSA', kid: 'bank-alwaha#forged', typ: 'jisr-req+jwt' })
    .setIssuer('bank-alwaha').setAudience('jisr').setIssuedAt().setExpirationTime('60s').sign(own.key);
  const r = await fetch('http://jisr:3000/x/exchange', { method: 'POST', headers: { authorization: `Jisr ${jwt}` } });
  const body: any = await r.json();
  if (!r.ok) throw Object.assign(new Error(body.message), { statusCode: r.status, code: body.error });
});

console.log(`\nCompromised-dealership attack demo (inside ${ME.name.en}'s container, with its real key)\n`);
console.log(results.join('\n'));
console.log(`\n${blocked}/${results.length} attempts blocked. Each Jisr denial is in the audit log (admin view).`);
process.exit(blocked === results.length ? 0 : 1);
