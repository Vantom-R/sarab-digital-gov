// The President's own routes in Mithaq. There are exactly two kinds of them, both about HIS affairs:
//   * writing a presidential decree, which the Presidency signs with its own key and publishes;
//   * seeing the decrees he has issued (the published list is open to everyone: /api/royal/decrees).
//
// Nothing here gives the President access to another person's data: no record is read, no staff scope is
// granted, and the only Jisr call made below goes to the Presidency. His own money, cars and records
// work exactly like any other citizen's — the same routes, the same rules, the same audit entries.
import type { FastifyInstance } from 'fastify';
import type { Db } from '#shared/db.ts';
import { httpError, S } from '#shared/http.ts';
import { jisrCall } from '#shared/jisr.ts';
import { requestLang } from '#shared/lang.ts';
import { requireSession, type Session } from '#shared/session.ts';
import { DECREE_KINDS, isRoyal } from '#shared/royal.ts';
import { isStrongRecentSignIn } from './apps.ts';

/** A decree is signed in the President's name: he must have confirmed strongly in the last 15 minutes. */
const RECENT_AUTH_SECONDS = 15 * 60;

function president(s: Session): void {
  if (!isRoyal(s.sub)) throw httpError(403, 'president_only', 'Only the President can issue a presidential decree');
  // No password-only path to a presidential act: a passkey, or a password AND a one-time code, recently.
  if (!s.amr.includes('hwk') && !s.amr.includes('otp')) throw httpError(401, 'strong_signin_required', 'Sign in with a passkey, or a password and a one-time code');
  if (!isStrongRecentSignIn(s, RECENT_AUTH_SECONDS)) throw httpError(401, 'reauth_required', 'For your security, sign in again before issuing a decree');
}

export function registerRoyal(app: FastifyInstance, _db: Db): void {
  const tags = ['royal'];
  const security = [{ session: [] }];
  const SHORT = { type: 'string', minLength: 1, maxLength: 120 } as const;
  const TEXT = { type: 'string', minLength: 1, maxLength: 4000 } as const;
  const bi = (x: typeof SHORT | typeof TEXT) => ({ type: 'object', required: ['ar', 'en'], additionalProperties: false, properties: { ar: x, en: x } }) as const;

  app.post('/api/identity/me/decrees', {
    schema: {
      tags, security,
      summary: 'The President writes a presidential decree; the Presidency signs it with its key and publishes it (needs a strong sign-in within 15 minutes)',
      body: {
        type: 'object', additionalProperties: false, required: ['title', 'body'],
        properties: {
          kind: { type: 'string', enum: [...DECREE_KINDS], default: 'general' },
          title: bi(SHORT), body: bi(TEXT), subject_name: bi(SHORT),
        },
      },
      response: { 201: { type: 'object', properties: { decree: { type: 'object', additionalProperties: true } } }, 401: S.error, 403: S.error, 422: S.error },
    },
  }, async (req, reply) => {
    const s = await requireSession(req, ['citizen']);
    president(s);
    const out = await jisrCall<{ decree: unknown }>({
      target: 'royal-court', method: 'POST', path: '/x/decrees', purpose: 'royal-decree',
      subject: s.sub, onBehalfOf: 'self', lang: requestLang(req), body: req.body,
    });
    reply.status(201);
    return out;
  });
}
