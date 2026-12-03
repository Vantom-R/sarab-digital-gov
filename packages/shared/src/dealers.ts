// Car dealerships — FICTIONAL private companies that sell REAL car brands.
//
// Each dealership is its own Jisr member with its own service and its own database
// (services/dealership, one container per company). A dealership has no special access to anything: it
// talks to the citizen's data only through Idhn (consent) and to the bank and the Property & Vehicles
// Authority only through Jisr, inside rules the regulator and the access policy allow.
//
// What is real and what is not:
//   * the companies, their names, cities and prices are invented (like every other business in Sarab);
//   * the makes and models come from the real catalog (packages/shared/src/vehicles.ts).
//
// `needs` is the company's OWN declared data list. The Trade & Consumer Authority caps what the sector may
// ask for (SECTOR_POLICIES in catalog.ts, sector "auto-retail"); Idhn then also holds each company to its
// own list, so a dealership asking for anything beyond it is refused before the citizen ever sees it.
import type { Bilingual } from './catalog.ts';
import { BODY_TYPES, MAKES, makeByCode, modelByCode, newestModelYear, COLORS, type BodyKey, type VehicleModel } from './vehicles.ts';

const bi = (ar: string, en: string): Bilingual => ({ ar, en });

/** What a dealership needs to sell a car and have it registered: a name, "over 18", and an address. */
export const DEALER_CLAIMS = ['full_name', 'national_id', 'age_over_18', 'address_full'];

export interface DealerInfo {
  /** Jisr member id (also the service name and the API prefix: /api/dealer-<slug>/…) */
  id: string;
  slug: string;
  name: Bilingual;
  city: Bilingual;
  about: Bilingual;
  /** make codes from the real catalog that this company is the dealer for */
  makes: string[];
  /** the claims this company declares it needs (a subset of the regulator's list for the sector) */
  needs: string[];
}

export const DEALERS: DealerInfo[] = [
  {
    id: 'dealer-sahara', slug: 'sahara',
    name: bi('معارض الصحراء للسيارات', 'Sahara Motors'),
    city: bi('واحة النخيل', 'Wahat Al-Nakheel'),
    about: bi('الوكيل المعتمد لتويوتا ولكزس في جمهورية سَراب.', 'Authorised dealer for Toyota and Lexus in the Republic of Sarab.'),
    makes: ['toyota', 'lexus'],
    needs: DEALER_CLAIMS,
  },
  {
    id: 'dealer-rayyan', slug: 'rayyan',
    name: bi('الريان موتورز', 'Al-Rayyan Motors'),
    city: bi('رأس المرجان', 'Ras Al-Murjan'),
    about: bi('هيونداي وكيا وجينيسيس — سيارات العائلة والفئات الفاخرة الكورية.', 'Hyundai, Kia and Genesis — Korean family cars and premium models.'),
    makes: ['hyundai', 'kia', 'genesis'],
    needs: DEALER_CLAIMS,
  },
  {
    id: 'dealer-nakheel', slug: 'nakheel',
    name: bi('النخيل للسيارات اليابانية', 'Nakheel Japanese Cars'),
    city: bi('مدينة القمر', 'Madinat Al-Qamar'),
    about: bi('نيسان وهوندا ومازدا وميتسوبيشي وسوزوكي وإيسوزو.', 'Nissan, Honda, Mazda, Mitsubishi, Suzuki and Isuzu.'),
    makes: ['nissan', 'honda', 'mazda', 'mitsubishi', 'suzuki', 'isuzu'],
    needs: DEALER_CLAIMS,
  },
  {
    id: 'dealer-faris', slug: 'faris',
    name: bi('الفارس للسيارات الأمريكية', 'Al-Faris American Cars'),
    city: bi('جبل السحاب', 'Jabal Al-Sahab'),
    about: bi('فورد وشيفروليه وجي إم سي وكاديلاك ودودج وجيب وتسلا.', 'Ford, Chevrolet, GMC, Cadillac, Dodge, Jeep and Tesla.'),
    makes: ['ford', 'chevrolet', 'gmc', 'cadillac', 'dodge', 'jeep', 'tesla'],
    needs: DEALER_CLAIMS,
  },
  {
    id: 'dealer-mayadeen', slug: 'mayadeen',
    name: bi('ميادين الألمانية', 'Mayadeen German Motors'),
    city: bi('واحة النخيل', 'Wahat Al-Nakheel'),
    about: bi('مرسيدس-بنز وبي إم دبليو وأودي وبورشه وفولكس فاجن وفولفو.', 'Mercedes-Benz, BMW, Audi, Porsche, Volkswagen and Volvo.'),
    makes: ['mercedes-benz', 'bmw', 'audi', 'porsche', 'volkswagen', 'volvo'],
    needs: DEALER_CLAIMS,
  },
  {
    id: 'dealer-qasr', slug: 'qasr',
    name: bi('قصر الفخامة للسيارات', 'Qasr Luxury Cars'),
    city: bi('رأس المرجان', 'Ras Al-Murjan'),
    about: bi('رولز-رويس وبنتلي وفيراري ولامبورغيني ومازيراتي ولاند روفر ورنج روفر.', 'Rolls-Royce, Bentley, Ferrari, Lamborghini, Maserati, Land Rover and Range Rover.'),
    makes: ['rolls-royce', 'bentley', 'ferrari', 'lamborghini', 'maserati', 'land-rover', 'range-rover'],
    // This company also records the buyer's nationality for its import paperwork: still its own declared
    // list, and still inside the regulator's list for the sector.
    needs: [...DEALER_CLAIMS, 'nationality'],
  },
  {
    id: 'dealer-harir', slug: 'harir',
    name: bi('طريق الحرير للسيارات', 'Silk Road Motors'),
    city: bi('وادي الريم', 'Wadi Al-Reem'),
    about: bi('إم جي وجيلي وشانجان وشيري وهافال وجيتور وجي إيه سي وبي واي دي.', 'MG, Geely, Changan, Chery, Haval, Jetour, GAC and BYD.'),
    makes: ['mg', 'geely', 'changan', 'chery', 'haval', 'jetour', 'gac', 'byd'],
    needs: DEALER_CLAIMS,
  },
];

export const DEALER_IDS = DEALERS.map((d) => d.id);
export const dealerById = (id: string): DealerInfo | undefined => DEALERS.find((d) => d.id === id);
export const dealerBySlug = (slug: string): DealerInfo | undefined => DEALERS.find((d) => d.slug === slug);
/** Is this company the dealer for that make? (The Authority checks it before a first registration.) */
export const dealerSells = (id: string, makeCode: string): boolean => !!dealerById(id)?.makes.includes(makeCode);

// ---------------- Trims ----------------

export type TrimKey = 'base' | 'comfort' | 'full' | 'sport';
export const TRIMS: Record<TrimKey, { name: Bilingual; factor: number }> = {
  base: { name: bi('الفئة الأساسية', 'Base'), factor: 1 },
  comfort: { name: bi('الفئة المتوسطة', 'Comfort'), factor: 1.12 },
  full: { name: bi('الفئة الكاملة', 'Full option'), factor: 1.28 },
  sport: { name: bi('الفئة الرياضية', 'Sport'), factor: 1.42 },
};
export const TRIM_KEYS = Object.keys(TRIMS) as TrimKey[];

// ---------------- Prices (Sarabi dinars) ----------------

type Tier = 'value' | 'mass' | 'upper' | 'premium' | 'luxury' | 'exotic';
const TIER_BASE: Record<Tier, number> = { value: 48_000, mass: 78_000, upper: 112_000, premium: 215_000, luxury: 430_000, exotic: 1_300_000 };
const TIER_OF: Record<string, Tier> = {
  suzuki: 'value', isuzu: 'value', mg: 'value', geely: 'value', changan: 'value', chery: 'value', haval: 'value', jetour: 'value', gac: 'value',
  toyota: 'mass', nissan: 'mass', honda: 'mass', mazda: 'mass', mitsubishi: 'mass', hyundai: 'mass', kia: 'mass',
  ford: 'mass', chevrolet: 'mass', dodge: 'mass', jeep: 'mass', volkswagen: 'mass', byd: 'mass',
  gmc: 'upper', lexus: 'premium', genesis: 'upper', cadillac: 'premium', tesla: 'premium', volvo: 'upper',
  'mercedes-benz': 'premium', bmw: 'premium', audi: 'premium', 'land-rover': 'premium',
  porsche: 'luxury', maserati: 'luxury', 'range-rover': 'luxury',
  bentley: 'exotic', 'rolls-royce': 'exotic', ferrari: 'exotic', lamborghini: 'exotic',
};
/** Brands whose cars sit above or below their tier (a Phantom is not a Flying Spur). */
const MAKE_FACTOR: Record<string, number> = { 'rolls-royce': 2.1, bentley: 1.35, ferrari: 1.5, lamborghini: 1.7, 'range-rover': 0.75, porsche: 0.9 };
const BODY_FACTOR: Record<BodyKey, number> = { hatchback: 0.9, sedan: 1, coupe: 1.15, sports: 1.55, suv: 1.3, crossover: 1.12, pickup: 1.2, van: 1.05, mpv: 1.15 };

/** A new car's list price: brand tier × body × trim (+ electric), rounded to the nearest 500. */
export function priceOf(makeCode: string, modelCode: string, year: number, trim: TrimKey): number {
  const mo = modelByCode(makeCode, modelCode);
  const tier = TIER_OF[makeCode] ?? 'mass';
  const body = mo ? BODY_FACTOR[mo.body] : 1;
  const ev = mo?.ev ? 1.12 : 1;
  const age = Math.max(0, newestModelYear() - 1 - year) * 0.06;
  const raw = TIER_BASE[tier] * (MAKE_FACTOR[makeCode] ?? 1) * body * ev * TRIMS[trim].factor * (1 - age);
  return Math.round(raw / 500) * 500;
}

// ---------------- Stock (deterministic, per company) ----------------

/** PRNG seeded from a string, so every container of the same company builds the same showroom. */
function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  const next = () => {
    h |= 0; h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)), pick: <T,>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)]! };
}

export interface StockCar {
  sku: string;
  make_code: string;
  model_code: string;
  body_type: BodyKey;
  year: number;
  trim: TrimKey;
  /** index into COLORS (the colour itself is resolved from the catalog) */
  color_index: number;
  price: number;
  quantity: number;
}

/** Is this model still sold new? (A showroom only has current models.) */
const soldNew = (mo: VehicleModel, year: number) => mo.from <= year && (mo.to ?? 9999) >= year;

/**
 * One company's showroom: for every make it represents, every model still in production, in this and next
 * model year, with a trim, a colour, a price and how many are on the lot. Deterministic.
 */
export function stockFor(dealerId: string): StockCar[] {
  const d = dealerById(dealerId);
  if (!d) return [];
  const thisYear = newestModelYear() - 1;
  const out: StockCar[] = [];
  for (const makeCode of d.makes) {
    const mk = makeByCode(makeCode);
    if (!mk) continue;
    for (const mo of mk.models) {
      const r = rng(`${dealerId}:${makeCode}:${mo.code}`);
      const years = [thisYear, thisYear + 1].filter((y) => soldNew(mo, y));
      if (!years.length) continue;
      const variants = r.next() < 0.45 ? 2 : 1;
      const used = new Set<string>();
      for (let i = 0; i < variants; i++) {
        const year = r.pick(years);
        const trim = r.pick(TRIM_KEYS.filter((t) => t !== 'sport' || mo.body === 'sports' || mo.body === 'coupe'));
        const key = `${year}-${trim}`;
        if (used.has(key)) continue;
        used.add(key);
        out.push({
          sku: `${d.slug}-${makeCode}-${mo.code}-${year}-${trim}`,
          make_code: makeCode, model_code: mo.code, body_type: mo.body, year, trim,
          color_index: r.int(0, COLORS.length - 1), price: priceOf(makeCode, mo.code, year, trim),
          quantity: r.int(1, 6),
        });
      }
    }
  }
  return out;
}

/** Everything a showroom listing (and a purchase record) says about one car, in both languages. */
export const stockView = (c: StockCar) => ({
  sku: c.sku, make_code: c.make_code, model_code: c.model_code,
  make: makeByCode(c.make_code)?.name ?? bi(c.make_code, c.make_code),
  model: modelByCode(c.make_code, c.model_code)?.name ?? bi(c.model_code, c.model_code),
  body_type: BODY_TYPES[c.body_type], year: c.year,
  trim: c.trim, trim_name: TRIMS[c.trim].name,
  color: COLORS[c.color_index] ?? COLORS[0]!, price: c.price, quantity: c.quantity,
});

/** How long a new car's first registration is valid. */
export const FIRST_REGISTRATION_YEARS = 3;
