// The King — one citizen, with privileges over HIS OWN affairs only.
//
// What is royal, and what is not:
//   * the royal national ID is a single, documented exception to the Luhn check digit (seed.ts);
//   * his account at Bank Al-Waha is the Royal Treasury: payments from it always succeed, every
//     movement is still recorded, and a running total spent is kept (services/bank-alwaha/src/money.ts);
//   * limits that exist to protect a citizen from themselves (a loan limit, one loan at a time, a
//     showroom's stock) do not block him for his own affairs;
//   * he gets NO extra access to anyone else's data or records. There is no royal Jisr rule, no royal
//     staff role, no royal read of another person's record anywhere in this code base. He signs in and
//     is audited exactly like any other citizen, with "the King" named as the actor;
//   * the Royal Court (its own Jisr member, its own key) signs royal decrees. The King writes them;
//     the key is the Court's, not his, and no other member can use it.
//
// His display name is never hard-coded: it comes from KING_NAME in .env ("ar|en", or one name used in
// both languages). The public repository defaults to "الملك" / "The King".
import type { Bilingual } from './catalog.ts';

/** The royal national ID. It does NOT pass the Luhn check digit: see isValidNationalId in seed.ts. */
export const ROYAL_ID = '1111111111';

/** The Jisr member that signs royal decrees. */
export const ROYAL_COURT = 'royal-court';

export const isRoyal = (id: string | null | undefined): boolean => id === ROYAL_ID;

const DEFAULT_KING_NAME = 'الملك|The King';

/** The King's display name, from .env (KING_NAME="ar|en"). Never hard-coded in a service. */
export function kingName(): Bilingual {
  const raw = (process.env.KING_NAME ?? '').trim() || DEFAULT_KING_NAME;
  const [ar, en] = raw.split('|');
  return { ar: (ar ?? '').trim() || 'الملك', en: (en ?? ar ?? '').trim() || 'The King' };
}

/** The Royal Treasury account number at Bank Al-Waha (one account, fixed, visible to him only). */
export const TREASURY_ACCOUNT = 'SRB01 WAHA 0000 0000 0001';

/** Decree numbers: RD-<year>-<4 digits>. */
export const DECREE_NUMBER = /^RD-\d{4}-\d{4}$/;
export const decreeNumber = (year: number, seq: number) => `RD-${year}-${String(seq).padStart(4, '0')}`;

/** What a decree can be about. A naturalisation decree names the person it is for. */
export const DECREE_KINDS = ['general', 'naturalisation'] as const;
export type DecreeKind = (typeof DECREE_KINDS)[number];
