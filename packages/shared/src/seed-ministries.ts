// Deterministic FAKE ministry data. Each ministry calls only its own generator, keyed by
// national ID, so data stays consistent across services without any shared database.
// All institutions, employers and places are fictional; the vehicle catalog is real (vehicles.ts).
import { createHash } from 'node:crypto';
import type { Bilingual } from './catalog.ts';
import { ageOn, population, PERSONAS, type SeedPerson } from './seed.ts';
import { isRoyal, TREASURY_ACCOUNT } from './royal.ts';
import { COLORS, MAKES, PLATE_LETTERS, yearsFor, type BodyKey, type VehicleMake } from './vehicles.ts';

/** PRNG seeded from (national ID, domain) — independent of population order. */
function rng(id: string, domain: string) {
  let seed = createHash('sha256').update(`${domain}:${id}`).digest().readUInt32BE(0);
  const next = () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)),
    pick: <T,>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)]!,
    chance: (p: number) => next() < p,
  };
}
/** Persona IDs are assigned while the population is generated, so make sure it ran. */
const personas = () => { population(); return PERSONAS; };
const bi = (ar: string, en: string): Bilingual => ({ ar, en });
const yearOf = (d: string) => Number(d.slice(0, 4));
const today = () => new Date();
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (n: number) => { const d = today(); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

// ---------------- Education ----------------

export interface Degree {
  id: string; level: 'secondary' | 'diploma' | 'bachelor' | 'master' | 'doctorate';
  level_name: Bilingual; field: Bilingual; institution: Bilingual; graduation_year: number; grade: Bilingual;
}
export interface Enrollment { institution: Bilingual; stage: Bilingual; since_year: number }

export const UNIS = [
  bi('جامعة سراب الوطنية', 'Sarab National University'),
  bi('جامعة رأس المرجان للعلوم والتقنية', 'Ras Al-Murjan University of Science & Technology'),
  bi('كلية الواحة', 'Al-Waha College'),
] as const;
export const INSTITUTES = [bi('معهد جبل السحاب التقني', 'Jabal Al-Sahab Technical Institute'), bi('المعهد الصحي بمدينة القمر', 'Madinat Al-Qamar Health Institute')] as const;
export const FIELDS = [
  bi('علوم الحاسب', 'Computer Science'), bi('الطب', 'Medicine'), bi('الهندسة المدنية', 'Civil Engineering'),
  bi('إدارة الأعمال', 'Business Administration'), bi('القانون', 'Law'), bi('التربية', 'Education'),
  bi('الأدب العربي', 'Arabic Literature'), bi('المحاسبة', 'Accounting'), bi('التمريض', 'Nursing'),
] as const;
export const GRADES = [bi('ممتاز', 'Excellent'), bi('جيد جدًا', 'Very good'), bi('جيد', 'Good')] as const;
export const LEVEL_NAMES: Record<Degree['level'], Bilingual> = {
  secondary: bi('الثانوية العامة', 'Secondary school certificate'),
  diploma: bi('دبلوم', 'Diploma'),
  bachelor: bi('بكالوريوس', "Bachelor's degree"),
  master: bi('ماجستير', "Master's degree"),
  doctorate: bi('دكتوراه', 'Doctorate'),
};

export function educationFor(p: SeedPerson): { degrees: Degree[]; enrollment: Enrollment | null } {
  if (isRoyal(p.national_id)) return { degrees: [], enrollment: null };   // the President's schooling is not a public record
  const r = rng(p.national_id, 'education');
  const age = ageOn(p.birth_date);
  const by = yearOf(p.birth_date);
  const degrees: Degree[] = [];
  const add = (level: Degree['level'], year: number, institution: Bilingual, field: Bilingual) =>
    degrees.push({ id: `${p.national_id}-${level}`, level, level_name: LEVEL_NAMES[level], field, institution, graduation_year: year, grade: r.pick(GRADES) });

  if (age < 6) return { degrees, enrollment: null };
  if (age < 18) {
    const stage = age < 12 ? bi('المرحلة الابتدائية', 'Primary school') : age < 15 ? bi('المرحلة المتوسطة', 'Intermediate school') : bi('المرحلة الثانوية', 'Secondary school');
    return { degrees, enrollment: { institution: bi(`مدرسة ${p.address.district.ar}`, `${p.address.district.en} School`), stage, since_year: by + (age < 12 ? 6 : age < 15 ? 12 : 15) } };
  }
  const forced = p.national_id === personas().layla || p.national_id === personas().omar;
  if (!forced && by < 1955 && !r.chance(0.4)) return { degrees, enrollment: null }; // older generation: fewer formal records
  add('secondary', by + 18, bi(`ثانوية ${p.address.city.ar}`, `${p.address.city.en} Secondary School`), bi('عام', 'General'));
  if (forced || r.chance(0.65)) {
    const field = p.national_id === personas().layla ? FIELDS[0] : r.pick(FIELDS);
    if (r.chance(0.2) && !forced) add('diploma', by + 20, r.pick(INSTITUTES), field);
    else if (age >= 22) {
      const uni = r.pick(UNIS);
      add('bachelor', by + 22, uni, field);
      if ((p.national_id === personas().layla || r.chance(0.25)) && age >= 25) add('master', by + 25, r.pick(UNIS), field);
      if (r.chance(0.06) && age >= 30) add('doctorate', by + 29, UNIS[0], field);
    }
  }
  const enrollment = age < 23 && degrees.length === 1 ? { institution: r.pick(UNIS), stage: bi('طالب جامعي', 'University student'), since_year: by + 18 } : null;
  return { degrees, enrollment };
}

// ---------------- Health (minimal, fake) ----------------

export interface HealthSummary {
  blood_type: string;
  allergies: Bilingual[];
  chronic_conditions: Bilingual[];
  vaccinations: { name: Bilingual; date: string }[];
  primary_clinic: Bilingual;
  organ_donor: boolean;
}
export const ALLERGIES = [bi('البنسلين', 'Penicillin'), bi('الفول السوداني', 'Peanuts'), bi('غبار الطلع', 'Pollen'), bi('اللاكتوز', 'Lactose')] as const;
export const CONDITIONS = [bi('ارتفاع ضغط الدم', 'Hypertension'), bi('السكري من النوع الثاني', 'Type 2 diabetes'), bi('الربو', 'Asthma')] as const;

export function healthFor(p: SeedPerson): HealthSummary {
  const r = rng(p.national_id, 'health');
  const age = ageOn(p.birth_date);
  const by = yearOf(p.birth_date);
  const vacc: HealthSummary['vaccinations'] = [];
  if (by + 1 <= today().getUTCFullYear()) vacc.push({ name: bi('الحصبة والنكاف والحصبة الألمانية', 'MMR'), date: `${by + 1}-03-15` });
  if (age >= 12) vacc.push({ name: bi('الكزاز (جرعة منشطة)', 'Tetanus booster'), date: `${Math.min(by + 12 + r.int(0, 20), today().getUTCFullYear())}-09-01` });
  if (age >= 50 || r.chance(0.4)) vacc.push({ name: bi('الإنفلونزا الموسمية', 'Seasonal influenza'), date: `${today().getUTCFullYear() - (r.chance(0.5) ? 0 : 1)}-10-${String(r.int(1, 28)).padStart(2, '0')}` });
  return {
    blood_type: r.pick(['O+', 'A+', 'B+', 'AB+', 'O-', 'A-', 'B-']),
    allergies: r.chance(0.3) ? [r.pick(ALLERGIES)] : [],
    chronic_conditions: age >= 45 && r.chance(0.35) ? [r.pick(CONDITIONS)] : age < 45 && r.chance(0.07) ? [CONDITIONS[2]] : [],
    vaccinations: vacc,
    primary_clinic: bi(`مركز صحي ${p.address.district.ar} — ${p.address.city.ar}`, `${p.address.district.en} Health Centre — ${p.address.city.en}`),
    organ_donor: age >= 18 && r.chance(0.3),
  };
}

// ---------------- Labor & Social Insurance ----------------

export type EmploymentStatus = 'employed' | 'self_employed' | 'student' | 'retired' | 'job_seeking' | 'child';
export interface Employment {
  status: EmploymentStatus;
  status_name: Bilingual;
  employer: { name: Bilingual; sector: 'government' | 'private' } | null;
  job_title: Bilingual | null;
  since: string | null;
  monthly_income: number; // Sarabi dinars (SRD)
  income_source: Bilingual;
  social_insurance: { number: string; contribution_months: number; pension: number | null } | null;
}
export const STATUS_NAMES: Record<EmploymentStatus, Bilingual> = {
  employed: bi('موظف', 'Employed'), self_employed: bi('صاحب عمل حر', 'Self-employed'), student: bi('طالب', 'Student'),
  retired: bi('متقاعد', 'Retired'), job_seeking: bi('باحث عن عمل', 'Job-seeking'), child: bi('قاصر', 'Minor'),
};
export const EMPLOYERS: { name: Bilingual; sector: 'government' | 'private'; titles: Bilingual[] }[] = [
  { name: bi('شركة سراب للاتصالات', 'Sarab Telecom Company'), sector: 'private', titles: [bi('مهندس شبكات', 'Network engineer'), bi('مطوّر برمجيات', 'Software developer'), bi('مدير مشروع', 'Project manager')] },
  { name: bi('مستشفى واحة النخيل العام', 'Wahat Al-Nakheel General Hospital'), sector: 'government', titles: [bi('طبيب', 'Physician'), bi('ممرض', 'Nurse'), bi('صيدلي', 'Pharmacist')] },
  { name: bi('وزارة التعليم', 'Ministry of Education'), sector: 'government', titles: [bi('معلم', 'Teacher'), bi('مشرف تربوي', 'Education supervisor')] },
  { name: bi('شركة المرجان للطاقة', 'Al-Murjan Energy Company'), sector: 'private', titles: [bi('فني صيانة', 'Maintenance technician'), bi('محاسب', 'Accountant'), bi('مهندس', 'Engineer')] },
  { name: bi('مطاعم جبل السحاب', 'Jabal Al-Sahab Restaurants'), sector: 'private', titles: [bi('مدير فرع', 'Branch manager'), bi('طاهٍ', 'Chef')] },
  { name: bi('بلدية مدينة القمر', 'Madinat Al-Qamar Municipality'), sector: 'government', titles: [bi('مخطط عمراني', 'Urban planner'), bi('موظف إداري', 'Administrative officer')] },
];

export function employmentFor(p: SeedPerson): Employment {
  // The President holds an office, not a job: no salary is on file; his income is the Presidential Treasury.
  if (isRoyal(p.national_id)) {
    return {
      status: 'employed', status_name: STATUS_NAMES.employed,
      employer: { name: bi('رئاسة الجمهورية', 'Presidency'), sector: 'government' },
      job_title: bi('رئيس الجمهورية', 'President of the Republic'), since: null, monthly_income: 0,
      income_source: bi('الخزينة الرئاسية', 'Presidential Treasury'), social_insurance: null,
    };
  }
  const r = rng(p.national_id, 'labor');
  const age = ageOn(p.birth_date);
  const insurance = (months: number, pension: number | null) => ({ number: `SI-${p.national_id.slice(2, 9)}`, contribution_months: months, pension });
  const base = { employer: null, job_title: null, since: null } as const;
  if (age < 16) return { ...base, status: 'child', status_name: STATUS_NAMES.child, monthly_income: 0, income_source: bi('لا يوجد', 'None'), social_insurance: null };
  if (age < 22 && p.national_id !== personas().layla) return { ...base, status: 'student', status_name: STATUS_NAMES.student, monthly_income: 0, income_source: bi('إعالة أسرية', 'Family support'), social_insurance: null };
  if (age >= 63) {
    const pension = r.int(5, 14) * 500;
    return { ...base, status: 'retired', status_name: STATUS_NAMES.retired, monthly_income: pension, income_source: bi('معاش تقاعدي', 'Retirement pension'), social_insurance: insurance(r.int(300, 460), pension) };
  }
  if (p.national_id === personas().layla) {
    const e = EMPLOYERS[0]!;
    return { status: 'employed', status_name: STATUS_NAMES.employed, employer: { name: e.name, sector: e.sector }, job_title: e.titles[1]!, since: '2016-02-01', monthly_income: 14_500, income_source: bi('راتب', 'Salary'), social_insurance: insurance(118, null) };
  }
  const roll = r.next();
  if (roll < 0.1) return { ...base, status: 'job_seeking', status_name: STATUS_NAMES.job_seeking, monthly_income: 0, income_source: bi('لا يوجد', 'None'), social_insurance: insurance(r.int(0, 60), null) };
  if (roll < 0.22) return { ...base, status: 'self_employed', status_name: STATUS_NAMES.self_employed, monthly_income: r.int(6, 40) * 500, income_source: bi('دخل عمل حر', 'Business income'), social_insurance: insurance(r.int(12, 240), null) };
  const e = r.pick(EMPLOYERS);
  const startYear = Math.max(yearOf(p.birth_date) + 22, today().getUTCFullYear() - r.int(1, 20));
  return {
    status: 'employed', status_name: STATUS_NAMES.employed, employer: { name: e.name, sector: e.sector }, job_title: r.pick(e.titles),
    since: `${startYear}-${String(r.int(1, 12)).padStart(2, '0')}-01`, monthly_income: r.int(8, 60) * 500,
    income_source: bi('راتب', 'Salary'), social_insurance: insurance((today().getUTCFullYear() - startYear) * 12, null),
  };
}

/** The bracket as a stable code, for a verifier that has to decide something (a bank's loan limit). */
export type IncomeBracketCode = 'none' | 'under_5k' | '5k_10k' | '10k_20k' | 'over_20k';
export function incomeBracketCode(monthly: number): IncomeBracketCode {
  if (monthly <= 0) return 'none';
  if (monthly < 5_000) return 'under_5k';
  if (monthly < 10_000) return '5k_10k';
  if (monthly < 20_000) return '10k_20k';
  return 'over_20k';
}

/** Coarse bracket — a proof instead of the exact salary. */
export function incomeBracket(monthly: number): Bilingual {
  if (monthly <= 0) return bi('لا يوجد دخل', 'No income');
  if (monthly < 5_000) return bi('أقل من 5,000 دينار', 'Under 5,000 SRD');
  if (monthly < 10_000) return bi('5,000 – 10,000 دينار', '5,000 – 10,000 SRD');
  if (monthly < 20_000) return bi('10,000 – 20,000 دينار', '10,000 – 20,000 SRD');
  return bi('أكثر من 20,000 دينار', 'Over 20,000 SRD');
}

// ---------------- Property & Vehicles ----------------
// The vehicle catalog is REAL (packages/shared/src/vehicles.ts): real makes, real models, their body
// types and the model years they were sold in. A vehicle record stores the make and model CODES; the
// names come from the catalog, in both languages.

export interface Vehicle {
  plate: string; make_code: string; model_code: string; body_type: BodyKey; year: number; color: Bilingual;
  registration_expiry: string; status: 'valid' | 'expiring_soon' | 'expired';
}
export interface PropertyDeed { deed_no: string; type: Bilingual; city: Bilingual; district: Bilingual; area_m2: number; share_percent: number }

export { COLORS, PLATE_LETTERS } from './vehicles.ts';

/** A plate as the register writes it: three letters and four digits, e.g. "ر س ن 4821". */
export function makePlate(pick: <T>(a: readonly T[]) => T, digits: number): string {
  const l = [pick(PLATE_LETTERS), pick(PLATE_LETTERS), pick(PLATE_LETTERS)].map((x) => x.ar).join(' ');
  return `${l} ${digits}`;
}

/** How likely a make is on Sarab's roads: mass-market makes are common, exotics are rare. */
const WEIGHT: Record<string, number> = {
  toyota: 22, hyundai: 14, kia: 11, nissan: 10, chevrolet: 7, ford: 6, honda: 5, mazda: 5, mitsubishi: 4,
  lexus: 4, gmc: 3, isuzu: 2, suzuki: 2, 'mercedes-benz': 3, bmw: 2, 'land-rover': 1, 'range-rover': 1,
  jeep: 1, dodge: 1, cadillac: 1, audi: 1, volkswagen: 1, volvo: 1, genesis: 1, mg: 2, geely: 1, changan: 1,
  chery: 1, haval: 1, jetour: 1, gac: 1, byd: 1, tesla: 1, porsche: 0.4,
  bentley: 0.1, 'rolls-royce': 0.1, ferrari: 0.1, lamborghini: 0.1, maserati: 0.2,
};
const TOTAL_WEIGHT = MAKES.reduce((a, mk) => a + (WEIGHT[mk.code] ?? 1), 0);

function pickMake(next: () => number): VehicleMake {
  let x = next() * TOTAL_WEIGHT;
  for (const mk of MAKES) { x -= WEIGHT[mk.code] ?? 1; if (x <= 0) return mk; }
  return MAKES[0]!;
}

function vehicleStatus(expiry: string): Vehicle['status'] {
  const days = (new Date(`${expiry}T00:00:00Z`).getTime() - Date.now()) / 86_400_000;
  return days < 0 ? 'expired' : days <= 30 ? 'expiring_soon' : 'valid';
}

export function assetsFor(p: SeedPerson): { vehicles: Vehicle[]; properties: PropertyDeed[] } {
  if (isRoyal(p.national_id)) return { vehicles: [], properties: [] };   // the state estate is not in this register
  const r = rng(p.national_id, 'property');
  const age = ageOn(p.birth_date);
  const vehicles: Vehicle[] = [];
  const properties: PropertyDeed[] = [];
  if (age < 18) return { vehicles, properties };
  const nVehicles = p.national_id === personas().saleh ? 1 : r.chance(0.7) ? r.int(1, 2) : 0;
  for (let i = 0; i < nVehicles; i++) {
    const mk = pickMake(r.next);
    const mo = r.pick(mk.models);
    const { from, to } = yearsFor(mo);
    // Model years lean recent: most cars on the road are from the last few years, a few are much older.
    const year = Math.max(from, to - Math.floor(r.next() * r.next() * (to - from + 1)));
    // Saleh's registration is about to expire — used for the phase 3 delegation demo.
    const expiry = p.national_id === personas().saleh ? addDays(12) : addDays(r.int(-40, 360));
    vehicles.push({
      plate: makePlate(r.pick, r.int(1000, 9999)), make_code: mk.code, model_code: mo.code, body_type: mo.body,
      year, color: r.pick(COLORS), registration_expiry: expiry, status: vehicleStatus(expiry),
    });
  }
  if (age >= 28 && (p.marital_status === 'married' || r.chance(0.3)) && r.chance(0.6)) {
    properties.push({
      deed_no: `DEED-${p.national_id.slice(4, 10)}-${r.int(10, 99)}`,
      type: r.pick([bi('شقة', 'Apartment'), bi('فيلا', 'Villa'), bi('أرض سكنية', 'Residential land')]),
      city: p.address.city, district: p.address.district, area_m2: r.int(9, 60) * 10, share_percent: p.marital_status === 'married' && r.chance(0.5) ? 50 : 100,
    });
  }
  return { vehicles, properties };
}


// ---------------- Bank Al-Waha: balances and transaction history ----------------
// The bank is a private company: these are ITS records, so they are generated from the bank's own
// seed (rng(id, 'bank')) and never from the Ministry of Labor's salary figures — the bank does not know
// anyone's salary. Some citizens can easily afford a new car, others cannot: that is the point of the
// "not enough balance" case in the buying flow.

export interface BankTransaction {
  /** ISO timestamp */
  at: string;
  direction: 'in' | 'out';
  amount: number;
  kind: 'opening' | 'salary' | 'pension' | 'transfer' | 'rent' | 'groceries' | 'utilities' | 'fuel';
  description: Bilingual;
}
export interface BankSeed { account_number: string; balance: number; transactions: BankTransaction[]; unlimited?: boolean }

/** Balances of the documented personas, so the demos and the tests always tell the same story. */
const PERSONA_BALANCE = (): Record<string, number> => ({
  [personas().layla]: 38_000,    // employed, but a new car needs a loan
  [personas().omar]: 2_800,      // cannot afford a car: the "payment refused" case
  [personas().aminah]: 158_000,  // can pay for a car outright
  [personas().saleh]: 96_000,
});

const monthsAgo = (n: number, day: number): string => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - n);
  d.setUTCDate(Math.min(day, 28));
  d.setUTCHours(9, 0, 0, 0);
  return d.toISOString();
};

/**
 * This person's account at Bank Al-Waha, or null when they are not a customer (every minor, and about a
 * fifth of the adults). The history is six months of ordinary movements and the balance is where they end.
 */
export function bankingFor(p: SeedPerson): BankSeed | null {
  const age = ageOn(p.birth_date);
  if (age < 18 || p.status !== 'alive') return null;
  // The Presidential Treasury: no opening balance and no history to start with. It is never short of money,
  // and what it spends is recorded like any other account (services/bank-alwaha/src/money.ts).
  if (isRoyal(p.national_id)) return { account_number: TREASURY_ACCOUNT, balance: 0, transactions: [], unlimited: true };
  const r = rng(p.national_id, 'bank');
  const forced = PERSONA_BALANCE()[p.national_id];
  if (forced === undefined && r.chance(0.2)) return null;
  const account_number = `SRB${r.int(10, 99)} WAHA ${r.int(1000, 9999)} ${r.int(1000, 9999)} ${r.int(1000, 9999)}`;
  // A monthly income the BANK sees as deposits (it has no idea what the employer pays, only what arrives).
  // For the documented personas it is derived from the balance they must end up with, so six months of
  // ordinary movements plus an opening deposit add up to exactly that.
  const cap = age >= 63 ? 9_000 : 15_000;
  const monthly = forced !== undefined
    ? Math.min(cap, Math.max(500, Math.round(forced / 8 / 50) * 50))
    : age >= 63 ? r.int(5, 14) * 500 : r.int(0, 9) === 0 ? 0 : r.int(8, 50) * 500;
  const kind: BankTransaction['kind'] = age >= 63 ? 'pension' : monthly ? 'salary' : 'transfer';
  const label: Bilingual = kind === 'pension' ? bi('معاش تقاعدي شهري', 'Monthly pension')
    : kind === 'salary' ? bi('راتب شهري', 'Monthly salary') : bi('تحويل من الأسرة', 'Family transfer');
  const tx: BankTransaction[] = [];
  const out = (at: string, amount: number, k: BankTransaction['kind'], d: Bilingual) => { if (amount > 0) tx.push({ at, direction: 'out', amount, kind: k, description: d }); };
  for (let m = 5; m >= 0; m--) {
    const income = monthly || r.int(2, 8) * 250;
    tx.push({ at: monthsAgo(m, 1), direction: 'in', amount: income, kind, description: label });
    out(monthsAgo(m, 3), Math.round(income * (r.int(20, 35) / 100) / 50) * 50, 'rent', bi('إيجار المنزل', 'Housing rent'));
    out(monthsAgo(m, 9), r.int(3, 12) * 50, 'groceries', bi('بقالة ومشتريات', 'Groceries and shopping'));
    out(monthsAgo(m, 17), r.int(1, 5) * 50, 'utilities', bi('كهرباء وماء', 'Electricity and water'));
    out(monthsAgo(m, 23), r.int(1, 4) * 50, 'fuel', bi('وقود', 'Fuel'));
  }
  const net = tx.reduce((a, t) => a + (t.direction === 'in' ? t.amount : -t.amount), 0);
  // Where they end up. The opening deposit is whatever makes the six months add up to that balance.
  const target = forced ?? Math.max(1_500, Math.round((r.chance(0.25) ? r.int(120, 900) * 1000 : r.int(2, 90) * 1000) / 500) * 500);
  const opening = Math.max(500, target - net);
  tx.unshift({ at: monthsAgo(6, 15), direction: 'in', amount: opening, kind: 'opening', description: bi('رصيد افتتاحي', 'Opening balance') });
  return { account_number, balance: opening + net, transactions: tx };
}

export const everyone = () => population();
