// Registering a brand-new vehicle to its FIRST owner, after a citizen bought it from a dealership.
//
// The dealership asks; the Authority decides. What it checks, in this order:
//   1. the caller is a licensed dealership (packages/shared/src/dealers.ts) and is the dealer for that
//      make — a Toyota dealer cannot register a Ferrari;
//   2. the bank's RECEIPT verifies: signed by Bank Al-Waha, for this dealership, for this buyer and for
//      exactly the price given. So a dealership cannot register a car nobody paid for, and cannot change
//      the amount afterwards — the signed receipt would no longer match;
//   3. the make, model, model year and colour exist in the real catalog (codes, never free text);
//   4. the buyer is an adult, from a signed "over 18" proof by Mithaq — never a birth date.
// Only then is a plate allocated and the vehicle written, with a registration valid for a set period.
// `first_registrations.payment_id` is unique: one payment registers at most one car, ever.
import type { FastifyInstance } from 'fastify';
import { jwtVerify } from 'jose';
import type { Db } from '#shared/db.ts';
import { tx } from '#shared/db.ts';
import { httpError, S } from '#shared/http.ts';
import { requireJisr } from '#shared/jisr.ts';
import { memberPublicKey, randomId } from '#shared/crypto.ts';
import { emitEvent } from '#shared/events.ts';
import { ID_SCHEMA } from '#shared/records.ts';
import { makePlate } from '#shared/seed-ministries.ts';
import { COLORS, makeByCode, modelByCode, yearsFor } from '#shared/vehicles.ts';
import { dealerById, dealerSells, FIRST_REGISTRATION_YEARS, TRIMS, type TrimKey } from '#shared/dealers.ts';
import { iso, vehicleFields, vehicleView, VEHICLE_SCHEMA } from './vehicle.ts';
import { buyerIsAdult } from './sales.ts';

const MAX_PRICE = 5_000_000;

export function registerFirstRegistration(app: FastifyInstance, db: Db): void {
  app.post('/x/vehicles/first-registration', {
    schema: {
      tags: ['exchange (via Jisr only)'], security: [{ jisr: [] }],
      summary: `Register a new vehicle to its first owner against the bank's signed payment receipt (valid for ${FIRST_REGISTRATION_YEARS} years)`,
      body: {
        type: 'object', additionalProperties: false,
        required: ['owner_id', 'make_code', 'model_code', 'year', 'color_index', 'price', 'receipt'],
        properties: {
          owner_id: ID_SCHEMA,
          make_code: { type: 'string', maxLength: 40 },
          model_code: { type: 'string', maxLength: 40 },
          year: { type: 'integer', minimum: 1990, maximum: 2100 },
          color_index: { type: 'integer', minimum: 0, maximum: COLORS.length - 1 },
          trim: { type: 'string', enum: Object.keys(TRIMS) },
          price: { type: 'integer', minimum: 1, maximum: MAX_PRICE },
          order_reference: { type: 'string', maxLength: 60 },
          receipt: { type: 'string', maxLength: 8000 },
        },
      },
      response: {
        201: { type: 'object', properties: { plate: { type: 'string' }, registration_expiry: { type: 'string', format: 'date' }, vehicle: VEHICLE_SCHEMA, dealer: S.bilingual } },
        403: S.error, 409: S.error, 422: S.error,
      },
    },
  }, async (req, reply) => {
    const ctx = requireJisr(req);
    const b = req.body as {
      owner_id: string; make_code: string; model_code: string; year: number; color_index: number;
      trim?: TrimKey; price: number; order_reference?: string; receipt: string;
    };
    const dealer = dealerById(ctx.client);
    if (!dealer) throw httpError(403, 'not_a_dealership', 'Only a licensed car dealership may register a new vehicle');
    if (ctx.purpose !== 'first-registration') throw httpError(403, 'wrong_purpose', 'This route only serves a first registration');
    if (ctx.subject !== b.owner_id) throw httpError(403, 'subject_mismatch', 'The declared subject is not the owner');
    if (!dealerSells(dealer.id, b.make_code)) throw httpError(403, 'not_this_dealer', `${dealer.name.en} is not the dealer for ${b.make_code}`);

    // The money: a receipt signed by the bank, for this dealership, this buyer and this amount.
    let receipt: any;
    try {
      ({ payload: receipt } = await jwtVerify(b.receipt, await memberPublicKey('bank-alwaha'), {
        issuer: 'bank-alwaha', audience: dealer.id, typ: 'sarab-payment-receipt+jwt',
      }));
    } catch (e) {
      throw httpError(422, 'receipt_invalid', `The payment receipt could not be verified: ${(e as Error).message}`);
    }
    if (receipt.payer !== b.owner_id) throw httpError(422, 'receipt_invalid', 'The receipt names a different payer');
    if (receipt.payee !== dealer.id) throw httpError(422, 'receipt_invalid', 'The receipt names a different payee');
    if (Number(receipt.amount) !== b.price) throw httpError(422, 'price_changed', 'The price does not match the amount that was paid');
    const paymentId = String(receipt.payment_id ?? '');
    if (!paymentId) throw httpError(422, 'receipt_invalid', 'The receipt has no payment id');

    // One payment registers one car: a replayed receipt gets the same plate back, never a second car.
    const already = (await db.query('SELECT * FROM first_registrations WHERE payment_id = $1', [paymentId])).rows[0];
    if (already) {
      const v = (await db.query('SELECT * FROM vehicles WHERE plate = $1', [already.plate])).rows[0];
      return { plate: already.plate, registration_expiry: iso(v?.registration_expiry), vehicle: v ? vehicleView(v) : null, dealer: dealer.name };
    }

    // The catalog decides what can exist: make, model, model year, colour.
    const mk = makeByCode(b.make_code);
    const mo = modelByCode(b.make_code, b.model_code);
    if (!mk || !mo) throw httpError(422, 'unknown_model', 'That make and model are not in the vehicle catalog');
    const years = yearsFor(mo);
    if (b.year < years.from || b.year > years.to) throw httpError(422, 'not_in_production', `The ${mo.name.en} was not built in ${b.year}`, { from: years.from, to: years.to });
    const color = COLORS[b.color_index];
    if (!color) throw httpError(422, 'unknown_colour', 'That colour is not in the register');

    // The buyer: an adult, alive — a signed yes/no, never a birth date.
    await buyerIsAdult(b.owner_id);

    const out = await tx(db, async (c) => {
      let plate = '';
      for (let i = 0; i < 20 && !plate; i++) {
        const cand = makePlate((arr) => arr[Math.floor(Math.random() * arr.length)]!, 1000 + Math.floor(Math.random() * 9000));
        if (!(await c.query('SELECT 1 FROM vehicles WHERE plate = $1', [cand])).rowCount) plate = cand;
      }
      if (!plate) throw httpError(503, 'no_plate', 'No free plate number, try again');
      const { rows: [v] } = await c.query(
        `INSERT INTO vehicles (plate, owner_id, make_code, model_code, body_type, year, color, trim, first_owner_id, registration_expiry)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$2,(current_date + make_interval(years => $9))::date) RETURNING *`,
        [plate, b.owner_id, b.make_code, b.model_code, mo.body, b.year, color, b.trim ?? null, FIRST_REGISTRATION_YEARS]);
      const id = `FR-${randomId(8)}`;
      try {
        await c.query(
          'INSERT INTO first_registrations (id, plate, owner_id, dealer, price, payment_id, order_reference, jisr_request_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
          [id, plate, b.owner_id, dealer.id, b.price, paymentId, b.order_reference ?? null, ctx.requestId]);
      } catch (e: any) {
        // Another request registered this very payment first.
        if (e?.code === '23505') throw httpError(409, 'already_registered', 'This payment has already registered a vehicle');
        throw e;
      }
      const fields = { ...vehicleFields({ plate, make_code: b.make_code, model_code: b.model_code, year: b.year, color }), registration_expiry: iso(v.registration_expiry) };
      await c.query('INSERT INTO record_changes (national_id, action, detail, actor, jisr_request_id) VALUES ($1,$2,$3,$4,$5)',
        [b.owner_id, 'vehicle.first_registered', { ...fields, dealer: dealer.id, price: b.price, payment_id: paymentId }, `company:${dealer.id}`, ctx.requestId]);
      await emitEvent(c, 'property.vehicle.first_registered', {
        subjects: [b.owner_id], correlationId: id, lang: ctx.lang,
        data: {
          ...fields, owner_id: b.owner_id, dealer: dealer.id, dealer_name: dealer.name, price: b.price,
          trim: b.trim ?? null, trim_name: b.trim ? TRIMS[b.trim].name : null, payment_id: paymentId, years: FIRST_REGISTRATION_YEARS,
        },
      });
      return { plate, vehicle: vehicleView(v), registration_expiry: iso(v.registration_expiry) };
    });
    reply.status(201);
    return { ...out, dealer: dealer.name };
  });
}
