// The language a Telegram message is written in.
//
// Every message caused by a person's action (one-time codes, the news feed, life events, service-centre
// actions) is written in the language that person's browser was using: the portal sends it with each
// request in the header x-sarab-lang, services carry it on through Jisr (a signed claim) and on the event
// bus (a signed field), and the notifier renders the matching template. Only "ar" and "en" are accepted;
// anything else is refused where it is validated, or falls back to the default below.
//
// Messages no person triggered (monitoring alerts, maintenance notices, audit anchors, the daily report,
// backups) have no such language: they use NOTIFY_DEFAULT_LANG from .env (ar on this server).

export type Lang = 'ar' | 'en';
export const LANGS: readonly Lang[] = ['ar', 'en'];

/** The HTTP header the portal sends the current portal language in. */
export const LANG_HEADER = 'x-sarab-lang';

export const isLang = (x: unknown): x is Lang => x === 'ar' || x === 'en';

/** The language for messages nobody triggered (NOTIFY_DEFAULT_LANG, default ar). */
export function defaultLang(): Lang {
  return isLang(process.env.NOTIFY_DEFAULT_LANG) ? process.env.NOTIFY_DEFAULT_LANG : 'ar';
}

/** A validated language, or the default when it is missing or not one of ar / en. */
export const asLang = (x: unknown): Lang => (isLang(x) ? x : defaultLang());

/** The portal language of an incoming HTTP request (header x-sarab-lang), or the default. */
export function requestLang(req: { headers: Record<string, unknown> }): Lang {
  return asLang(req.headers[LANG_HEADER]);
}

/** Picks one language out of a bilingual value. */
export const pick = <T>(v: { ar: T; en: T }, lang: Lang): T => v[lang];
