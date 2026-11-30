// Nothing ops says was triggered by a person: monitoring alerts, maintenance notices, audit anchors, the
// daily report and backup captions. They are all written in NOTIFY_DEFAULT_LANG (ar on this server), and
// ops tells the notifier which language it used so the heading matches. See packages/shared/src/lang.ts.
import { defaultLang, type Lang } from '#shared/lang.ts';

export const OPS_LANG: Lang = defaultLang();

/** The one language of every ops message. */
export const tr = (v: { ar: string; en: string }): string => v[OPS_LANG];

/** Joins the lines of a message, dropping empty ones. */
export const lines = (...parts: (string | false | null | undefined)[]): string => parts.filter((p): p is string => !!p).join('\n');
