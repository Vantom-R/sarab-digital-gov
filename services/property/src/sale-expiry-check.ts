// Test for the 72-hour sale offer (make e2e runs it): an offer the buyer never answered must expire by
// itself, free the vehicle for another sale, and tell both parties. Waiting three real days is not
// practical, so this takes the offers the test run left open, moves their deadline into the past, and runs
// the same sweep the Property service runs every minute.
//   node services/property/src/sale-expiry-check.ts [sale_id]
import { createDb } from '#shared/db.ts';
import { expireSales } from './sales.ts';

const db = createDb();
let failed = 0;
const check = (name: string, ok: boolean, extra?: unknown) => {
  if (!ok) failed++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${!ok && extra !== undefined ? ` — ${JSON.stringify(extra)}` : ''}`);
};
try {
  console.log('Vehicle sale offers expire by themselves (72 hours)');
  const only = process.argv[2];
  const { rows: open } = await db.query(
    "UPDATE vehicle_sales SET expires_at = now() - interval '1 minute' WHERE status = 'offered' AND ($1::text IS NULL OR id = $1) RETURNING id, plate, seller_id, buyer_id",
    [only ?? null]);
  if (!open.length) {
    check('an open offer was waiting to expire', false, { only: only ?? null });
  } else {
    const outbox = async () => (await db.query("SELECT count(*)::int AS n FROM event_outbox WHERE subject LIKE '%property.vehicle.sale.expired'")).rows[0].n as number;
    const before = await outbox();
    const n = await expireSales(db);
    const { rows: after } = await db.query('SELECT id, status, decided_at, expires_at FROM vehicle_sales WHERE id = ANY($1)', [open.map((o) => o.id)]);
    check(`every offer past its deadline is closed (${open.length})`, n === open.length && after.every((s) => s.status === 'expired'), { n, after });
    check('it expires at the moment the deadline passed', after.every((s) => new Date(s.decided_at).getTime() === new Date(s.expires_at).getTime()));
    check('both parties are told (one signed event per offer)', (await outbox()) === before + open.length);
    check('the vehicle is free to be sold again (no open sale left)',
      (await db.query("SELECT count(*)::int AS n FROM vehicle_sales WHERE plate = ANY($1) AND status = 'offered'", [open.map((o) => o.plate)])).rows[0].n === 0);
    check('the vehicle did NOT change owner', (await db.query('SELECT count(*)::int AS n FROM vehicles v JOIN vehicle_sales s ON s.plate = v.plate WHERE s.id = ANY($1) AND v.owner_id <> s.seller_id', [open.map((o) => o.id)])).rows[0].n === 0);
    check('running the sweep again changes nothing', (await expireSales(db)) === 0);
  }
  const stale = (await db.query("SELECT count(*)::int AS n FROM vehicle_sales WHERE status = 'offered' AND expires_at < now() - interval '2 minutes'")).rows[0].n;
  check('no offer anywhere stays open past its deadline', stale === 0, { stale });
} catch (e) {
  failed++;
  console.log(`  ✗ sale expiry check crashed — ${(e as Error).message}`);
} finally {
  await db.end();
}
console.log(failed ? `sale expiry: ${failed} FAILED` : 'sale expiry: all passed');
process.exit(failed ? 1 : 0);
