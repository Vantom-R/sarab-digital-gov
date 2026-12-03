// The President of the Republic — one citizen, with privileges over HIS OWN affairs only.
//
// The identifiers in this file say "royal": that is the internal code name of this part of the system
// (like "sarab" itself), kept unchanged because signatures, JWT typ values, event subjects, the
// database and the Jisr rules all depend on it. Everything a person reads says "President".
//
// What the office gives him, and what it does not:
//   * his national ID is a single, documented exception to the Luhn check digit (seed.ts);
//   * his account at Bank Al-Waha is the Presidential Treasury: payments from it always succeed, every
//     movement is still recorded, and a running total spent is kept (services/bank-alwaha/src/money.ts);
//   * limits that exist to protect a citizen from themselves (a loan limit, one loan at a time, a
//     showroom's stock) do not block him for his own affairs;
//   * he gets NO extra access to anyone else's data or records. There is no presidential Jisr rule, no
//     presidential staff role, no reading of another person's record anywhere in this code base. He
//     signs in and is audited exactly like any other citizen, with "the President" named as the actor;
//   * the Presidency (its own Jisr member, its own key) signs presidential decrees. The President
//     writes them; the key is the Presidency's, not his, and no other member can use it.
//
// His display name is never hard-coded: it comes from PRESIDENT_NAME in .env ("ar|en", or one name used
// in both languages). The public repository defaults to "الرئيس" / "The President".
import type { Bilingual } from './catalog.ts';

/** The President's national ID. It does NOT pass the Luhn check digit: see isValidNationalId in seed.ts. */
export const ROYAL_ID = '1111111111';

/** The Jisr member that signs presidential decrees (displayed as "Presidency" / "رئاسة الجمهورية"). */
export const ROYAL_COURT = 'royal-court';

export const isRoyal = (id: string | null | undefined): boolean => id === ROYAL_ID;

const DEFAULT_PRESIDENT_NAME = 'الرئيس|The President';

/**
 * The President's display name, from .env (PRESIDENT_NAME="ar|en"). Never hard-coded in a service.
 * KING_NAME is the previous name of the same setting and still works, so an existing .env keeps running.
 */
export function presidentName(): Bilingual {
  const raw = (process.env.PRESIDENT_NAME ?? '').trim() || (process.env.KING_NAME ?? '').trim() || DEFAULT_PRESIDENT_NAME;
  const [ar, en] = raw.split('|');
  return { ar: (ar ?? '').trim() || 'الرئيس', en: (en ?? ar ?? '').trim() || 'The President' };
}

/** The Presidential Treasury account number at Bank Al-Waha (one account, fixed, visible to him only). */
export const TREASURY_ACCOUNT = 'SRB01 WAHA 0000 0000 0001';

/** Decree numbers: RD-<year>-<4 digits> ("RD" is part of every decree already issued). */
export const DECREE_NUMBER = /^RD-\d{4}-\d{4}$/;
export const decreeNumber = (year: number, seq: number) => `RD-${year}-${String(seq).padStart(4, '0')}`;

/** What a decree can be about. A naturalisation decree names the person it is for. */
export const DECREE_KINDS = ['general', 'naturalisation'] as const;
export type DecreeKind = (typeof DECREE_KINDS)[number];
