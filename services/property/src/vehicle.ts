// One place that turns a stored vehicle row into what the APIs return.
//
// A row holds the catalog codes (make_code "toyota", model_code "camry") and the body type; the names,
// in Arabic and English, come from the real catalog (packages/shared/src/vehicles.ts). So every screen,
// message and document shows the same wording, and renaming a model renames every record.
import { S } from '#shared/http.ts';
import { BODY_TYPES, vehicleLabel, vehicleNames, type BodyKey } from '#shared/vehicles.ts';
import type { Bilingual } from '#shared/catalog.ts';
import type { Lang } from '#shared/lang.ts';

/** Days from a registration expiry date (negative = expired). */
export const daysLeft = (expiry: string) => Math.floor((new Date(`${expiry}T00:00:00Z`).getTime() - Date.now()) / 86_400_000);
export const vehicleStatus = (expiry: string) => {
  const d = daysLeft(expiry);
  return { status: d < 0 ? 'expired' : d <= 30 ? 'expiring_soon' : 'valid', days_left: d };
};
/** A date column as "YYYY-MM-DD" (pg hands back a Date). */
export const iso = (d: unknown): string => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? '')).slice(0, 10);

export interface VehicleRow {
  plate: string; make_code: string; model_code: string; body_type: string | null; year: number;
  color: Bilingual; registration_expiry: unknown;
}

/** What every API returns for a vehicle: codes, names in both languages, body type, colour and status. */
export function vehicleView(v: VehicleRow) {
  const names = vehicleNames(v.make_code, v.model_code);
  const expiry = iso(v.registration_expiry);
  return {
    plate: v.plate, make_code: v.make_code, model_code: v.model_code,
    make: names.make, model: names.model,
    body_type: v.body_type && v.body_type in BODY_TYPES ? BODY_TYPES[v.body_type as BodyKey] : names.body_type,
    year: v.year, color: v.color, registration_expiry: expiry, ...vehicleStatus(expiry),
  };
}

/** "Toyota Camry 2022 — plate ر س ن 4821" in one language (events, contracts, messages). */
export const vehicleLine = (v: { make_code: string; model_code: string; year: number; plate: string }, lang: Lang) =>
  `${vehicleLabel(v.make_code, v.model_code)[lang]} ${v.year} — ${v.plate}`;

/** What an event carries about a vehicle, so the message can be written in either language. */
export const vehicleFields = (v: { plate: string; make_code: string; model_code: string; year: number; color?: Bilingual }) => {
  const names = vehicleNames(v.make_code, v.model_code);
  return { plate: v.plate, make_code: v.make_code, model_code: v.model_code, make: names.make, model: names.model, year: v.year, ...(v.color ? { color: v.color } : {}) };
};

/** OpenAPI shape of a vehicle (shared by every route that returns one). */
export const VEHICLE_SCHEMA = {
  type: 'object',
  properties: {
    plate: { type: 'string' }, make_code: { type: 'string' }, model_code: { type: 'string' },
    make: S.bilingual, model: S.bilingual, body_type: S.bilingual, year: { type: 'integer' }, color: S.bilingual,
    registration_expiry: { type: 'string', format: 'date' },
    status: { type: 'string', enum: ['valid', 'expiring_soon', 'expired'] }, days_left: { type: 'integer' },
  },
} as const;

/** The columns every read of a vehicle needs. */
export const VEHICLE_COLUMNS = 'plate, make_code, model_code, body_type, year, color, registration_expiry';
