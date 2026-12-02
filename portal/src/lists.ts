// Joining a list of words for the reader — the ONE place the portal does it.
//
// A list must read as the current language writes lists, so nothing may be joined with a hard-coded
// separator: in English "Audi, BMW, and Mercedes-Benz" and "City, District, Street"; in Arabic the
// forms CLDR gives for Arabic. Intl.ListFormat holds those rules, so this helper is a thin wrapper
// around it (one formatter per language and style, kept because building one is not free).
//
//   'and'   — things that belong together and end with "and" (brands, claims, permissions)
//   'plain' — an enumeration with no "and" (an address: city, district, street)
import type { Lang } from './i18n.tsx';

const cache = new Map<string, Intl.ListFormat>();

function formatter(lang: Lang, mode: 'and' | 'plain'): Intl.ListFormat {
  const key = `${lang}:${mode}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.ListFormat(lang === 'ar' ? 'ar' : 'en', { style: 'long', type: mode === 'and' ? 'conjunction' : 'unit' });
    cache.set(key, f);
  }
  return f;
}

/** Joins the items in the current language. Empty values are dropped; an empty list gives "". */
export function joinList(lang: Lang, items: readonly (string | null | undefined)[], mode: 'and' | 'plain' = 'and'): string {
  const list = items.map((x) => (x ?? '').trim()).filter(Boolean);
  if (list.length === 0) return '';
  if (list.length === 1) return list[0]!;
  return formatter(lang, mode).format(list);
}
