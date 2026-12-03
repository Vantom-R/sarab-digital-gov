// Presidential decrees — a public page.
//
// Everything on it comes from the Presidency (/api/royal/… — the internal code name of that service):
// the decrees, its public key, and the check of a signature. Anyone can read a decree, open its
// signature, change a letter of the text and watch the verification fail — which is the point of
// publishing the signature at all.
//
// The President sees one extra section at the top: the form that issues a decree. It is the only part
// of this page that needs a session, and only his own.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../api.ts';
import { hasKey, useI18n, type Bi, type Key } from '../i18n.tsx';
import { ErrorSummary, fieldItems, type ErrorItem, Loading, PageTitle, useAnnounce } from '../a11y.tsx';
import { useErrorText, useSession } from '../session.tsx';

/** The President's national ID (packages/shared/src/royal.ts). The server decides; this only shows the form. */
const ROYAL_ID = '1111111111';

interface Decree {
  number: string; kind: 'general' | 'naturalisation'; title: Bi; body: Bi; subject_name: Bi | null;
  document: string; document_sha256: string; signature: string; signed_by: string; signed_kid: string; published_at: string;
}
interface KeyInfo { member: string; kid: string; public_jwk: Record<string, unknown> }
interface Verdict { valid: boolean; reason: string | null; number: string | null; matches_published: boolean; document_matches: boolean | null }

export function Decrees() {
  const { t } = useI18n();
  const { session } = useSession();
  const announce = useAnnounce();
  const errorText = useErrorText();
  const [decrees, setDecrees] = useState<Decree[] | null>(null);
  const [key, setKey] = useState<KeyInfo | null>(null);
  const [errors, setErrors] = useState<ErrorItem[]>([]);
  const isPresident = session?.role === 'citizen' && session.sub === ROYAL_ID;

  const load = useCallback(() => api<{ decrees: Decree[]; key: KeyInfo }>('/api/royal/decrees')
    .then((r) => { setDecrees(r.decrees); setKey(r.key); })
    .catch((e) => setErrors([errorText(e)])), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  return (
    <>
      <PageTitle text={t('rd_title')} />
      <ErrorSummary title={t('errorTitle')} messages={errors} />
      <p className="lead">{t('rd_intro')}</p>

      {isPresident && <NewDecree onIssued={load} />}

      <section aria-labelledby="rd-list-h">
        <h2 id="rd-list-h">{t('rd_title')}</h2>
        {!decrees ? (errors.length ? null : <Loading />) : decrees.length === 0 ? <p>{t('rd_none')}</p> : (
          <ul className="card-list">
            {decrees.map((d) => <li key={d.number} className="card"><DecreeCard d={d} /></li>)}
          </ul>
        )}
      </section>

      {key && (
        <section aria-labelledby="rd-key-h" className="panel">
          <h2 id="rd-key-h">{t('rd_keyHeading')}</h2>
          <p>{t('rd_keyHelp')}</p>
          <dl className="facts">
            <div><dt>{t('rd_signedBy')}</dt><dd>{t('rd_court')}</dd></div>
            <div><dt>{t('rd_kid')}</dt><dd dir="ltr" className="mono">{key.kid}</dd></div>
          </dl>
          <pre className="contract" dir="ltr" tabIndex={0} aria-label={t('rd_keyHeading')}>{JSON.stringify(key.public_jwk, null, 2)}</pre>
        </section>
      )}

      {/* The decrees come from the Presidency; its API documentation is public like the rest. */}
      <p><a href="/api/royal/docs" lang="en">Presidency API</a>{' · '}<Link to="/">{t('navHome')}</Link></p>
    </>
  );
}

// ---------------- One decree, with its signature and a verification anyone can run ----------------

function DecreeCard({ d }: { d: Decree }) {
  const { t, b, fmtDate } = useI18n();
  const announce = useAnnounce();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [doc, setDoc] = useState(d.document);
  const [sig, setSig] = useState(d.signature);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [busy, setBusy] = useState(false);
  const resultRef = useRef<HTMLParagraphElement>(null);

  const verdictText = (v: Verdict): string => {
    if (!v.valid) return t('rd_invalid', { reason: v.reason ?? '' });
    if (v.document_matches === false) return t('rd_textAltered');
    if (!v.matches_published) return t('rd_validNotPublished');
    return t('rd_valid');
  };

  const verify = async () => {
    setBusy(true);
    try {
      const v = await api<Verdict>('/api/royal/verify', { body: { signature: sig, document: doc } });
      setVerdict(v);
      announce(verdictText(v), v.valid && v.document_matches !== false ? 'polite' : 'assertive');
      window.setTimeout(() => resultRef.current?.focus(), 50);
    } catch (e) {
      setVerdict({ valid: false, reason: e instanceof ApiError ? e.message : String(e), number: null, matches_published: false, document_matches: null });
      announce(errorText(e), 'assertive');
    } finally { setBusy(false); }
  };

  return (
    <>
      <h3>{b(d.title)}</h3>
      <dl className="facts">
        <div><dt>{t('rd_number')}</dt><dd dir="ltr">{d.number}</dd></div>
        <div><dt>{t('rd_kind')}</dt><dd>{hasKey(`rd_kind_${d.kind}`) ? t(`rd_kind_${d.kind}` as Key) : d.kind}</dd></div>
        <div><dt>{t('rd_publishedAt')}</dt><dd>{fmtDate(d.published_at, true)}</dd></div>
        {d.subject_name && <div><dt>{t('rd_concerning')}</dt><dd>{b(d.subject_name)}</dd></div>}
        <div><dt>{t('rd_signedBy')}</dt><dd>{t('rd_court')}</dd></div>
      </dl>
      <h4>{t('rd_text')}</h4>
      <pre className="contract" tabIndex={0} aria-label={`${t('rd_text')} ${d.number}`}>{d.body.ar === d.body.en ? d.body.ar : `${d.body.ar}\n—\n${d.body.en}`}</pre>

      <button
        type="button" className="btn btn-secondary" aria-expanded={open}
        aria-label={open ? t('rd_hideSigFor', { n: d.number }) : t('rd_showSigFor', { n: d.number })}
        onClick={() => setOpen((x) => !x)}
      >
        {open ? t('rd_hideSigFor', { n: d.number }) : t('rd_showSigFor', { n: d.number })}
      </button>

      {open && (
        <div className="panel">
          <h4>{t('rd_verifyHeading')}</h4>
          <p className="hint">{t('rd_verifyHelp')}</p>
          <div className="field">
            <label htmlFor={`doc-${d.number}`}>{t('rd_text')}</label>
            <textarea id={`doc-${d.number}`} rows={8} value={doc} onChange={(e) => setDoc(e.target.value)} spellCheck={false} />
          </div>
          <div className="field">
            <label htmlFor={`sig-${d.number}`}>{t('rd_signature')}</label>
            <textarea id={`sig-${d.number}`} rows={4} dir="ltr" value={sig} onChange={(e) => setSig(e.target.value)} spellCheck={false} />
          </div>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={verify} aria-label={t('rd_verifyFor', { n: d.number })}>
            {busy ? t('rd_verifying') : t('rd_verifyBtn')}
          </button>
          {verdict && (
            <p
              ref={resultRef} tabIndex={-1}
              className={verdict.valid && verdict.document_matches !== false && verdict.matches_published ? 'check-ok' : 'field-error'}
            >
              {verdictText(verdict)}
            </p>
          )}
        </div>
      )}
    </>
  );
}

// ---------------- The President's own form ----------------

const EMPTY = { kind: 'general', title_ar: '', title_en: '', body_ar: '', body_en: '', subject_ar: '', subject_en: '' };
type FormState = typeof EMPTY;
type FieldKey = keyof FormState;

function NewDecree({ onIssued }: { onIssued: () => void }) {
  const { t } = useI18n();
  const announce = useAnnounce();
  const errorText = useErrorText();
  const [f, setF] = useState<FormState>(EMPTY);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [errors, setErrors] = useState<ErrorItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const set = (k: FieldKey) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const label = (k: FieldKey) => t(`rd_f_${k}` as Key);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const fe: Partial<Record<FieldKey, string>> = {};
    for (const k of ['title_ar', 'title_en', 'body_ar', 'body_en'] as FieldKey[]) if (!f[k].trim()) fe[k] = t('errRequired');
    if (f.kind === 'naturalisation') {
      for (const k of ['subject_ar', 'subject_en'] as FieldKey[]) if (!f[k].trim()) fe[k] = t('errRequired');
    }
    setFieldErrors(fe);
    if (Object.keys(fe).length) { setErrors(fieldItems(fe, (k) => label(k as FieldKey), (k) => `rd-${k}`)); return; }
    setErrors([]); setBusy(true);
    try {
      const r = await api<{ decree: Decree }>('/api/identity/me/decrees', {
        body: {
          kind: f.kind,
          title: { ar: f.title_ar.trim(), en: f.title_en.trim() },
          body: { ar: f.body_ar.trim(), en: f.body_en.trim() },
          ...(f.kind === 'naturalisation' ? { subject_name: { ar: f.subject_ar.trim(), en: f.subject_en.trim() } } : {}),
        },
      });
      setF(EMPTY);
      setDone(r.decree.number);
      announce(t('rd_publishedOk', { n: r.decree.number }));
      onIssued();
    } catch (err) { setErrors([errorText(err)]); } finally { setBusy(false); }
  };

  const area = (k: FieldKey, rows: number, lang: 'ar' | 'en') => (
    <div className="field">
      <label htmlFor={`rd-${k}`}>{label(k)} <span className="required">{t('reg_required')}</span></label>
      {fieldErrors[k] && <p id={`rd-${k}-err`} className="field-error">{fieldErrors[k]}</p>}
      <textarea
        id={`rd-${k}`} rows={rows} lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} value={f[k]}
        onChange={(e) => set(k)(e.target.value)} aria-required aria-invalid={!!fieldErrors[k]}
        aria-describedby={fieldErrors[k] ? `rd-${k}-err` : undefined} maxLength={rows > 2 ? 4000 : 120}
      />
    </div>
  );

  return (
    <section aria-labelledby="rd-new-h" className="panel">
      <h2 id="rd-new-h">{t('rd_newHeading')}</h2>
      <p className="hint">{t('rd_newHelp')}</p>
      <ErrorSummary title={t('errorTitle')} messages={errors} />
      {done && <p className="check-ok" role="status">{t('rd_publishedOk', { n: done })}</p>}
      <form onSubmit={submit} noValidate>
        <fieldset className="field">
          <legend>{t('rd_f_kind')}</legend>
          {(['general', 'naturalisation'] as const).map((v) => (
            <div key={v} className="choice">
              <input type="radio" id={`rd-kind-${v}`} name="rd-kind" value={v} checked={f.kind === v} onChange={() => set('kind')(v)} />
              <label htmlFor={`rd-kind-${v}`}>{t(`rd_kind_${v}` as Key)}</label>
            </div>
          ))}
        </fieldset>
        {area('title_ar', 2, 'ar')}
        {area('title_en', 2, 'en')}
        {area('body_ar', 6, 'ar')}
        {area('body_en', 6, 'en')}
        {f.kind === 'naturalisation' && (
          <fieldset className="field">
            <legend>{t('rd_concerning')}</legend>
            <p className="hint">{t('rd_subjectHint')}</p>
            {area('subject_ar', 2, 'ar')}
            {area('subject_en', 2, 'en')}
          </fieldset>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t('working') : t('rd_publish')}</button>
      </form>
    </section>
  );
}
