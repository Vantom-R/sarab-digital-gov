// The vehicle catalog of the Property & Vehicles Authority: REAL makes and models.
//
// Everything else in Sarab is fictional (people, cities, employers, universities). Vehicles are the one
// exception: a vehicle register that lists invented brands looks like a toy, and staff recognise nothing.
// So this file holds real makes with their real current and recent models, each with its body type and
// the model years it was sold in. Names are in Arabic and English, like every other label in the system.
//
// How it is used:
//   * the seed (seed-ministries.ts) gives each adult citizen vehicles from this catalog, deterministically;
//   * the staff form ("Manage citizen" → Property) offers make → model → year → colour, NO free text
//     (packages/shared/src/records.ts turns the catalog into the pick lists, and the Property Authority
//     validates the indices again);
//   * a vehicle record stores the CODES (make "toyota", model "camry") and the names are resolved from
//     here, so one catalog change renames every record, in both languages.
//
// Adding a make or a model is append-only: never renumber or remove an entry that records may point at
// (the pick lists are indices, and stored records keep their codes).
import type { Bilingual } from './catalog.ts';

const bi = (ar: string, en: string): Bilingual => ({ ar, en });

/** Body type of a model (a model has exactly one; the form does not ask for it). */
export type BodyKey = 'sedan' | 'hatchback' | 'coupe' | 'sports' | 'suv' | 'crossover' | 'pickup' | 'van' | 'mpv';
export const BODY_TYPES: Record<BodyKey, Bilingual> = {
  sedan: bi('سيدان', 'Sedan'),
  hatchback: bi('هاتشباك', 'Hatchback'),
  coupe: bi('كوبيه', 'Coupé'),
  sports: bi('رياضية', 'Sports car'),
  suv: bi('رياضية متعددة الاستخدامات', 'SUV'),
  crossover: bi('كروس أوفر', 'Crossover'),
  pickup: bi('بيك أب', 'Pick-up'),
  van: bi('فان', 'Van'),
  mpv: bi('عائلية (7 مقاعد)', 'MPV (7 seats)'),
};

/** Where the make comes from — shown in the catalog, not asked for in the form. */
export type OriginKey = 'japan' | 'korea' | 'usa' | 'germany' | 'uk' | 'italy' | 'china' | 'sweden';
export const ORIGINS: Record<OriginKey, Bilingual> = {
  japan: bi('اليابان', 'Japan'),
  korea: bi('كوريا الجنوبية', 'South Korea'),
  usa: bi('الولايات المتحدة', 'United States'),
  germany: bi('ألمانيا', 'Germany'),
  uk: bi('المملكة المتحدة', 'United Kingdom'),
  italy: bi('إيطاليا', 'Italy'),
  china: bi('الصين', 'China'),
  sweden: bi('السويد', 'Sweden'),
};

export interface VehicleModel {
  /** stable code, unique within the make (stored in the vehicle record) */
  code: string;
  name: Bilingual;
  body: BodyKey;
  /** first model year in this catalog */
  from: number;
  /** last model year, when the model is no longer sold new */
  to?: number;
  /** battery-electric */
  ev?: boolean;
}
export interface VehicleMake {
  /** stable code (stored in the vehicle record) */
  code: string;
  name: Bilingual;
  origin: OriginKey;
  models: VehicleModel[];
}

/** m(code, ar, en, body, from, to?, ev?) */
const m = (code: string, ar: string, en: string, body: BodyKey, from: number, to?: number, ev?: true): VehicleModel =>
  ({ code, name: bi(ar, en), body, from, ...(to ? { to } : {}), ...(ev ? { ev } : {}) });

export const MAKES: VehicleMake[] = [
  // ---------------- Japan ----------------
  { code: 'toyota', name: bi('تويوتا', 'Toyota'), origin: 'japan', models: [
    m('corolla', 'كورولا', 'Corolla', 'sedan', 2008),
    m('camry', 'كامري', 'Camry', 'sedan', 2008),
    m('yaris', 'يارس', 'Yaris', 'sedan', 2008),
    m('avalon', 'أفالون', 'Avalon', 'sedan', 2008, 2022),
    m('land-cruiser', 'لاند كروزر', 'Land Cruiser', 'suv', 2008),
    m('prado', 'لاند كروزر برادو', 'Land Cruiser Prado', 'suv', 2008),
    m('fortuner', 'فورتشنر', 'Fortuner', 'suv', 2012),
    m('highlander', 'هايلاندر', 'Highlander', 'suv', 2008),
    m('rav4', 'راف فور', 'RAV4', 'crossover', 2008),
    m('c-hr', 'سي إتش آر', 'C-HR', 'crossover', 2017),
    m('rush', 'راش', 'Rush', 'crossover', 2018),
    m('hilux', 'هايلكس', 'Hilux', 'pickup', 2008),
    m('hiace', 'هايس', 'Hiace', 'van', 2008),
    m('innova', 'إنوفا', 'Innova', 'mpv', 2016),
    m('supra', 'سوبرا', 'GR Supra', 'sports', 2019),
    m('bz4x', 'بي زد فور إكس', 'bZ4X', 'crossover', 2022, undefined, true),
  ] },
  { code: 'lexus', name: bi('لكزس', 'Lexus'), origin: 'japan', models: [
    m('is', 'آي إس', 'IS', 'sedan', 2008),
    m('es', 'إي إس', 'ES', 'sedan', 2008),
    m('ls', 'إل إس', 'LS', 'sedan', 2008),
    m('ux', 'يو إكس', 'UX', 'crossover', 2019),
    m('nx', 'إن إكس', 'NX', 'crossover', 2015),
    m('rx', 'آر إكس', 'RX', 'suv', 2008),
    m('gx', 'جي إكس', 'GX', 'suv', 2010),
    m('lx', 'إل إكس', 'LX', 'suv', 2008),
    m('lm', 'إل إم', 'LM', 'mpv', 2020),
    m('rz', 'آر زد', 'RZ', 'crossover', 2023, undefined, true),
  ] },
  { code: 'nissan', name: bi('نيسان', 'Nissan'), origin: 'japan', models: [
    m('sunny', 'صني', 'Sunny', 'sedan', 2008),
    m('altima', 'ألتيما', 'Altima', 'sedan', 2008),
    m('maxima', 'ماكسيما', 'Maxima', 'sedan', 2008, 2023),
    m('patrol', 'باترول', 'Patrol', 'suv', 2008),
    m('pathfinder', 'باثفايندر', 'Pathfinder', 'suv', 2008),
    m('x-trail', 'إكس تريل', 'X-Trail', 'crossover', 2008),
    m('kicks', 'كيكس', 'Kicks', 'crossover', 2017),
    m('navara', 'نافارا', 'Navara', 'pickup', 2008),
    m('urvan', 'أورفان', 'Urvan', 'van', 2008),
    m('z', 'زد', 'Z', 'sports', 2023),
    m('ariya', 'أريا', 'Ariya', 'crossover', 2022, undefined, true),
  ] },
  { code: 'honda', name: bi('هوندا', 'Honda'), origin: 'japan', models: [
    m('city', 'سيتي', 'City', 'sedan', 2009),
    m('civic', 'سيفيك', 'Civic', 'sedan', 2008),
    m('accord', 'أكورد', 'Accord', 'sedan', 2008),
    m('hr-v', 'إتش آر في', 'HR-V', 'crossover', 2016),
    m('cr-v', 'سي آر في', 'CR-V', 'crossover', 2008),
    m('pilot', 'بايلوت', 'Pilot', 'suv', 2009),
    m('odyssey', 'أوديسي', 'Odyssey', 'mpv', 2008),
  ] },
  { code: 'mazda', name: bi('مازدا', 'Mazda'), origin: 'japan', models: [
    m('mazda2', '2', '2', 'hatchback', 2008),
    m('mazda3', '3', '3', 'sedan', 2008),
    m('mazda6', '6', '6', 'sedan', 2008),
    m('cx-3', 'سي إكس-3', 'CX-3', 'crossover', 2016, 2022),
    m('cx-30', 'سي إكس-30', 'CX-30', 'crossover', 2020),
    m('cx-5', 'سي إكس-5', 'CX-5', 'crossover', 2013),
    m('cx-9', 'سي إكس-9', 'CX-9', 'suv', 2008),
    m('mx-5', 'إم إكس-5', 'MX-5', 'sports', 2008),
  ] },
  { code: 'mitsubishi', name: bi('ميتسوبيشي', 'Mitsubishi'), origin: 'japan', models: [
    m('attrage', 'أتراج', 'Attrage', 'sedan', 2014),
    m('lancer', 'لانسر', 'Lancer', 'sedan', 2008, 2017),
    m('pajero', 'باجيرو', 'Pajero', 'suv', 2008, 2021),
    m('montero-sport', 'مونتيرو سبورت', 'Montero Sport', 'suv', 2016),
    m('outlander', 'أوتلاندر', 'Outlander', 'crossover', 2008),
    m('eclipse-cross', 'إكليبس كروس', 'Eclipse Cross', 'crossover', 2018),
    m('xpander', 'إكسباندر', 'Xpander', 'mpv', 2019),
    m('l200', 'إل 200', 'L200', 'pickup', 2008),
  ] },
  { code: 'suzuki', name: bi('سوزوكي', 'Suzuki'), origin: 'japan', models: [
    m('dzire', 'دزاير', 'Dzire', 'sedan', 2017),
    m('baleno', 'بالينو', 'Baleno', 'hatchback', 2016),
    m('swift', 'سويفت', 'Swift', 'hatchback', 2008),
    m('vitara', 'فيتارا', 'Vitara', 'crossover', 2016),
    m('jimny', 'جيمني', 'Jimny', 'suv', 2008),
    m('ertiga', 'إرتيجا', 'Ertiga', 'mpv', 2013),
  ] },
  { code: 'isuzu', name: bi('إيسوزو', 'Isuzu'), origin: 'japan', models: [
    m('d-max', 'دي-ماكس', 'D-Max', 'pickup', 2008),
    m('mu-x', 'إم يو-إكس', 'MU-X', 'suv', 2014),
  ] },
  // ---------------- Korea ----------------
  { code: 'hyundai', name: bi('هيونداي', 'Hyundai'), origin: 'korea', models: [
    m('accent', 'أكسنت', 'Accent', 'sedan', 2008),
    m('elantra', 'إلنترا', 'Elantra', 'sedan', 2008),
    m('sonata', 'سوناتا', 'Sonata', 'sedan', 2008),
    m('azera', 'أزيرا', 'Azera', 'sedan', 2008, 2022),
    m('creta', 'كريتا', 'Creta', 'crossover', 2016),
    m('kona', 'كونا', 'Kona', 'crossover', 2018),
    m('tucson', 'توسان', 'Tucson', 'crossover', 2008),
    m('santa-fe', 'سنتافي', 'Santa Fe', 'suv', 2008),
    m('palisade', 'باليسيد', 'Palisade', 'suv', 2020),
    m('staria', 'ستاريا', 'Staria', 'van', 2022),
    m('ioniq5', 'أيونيك 5', 'Ioniq 5', 'crossover', 2022, undefined, true),
  ] },
  { code: 'kia', name: bi('كيا', 'Kia'), origin: 'korea', models: [
    m('picanto', 'بيكانتو', 'Picanto', 'hatchback', 2008),
    m('rio', 'ريو', 'Rio', 'sedan', 2008),
    m('cerato', 'سيراتو', 'Cerato', 'sedan', 2008),
    m('k5', 'كي 5', 'K5', 'sedan', 2021),
    m('optima', 'أوبتيما', 'Optima', 'sedan', 2008, 2020),
    m('seltos', 'سيلتوس', 'Seltos', 'crossover', 2020),
    m('sportage', 'سبورتاج', 'Sportage', 'crossover', 2008),
    m('sorento', 'سورنتو', 'Sorento', 'suv', 2008),
    m('telluride', 'تيلورايد', 'Telluride', 'suv', 2020),
    m('carnival', 'كرنفال', 'Carnival', 'mpv', 2008),
    m('ev6', 'إي في 6', 'EV6', 'crossover', 2022, undefined, true),
  ] },
  { code: 'genesis', name: bi('جينيسيس', 'Genesis'), origin: 'korea', models: [
    m('g70', 'جي 70', 'G70', 'sedan', 2019),
    m('g80', 'جي 80', 'G80', 'sedan', 2017),
    m('g90', 'جي 90', 'G90', 'sedan', 2017),
    m('gv70', 'جي في 70', 'GV70', 'crossover', 2022),
    m('gv80', 'جي في 80', 'GV80', 'suv', 2021),
  ] },
  // ---------------- United States ----------------
  { code: 'ford', name: bi('فورد', 'Ford'), origin: 'usa', models: [
    m('taurus', 'تورس', 'Taurus', 'sedan', 2008, 2019),
    m('mustang', 'موستانج', 'Mustang', 'sports', 2008),
    m('escape', 'إسكيب', 'Escape', 'crossover', 2008),
    m('edge', 'إيدج', 'Edge', 'crossover', 2008),
    m('territory', 'تيريتوري', 'Territory', 'crossover', 2021),
    m('explorer', 'إكسبلورر', 'Explorer', 'suv', 2008),
    m('expedition', 'إكسبيديشن', 'Expedition', 'suv', 2008),
    m('bronco', 'برونكو', 'Bronco', 'suv', 2021),
    m('ranger', 'رينجر', 'Ranger', 'pickup', 2012),
    m('f-150', 'إف-150', 'F-150', 'pickup', 2008),
  ] },
  { code: 'chevrolet', name: bi('شيفروليه', 'Chevrolet'), origin: 'usa', models: [
    m('malibu', 'ماليبو', 'Malibu', 'sedan', 2008),
    m('impala', 'إمبالا', 'Impala', 'sedan', 2008, 2020),
    m('camaro', 'كامارو', 'Camaro', 'sports', 2010, 2024),
    m('corvette', 'كورفيت', 'Corvette', 'sports', 2008),
    m('groove', 'جروف', 'Groove', 'crossover', 2022),
    m('captiva', 'كابتيفا', 'Captiva', 'crossover', 2008),
    m('blazer', 'بليزر', 'Blazer', 'crossover', 2019),
    m('traverse', 'ترافرس', 'Traverse', 'suv', 2009),
    m('tahoe', 'تاهو', 'Tahoe', 'suv', 2008),
    m('suburban', 'سوبربان', 'Suburban', 'suv', 2008),
    m('silverado', 'سيلفرادو', 'Silverado', 'pickup', 2008),
  ] },
  { code: 'gmc', name: bi('جي إم سي', 'GMC'), origin: 'usa', models: [
    m('terrain', 'تيرين', 'Terrain', 'crossover', 2010),
    m('acadia', 'أكاديا', 'Acadia', 'suv', 2008),
    m('yukon', 'يوكن', 'Yukon', 'suv', 2008),
    m('yukon-xl', 'يوكن إكس إل', 'Yukon XL', 'suv', 2008),
    m('sierra', 'سييرا', 'Sierra', 'pickup', 2008),
  ] },
  { code: 'cadillac', name: bi('كاديلاك', 'Cadillac'), origin: 'usa', models: [
    m('ct4', 'سي تي 4', 'CT4', 'sedan', 2020),
    m('ct5', 'سي تي 5', 'CT5', 'sedan', 2020),
    m('xt4', 'إكس تي 4', 'XT4', 'crossover', 2019),
    m('xt5', 'إكس تي 5', 'XT5', 'crossover', 2017),
    m('xt6', 'إكس تي 6', 'XT6', 'suv', 2020),
    m('escalade', 'إسكاليد', 'Escalade', 'suv', 2008),
  ] },
  { code: 'dodge', name: bi('دودج', 'Dodge'), origin: 'usa', models: [
    m('charger', 'تشارجر', 'Charger', 'sedan', 2008, 2023),
    m('challenger', 'تشالنجر', 'Challenger', 'coupe', 2009, 2023),
    m('durango', 'دورانجو', 'Durango', 'suv', 2011),
  ] },
  { code: 'jeep', name: bi('جيب', 'Jeep'), origin: 'usa', models: [
    m('renegade', 'رينيجيد', 'Renegade', 'crossover', 2016),
    m('compass', 'كومباس', 'Compass', 'crossover', 2008),
    m('cherokee', 'شيروكي', 'Cherokee', 'suv', 2008, 2023),
    m('grand-cherokee', 'جراند شيروكي', 'Grand Cherokee', 'suv', 2008),
    m('wrangler', 'رانجلر', 'Wrangler', 'suv', 2008),
    m('gladiator', 'جلادييتر', 'Gladiator', 'pickup', 2020),
  ] },
  { code: 'tesla', name: bi('تسلا', 'Tesla'), origin: 'usa', models: [
    m('model-3', 'موديل 3', 'Model 3', 'sedan', 2018, undefined, true),
    m('model-s', 'موديل إس', 'Model S', 'sedan', 2013, undefined, true),
    m('model-y', 'موديل واي', 'Model Y', 'crossover', 2021, undefined, true),
    m('model-x', 'موديل إكس', 'Model X', 'suv', 2016, undefined, true),
    m('cybertruck', 'سايبرتراك', 'Cybertruck', 'pickup', 2024, undefined, true),
  ] },
  // ---------------- Germany ----------------
  { code: 'mercedes-benz', name: bi('مرسيدس-بنز', 'Mercedes-Benz'), origin: 'germany', models: [
    m('a-class', 'الفئة A', 'A-Class', 'hatchback', 2013),
    m('c-class', 'الفئة C', 'C-Class', 'sedan', 2008),
    m('e-class', 'الفئة E', 'E-Class', 'sedan', 2008),
    m('s-class', 'الفئة S', 'S-Class', 'sedan', 2008),
    m('cla', 'سي إل إيه', 'CLA', 'sedan', 2014),
    m('gla', 'جي إل إيه', 'GLA', 'crossover', 2015),
    m('glc', 'جي إل سي', 'GLC', 'crossover', 2016),
    m('gle', 'جي إل إي', 'GLE', 'suv', 2008),
    m('gls', 'جي إل إس', 'GLS', 'suv', 2013),
    m('g-class', 'الفئة G', 'G-Class', 'suv', 2008),
    m('v-class', 'الفئة V', 'V-Class', 'van', 2015),
    m('eqs', 'إي كيو إس', 'EQS', 'sedan', 2022, undefined, true),
  ] },
  { code: 'bmw', name: bi('بي إم دبليو', 'BMW'), origin: 'germany', models: [
    m('3-series', 'الفئة الثالثة', '3 Series', 'sedan', 2008),
    m('5-series', 'الفئة الخامسة', '5 Series', 'sedan', 2008),
    m('7-series', 'الفئة السابعة', '7 Series', 'sedan', 2008),
    m('m4', 'إم 4', 'M4', 'coupe', 2015),
    m('x1', 'إكس 1', 'X1', 'crossover', 2010),
    m('x3', 'إكس 3', 'X3', 'crossover', 2008),
    m('x5', 'إكس 5', 'X5', 'suv', 2008),
    m('x6', 'إكس 6', 'X6', 'suv', 2009),
    m('x7', 'إكس 7', 'X7', 'suv', 2019),
    m('i4', 'آي 4', 'i4', 'sedan', 2022, undefined, true),
    m('ix', 'آي إكس', 'iX', 'suv', 2022, undefined, true),
  ] },
  { code: 'audi', name: bi('أودي', 'Audi'), origin: 'germany', models: [
    m('a3', 'إيه 3', 'A3', 'sedan', 2008),
    m('a4', 'إيه 4', 'A4', 'sedan', 2008),
    m('a6', 'إيه 6', 'A6', 'sedan', 2008),
    m('a8', 'إيه 8', 'A8', 'sedan', 2008),
    m('q3', 'كيو 3', 'Q3', 'crossover', 2012),
    m('q5', 'كيو 5', 'Q5', 'crossover', 2009),
    m('q7', 'كيو 7', 'Q7', 'suv', 2008),
    m('q8', 'كيو 8', 'Q8', 'suv', 2019),
    m('e-tron', 'إي-ترون', 'e-tron', 'suv', 2020, undefined, true),
  ] },
  { code: 'porsche', name: bi('بورشه', 'Porsche'), origin: 'germany', models: [
    m('911', '911', '911', 'sports', 2008),
    m('panamera', 'باناميرا', 'Panamera', 'sedan', 2010),
    m('macan', 'ماكان', 'Macan', 'crossover', 2015),
    m('cayenne', 'كايين', 'Cayenne', 'suv', 2008),
    m('taycan', 'تايكان', 'Taycan', 'sedan', 2020, undefined, true),
  ] },
  { code: 'volkswagen', name: bi('فولكس فاجن', 'Volkswagen'), origin: 'germany', models: [
    m('golf', 'جولف', 'Golf', 'hatchback', 2008),
    m('jetta', 'جيتا', 'Jetta', 'sedan', 2008),
    m('passat', 'باسات', 'Passat', 'sedan', 2008),
    m('tiguan', 'تيجوان', 'Tiguan', 'crossover', 2009),
    m('teramont', 'تيرامونت', 'Teramont', 'suv', 2018),
    m('touareg', 'طوارق', 'Touareg', 'suv', 2008),
    m('id4', 'آي دي.4', 'ID.4', 'crossover', 2022, undefined, true),
  ] },
  // ---------------- Sweden ----------------
  { code: 'volvo', name: bi('فولفو', 'Volvo'), origin: 'sweden', models: [
    m('s60', 'إس 60', 'S60', 'sedan', 2008),
    m('s90', 'إس 90', 'S90', 'sedan', 2017),
    m('xc40', 'إكس سي 40', 'XC40', 'crossover', 2019),
    m('xc60', 'إكس سي 60', 'XC60', 'crossover', 2009),
    m('xc90', 'إكس سي 90', 'XC90', 'suv', 2008),
  ] },
  // ---------------- United Kingdom ----------------
  { code: 'land-rover', name: bi('لاند روفر', 'Land Rover'), origin: 'uk', models: [
    m('defender', 'ديفندر', 'Defender', 'suv', 2020),
    m('discovery', 'ديسكفري', 'Discovery', 'suv', 2008),
    m('discovery-sport', 'ديسكفري سبورت', 'Discovery Sport', 'crossover', 2016),
  ] },
  { code: 'range-rover', name: bi('رنج روفر', 'Range Rover'), origin: 'uk', models: [
    m('vogue', 'فوج', 'Vogue', 'suv', 2008),
    m('sport', 'سبورت', 'Sport', 'suv', 2008),
    m('velar', 'فيلار', 'Velar', 'crossover', 2018),
    m('evoque', 'إيفوك', 'Evoque', 'crossover', 2012),
  ] },
  { code: 'bentley', name: bi('بنتلي', 'Bentley'), origin: 'uk', models: [
    m('continental-gt', 'كونتيننتال جي تي', 'Continental GT', 'coupe', 2008),
    m('flying-spur', 'فلاينج سبير', 'Flying Spur', 'sedan', 2008),
    m('bentayga', 'بنتايجا', 'Bentayga', 'suv', 2017),
  ] },
  { code: 'rolls-royce', name: bi('رولز-رويس', 'Rolls-Royce'), origin: 'uk', models: [
    m('phantom', 'فانتوم', 'Phantom', 'sedan', 2008),
    m('ghost', 'جوست', 'Ghost', 'sedan', 2010),
    m('cullinan', 'كولينان', 'Cullinan', 'suv', 2019),
    m('spectre', 'سبيكتر', 'Spectre', 'coupe', 2024, undefined, true),
  ] },
  { code: 'mg', name: bi('إم جي', 'MG'), origin: 'uk', models: [
    m('mg5', '5', '5', 'sedan', 2021),
    m('mg6', '6', '6', 'sedan', 2018),
    m('zs', 'زد إس', 'ZS', 'crossover', 2019),
    m('hs', 'إتش إس', 'HS', 'crossover', 2020),
    m('rx8', 'آر إكس 8', 'RX8', 'suv', 2021),
    m('gt', 'جي تي', 'GT', 'sedan', 2023),
  ] },
  // ---------------- Italy ----------------
  { code: 'ferrari', name: bi('فيراري', 'Ferrari'), origin: 'italy', models: [
    m('roma', 'روما', 'Roma', 'sports', 2021),
    m('296-gtb', '296 جي تي بي', '296 GTB', 'sports', 2022),
    m('sf90', 'إس إف 90', 'SF90 Stradale', 'sports', 2021),
    m('purosangue', 'بوروسانجي', 'Purosangue', 'suv', 2024),
  ] },
  { code: 'lamborghini', name: bi('لامبورغيني', 'Lamborghini'), origin: 'italy', models: [
    m('huracan', 'هوراكان', 'Huracán', 'sports', 2015, 2024),
    m('revuelto', 'ريفويلتو', 'Revuelto', 'sports', 2024),
    m('urus', 'أوروس', 'Urus', 'suv', 2019),
  ] },
  { code: 'maserati', name: bi('مازيراتي', 'Maserati'), origin: 'italy', models: [
    m('ghibli', 'غيبلي', 'Ghibli', 'sedan', 2014),
    m('quattroporte', 'كواتروبورتي', 'Quattroporte', 'sedan', 2008),
    m('grecale', 'جريكالي', 'Grecale', 'crossover', 2023),
    m('levante', 'ليفانتي', 'Levante', 'suv', 2017),
    m('mc20', 'إم سي 20', 'MC20', 'sports', 2021),
  ] },
  // ---------------- China ----------------
  { code: 'byd', name: bi('بي واي دي', 'BYD'), origin: 'china', models: [
    m('dolphin', 'دولفين', 'Dolphin', 'hatchback', 2023, undefined, true),
    m('atto3', 'أتو 3', 'Atto 3', 'crossover', 2023, undefined, true),
    m('seal', 'سيل', 'Seal', 'sedan', 2024, undefined, true),
    m('han', 'هان', 'Han', 'sedan', 2023, undefined, true),
    m('song-plus', 'سونغ بلس', 'Song Plus', 'crossover', 2023),
    m('tang', 'تانغ', 'Tang', 'suv', 2023, undefined, true),
  ] },
  { code: 'geely', name: bi('جيلي', 'Geely'), origin: 'china', models: [
    m('emgrand', 'إمجراند', 'Emgrand', 'sedan', 2015),
    m('coolray', 'كولراي', 'Coolray', 'crossover', 2020),
    m('azkarra', 'أزكارا', 'Azkarra', 'crossover', 2021),
    m('tugella', 'توجيلا', 'Tugella', 'crossover', 2021),
    m('okavango', 'أوكافانجو', 'Okavango', 'suv', 2021),
  ] },
  { code: 'changan', name: bi('شانجان', 'Changan'), origin: 'china', models: [
    m('alsvin', 'ألسفين', 'Alsvin', 'sedan', 2020),
    m('eado', 'إيدو', 'Eado', 'sedan', 2015),
    m('cs35-plus', 'سي إس 35 بلس', 'CS35 Plus', 'crossover', 2020),
    m('cs75-plus', 'سي إس 75 بلس', 'CS75 Plus', 'crossover', 2020),
    m('cs85', 'سي إس 85', 'CS85', 'crossover', 2020),
    m('uni-t', 'يوني-تي', 'UNI-T', 'crossover', 2021),
    m('uni-k', 'يوني-كي', 'UNI-K', 'suv', 2022),
  ] },
  { code: 'chery', name: bi('شيري', 'Chery'), origin: 'china', models: [
    m('arrizo5', 'أريزو 5', 'Arrizo 5', 'sedan', 2019),
    m('arrizo6', 'أريزو 6', 'Arrizo 6', 'sedan', 2021),
    m('tiggo4', 'تيجو 4', 'Tiggo 4', 'crossover', 2021),
    m('tiggo7-pro', 'تيجو 7 برو', 'Tiggo 7 Pro', 'crossover', 2021),
    m('tiggo8-pro', 'تيجو 8 برو', 'Tiggo 8 Pro', 'suv', 2021),
  ] },
  { code: 'haval', name: bi('هافال', 'Haval'), origin: 'china', models: [
    m('jolion', 'جوليون', 'Jolion', 'crossover', 2021),
    m('h6', 'إتش 6', 'H6', 'crossover', 2019),
    m('h9', 'إتش 9', 'H9', 'suv', 2019),
  ] },
  { code: 'jetour', name: bi('جيتور', 'Jetour'), origin: 'china', models: [
    m('x70', 'إكس 70', 'X70', 'suv', 2021),
    m('x90', 'إكس 90', 'X90', 'suv', 2021),
    m('t2', 'تي 2', 'T2', 'suv', 2024),
  ] },
  { code: 'gac', name: bi('جي إيه سي', 'GAC'), origin: 'china', models: [
    m('empow', 'إمباو', 'Empow', 'sedan', 2022),
    m('gs3', 'جي إس 3', 'GS3', 'crossover', 2022),
    m('gs8', 'جي إس 8', 'GS8', 'suv', 2022),
  ] },
];

/** Vehicle colours as the registry records them. */
export const COLORS: Bilingual[] = [
  bi('أبيض', 'White'), bi('أسود', 'Black'), bi('فضي', 'Silver'), bi('رمادي', 'Grey'),
  bi('أزرق', 'Blue'), bi('أزرق داكن', 'Dark blue'), bi('أحمر', 'Red'), bi('بني', 'Brown'),
  bi('بيج', 'Beige'), bi('ذهبي', 'Gold'), bi('أخضر', 'Green'), bi('برتقالي', 'Orange'),
];

/**
 * Plate letters, as a registry that writes plates in Arabic with a Latin equivalent on the plate itself.
 * A plate is three letters and up to four digits, e.g. "ر س ن 4821".
 */
export const PLATE_LETTERS: Bilingual[] = [
  bi('أ', 'A'), bi('ب', 'B'), bi('ح', 'J'), bi('د', 'D'), bi('ر', 'R'), bi('س', 'S'), bi('ص', 'X'),
  bi('ط', 'T'), bi('ع', 'E'), bi('ق', 'G'), bi('ك', 'K'), bi('ل', 'L'), bi('م', 'Z'), bi('ن', 'N'),
  bi('ه', 'H'), bi('و', 'U'), bi('ي', 'V'),
];

/** The earliest model year the register holds, and the newest one it accepts. */
export const OLDEST_MODEL_YEAR = 1990;
export const newestModelYear = (now = new Date()) => now.getUTCFullYear() + 1;

export const makeByCode = (code: string): VehicleMake | undefined => MAKES.find((x) => x.code === code);
export const modelByCode = (makeCode: string, modelCode: string): VehicleModel | undefined =>
  makeByCode(makeCode)?.models.find((x) => x.code === modelCode);
/** The longest model list — the upper bound of model_index in the API. */
export const MAX_MODELS = Math.max(...MAKES.map((x) => x.models.length));

/** The model years a model may be registered with: its production years, never beyond next year. */
export function yearsFor(mo: VehicleModel, now = new Date()): { from: number; to: number } {
  return { from: mo.from, to: Math.min(mo.to ?? newestModelYear(now), newestModelYear(now)) };
}

/** Make and model names (and body type) of a stored vehicle record — the register's single wording. */
export function vehicleNames(makeCode: string, modelCode: string): { make: Bilingual; model: Bilingual; body_type: Bilingual } {
  const mk = makeByCode(makeCode);
  const mo = modelByCode(makeCode, modelCode);
  return {
    make: mk?.name ?? bi(makeCode, makeCode),
    model: mo?.name ?? bi(modelCode, modelCode),
    body_type: mo ? BODY_TYPES[mo.body] : bi('', ''),
  };
}

/** "Toyota Camry" / "تويوتا كامري" — one line for a message or a heading. */
export const vehicleLabel = (makeCode: string, modelCode: string): Bilingual => {
  const n = vehicleNames(makeCode, modelCode);
  return bi(`${n.make.ar} ${n.model.ar}`, `${n.make.en} ${n.model.en}`);
};
