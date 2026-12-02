// Car dealerships: fictional private companies selling real brands.
//
// Three pages: the list of companies, one company's showroom, and the page the citizen comes back to
// after answering the consent request. Nothing here is privileged: the company asks for data through
// Idhn, asks the bank for the money through Jisr, and the Property & Vehicles Authority registers the
// car only against the bank's signed receipt. The browser sees exactly what the company sees.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../api.ts';
import { hasKey, useI18n, type Bi, type Key } from '../i18n.tsx';
import { ErrorSummary, type ErrorItem, Loading, PageTitle, TableRegion, useAnnounce } from '../a11y.tsx';
import { useErrorText } from '../session.tsx';

/** The companies that exist (packages/shared/src/dealers.ts; the gateway routes the same list). */
export const DEALER_SLUGS = ['sahara', 'rayyan', 'nakheel', 'faris', 'mayadeen', 'qasr', 'harir'] as const;

interface DealerInfo { id: string; slug: string; name: Bi; city: Bi; about: Bi; makes: string[]; needs: string[] }
interface Car { sku: string; make_code: string; model_code: string; make: Bi; model: Bi; body_type: Bi; year: number; trim: string; trim_name: Bi; color: Bi; price: number; quantity: number }
interface Showroom { dealer: DealerInfo; cars: Car[] }
interface Purchase {
  id: string; status: string; reason: string | null; price: number;
  car: Car; buyer_name: Bi | null; buyer_address: Bi | null; buyer_id: string | null;
  payment_id: string | null; plate: string | null; registration_expiry: string | null;
}

const money = (t: (k: Key, v?: Record<string, string | number>) => string, n: number) => t('bk_amount', { n: n.toLocaleString('en-US') });

// ---------------- The list of companies ----------------

export function Dealers() {
  const { t, b, list } = useI18n();
  const errorText = useErrorText();
  const [rooms, setRooms] = useState<Showroom[] | null>(null);
  const [errors, setErrors] = useState<ErrorItem[]>([]);

  useEffect(() => {
    Promise.all(DEALER_SLUGS.map((s) => api<Showroom>(`/api/dealer-${s}/showroom`).catch(() => null)))
      .then((all) => setRooms(all.filter((x): x is Showroom => !!x)))
      .catch((e) => setErrors([errorText(e)]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageTitle text={t('dl_title')} />
      <ErrorSummary title={t('errorTitle')} messages={errors} />
      <p className="lead">{t('dl_intro')}</p>

      <section aria-labelledby="dl-steps-h" className="panel">
        <h2 id="dl-steps-h">{t('dl_steps')}</h2>
        <ol className="steps">
          <li>{t('dl_step1')}</li>
          <li>{t('dl_step2')}</li>
          <li>{t('dl_step3')}</li>
          <li>{t('dl_step4')}</li>
        </ol>
      </section>

      <section aria-labelledby="dl-list-h">
        <h2 id="dl-list-h">{t('dl_title')}</h2>
      {!rooms ? (errors.length ? null : <Loading />) : (
        <ul className="card-list">
          {rooms.map((r) => {
            const from = Math.min(...r.cars.map((c) => c.price));
            const makes = [...new Map(r.cars.map((c) => [c.make_code, c.make])).values()];
            return (
              <li key={r.dealer.slug} className="card">
                <h3><Link to={`/dealers/${r.dealer.slug}`}>{b(r.dealer.name)}</Link></h3>
                <p>{b(r.dealer.about)}</p>
                <dl className="facts">
                  <div><dt>{t('dl_city')}</dt><dd>{b(r.dealer.city)}</dd></div>
                  <div><dt>{t('dl_makes')}</dt><dd>{list(makes.map((m) => b(m)))}</dd></div>
                  <div><dt>{t('dl_colStock')}</dt><dd>{t('dl_carsCount', { n: r.cars.length })} — {t('dl_fromPrice', { amount: money(t, from) })}</dd></div>
                </dl>
                <p><Link className="btn btn-secondary" to={`/dealers/${r.dealer.slug}`}>{t('dl_openShowroom')}</Link></p>
              </li>
            );
          })}
        </ul>
      )}
      </section>
      <p><Link to="/citizen/banking">{t('navBanking')}</Link></p>
    </>
  );
}

// ---------------- One company's showroom ----------------

export function Dealer() {
  const { slug = '' } = useParams();
  const { t, b } = useI18n();
  const announce = useAnnounce();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const [room, setRoom] = useState<Showroom | null>(null);
  const [make, setMake] = useState('');
  const [errors, setErrors] = useState<ErrorItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ message: string; claims?: { name: string; label: Bi }[]; regulator?: Bi } | null>(null);
  const refusalRef = useRef<HTMLHeadingElement>(null);
  const known = (DEALER_SLUGS as readonly string[]).includes(slug);

  useEffect(() => {
    if (!known) return;
    api<Showroom>(`/api/dealer-${slug}/showroom`).then(setRoom).catch((e) => setErrors([errorText(e)]));
  }, [slug, known]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (refusal) refusalRef.current?.focus(); }, [refusal]);

  if (!known) {
    return (
      <>
        <PageTitle text={t('notFoundTitle')} />
        <p>{t('notFoundHelp')}</p>
        <p><Link to="/dealers">{t('dl_title')}</Link></p>
      </>
    );
  }

  const start = async (sku: string, scenario: 'standard' | 'overreach' | 'beyond_own_list') => {
    setBusy(true);
    setErrors([]);
    setRefusal(null);
    try {
      const r = await api<{ status: string; redirect?: string; message?: string; details?: any }>(`/api/dealer-${slug}/purchases`, { body: { sku, scenario } });
      if (r.status === 'redirect' && r.redirect) { navigate(r.redirect); return; }
      setRefusal({ message: r.message ?? '', claims: r.details?.rejected_claims, regulator: r.details?.regulator });
      announce(t('dl_refusedTitle'), 'assertive');
    } catch (e) {
      setErrors([errorText(e)]);
    } finally {
      setBusy(false);
    }
  };

  const cars = (room?.cars ?? []).filter((c) => !make || c.make_code === make);
  const makes = [...new Map((room?.cars ?? []).map((c) => [c.make_code, c.make])).entries()].map(([code, name]) => ({ code, name }));
  const carLabel = (c: Car) => `${b(c.make)} ${b(c.model)} ${c.year}`;
  const claimLabel = (name: string) => (hasKey(`dl_claim_${name}`) ? t(`dl_claim_${name}` as Key) : name);

  return (
    <>
      <PageTitle text={room ? t('dl_showroomTitle', { dealer: b(room.dealer.name) }) : t('dl_title')} />
      <ErrorSummary title={t('errorTitle')} messages={errors} />
      {!room ? (errors.length ? null : <Loading />) : (
        <>
          <p className="lead">{b(room.dealer.about)}</p>
          <dl className="facts">
            <div><dt>{t('dl_city')}</dt><dd>{b(room.dealer.city)}</dd></div>
          </dl>

          <section aria-labelledby="dl-needs-h" className="panel">
            <h2 id="dl-needs-h">{t('dl_needs')}</h2>
            <p>{t('dl_needsHelp')}</p>
            <ul className="claim-list">{room.dealer.needs.map((n) => <li key={n}>{claimLabel(n)}</li>)}</ul>
            <h3>{t('dl_notReceived')}</h3>
            <ul className="claim-list claim-list-negative">
              <li>{t('dl_neverBirthDate')}</li>
              <li>{t('dl_neverBalance')}</li>
            </ul>
            <div className="actions">
              <button type="button" className="btn btn-secondary" disabled={busy || !cars.length} onClick={() => cars[0] && start(cars[0].sku, 'overreach')}>{t('dl_tryOverreach')}</button>
              <button type="button" className="btn btn-secondary" disabled={busy || !cars.length} onClick={() => cars[0] && start(cars[0].sku, 'beyond_own_list')}>{t('dl_tryBeyond')}</button>
            </div>
            {refusal && (
              <div className="result-bad">
                <h3 ref={refusalRef} tabIndex={-1}>{t('dl_refusedTitle')}</h3>
                <p>{t('dl_refusedText')}</p>
                <ul>{(refusal.claims ?? []).map((c) => <li key={c.name}>{b(c.label)}</li>)}</ul>
                <p className="muted" lang="en" dir="ltr">{refusal.message}</p>
              </div>
            )}
          </section>

          <section aria-labelledby="dl-cars-h" className="panel">
            <h2 id="dl-cars-h">{t('dl_openShowroom')}</h2>
            <div className="field">
              <label htmlFor="dl-make">{t('dl_filterMake')}</label>
              <select id="dl-make" value={make} onChange={(e) => setMake(e.target.value)}>
                <option value="">{t('dl_allMakes')}</option>
                {makes.map((m) => <option key={m.code} value={m.code}>{b(m.name)}</option>)}
              </select>
            </div>
            <TableRegion caption={t('dl_openShowroom')} visuallyHiddenCaption>
              <thead><tr>
                <th scope="col">{t('dl_colCar')}</th><th scope="col">{t('dl_colTrim')}</th><th scope="col">{t('dl_colColor')}</th>
                <th scope="col">{t('dl_colPrice')}</th><th scope="col">{t('dl_colStock')}</th><th scope="col">{t('colAction2')}</th>
              </tr></thead>
              <tbody>
                {cars.map((c) => (
                  <tr key={c.sku}>
                    <th scope="row">{carLabel(c)}<br /><span className="muted">{b(c.body_type)}</span></th>
                    <td>{b(c.trim_name)}</td>
                    <td>{b(c.color)}</td>
                    <td>{money(t, c.price)}</td>
                    <td>{c.quantity > 0 ? c.quantity : t('dl_sold')}</td>
                    <td className="row-actions">
                      <button type="button" className="btn btn-primary btn-small" disabled={busy || c.quantity <= 0}
                        aria-label={t('dl_buyFor', { car: carLabel(c), amount: money(t, c.price) })}
                        onClick={() => start(c.sku, 'standard')}>{t('dl_buy')}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableRegion>
          </section>
        </>
      )}
      <p><Link to="/dealers">{t('dl_title')}</Link></p>
    </>
  );
}

// ---------------- Back from the consent: payment, then registration ----------------

export function DealerCallback() {
  const { slug = '' } = useParams();
  const { t, b, fmtDate } = useI18n();
  const announce = useAnnounce();
  const errorText = useErrorText();
  const [params] = useSearchParams();
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [payment, setPayment] = useState<{ payment_id: string; amount: number; expires_at: string } | null>(null);
  const [errors, setErrors] = useState<ErrorItem[]>([]);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const lastStatus = useRef<string>('');
  const known = (DEALER_SLUGS as readonly string[]).includes(slug);

  const check = useCallback(async () => {
    const r = await api<{ purchase: Purchase | null }>(`/api/dealer-${slug}/purchases/mine/check`, { body: {} });
    if (r.purchase) setPurchase(r.purchase);
    return r.purchase;
  }, [slug]);

  useEffect(() => {
    if (started.current || !known) return;
    started.current = true;
    const body = { request_id: params.get('request') ?? '', consent_id: params.get('consent') ?? undefined, error: params.get('error') ?? undefined };
    api<{ purchase: Purchase; payment: typeof payment }>(`/api/dealer-${slug}/purchases/complete`, { body })
      .then((r) => { setPurchase(r.purchase); setPayment(r.payment); })
      .catch((e) => setErrors([errorText(e)]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // While the payment is with the citizen's bank, ask now and then whether it went through. Every ask is
  // an audited exchange that the citizen sees in their own access log, so it is every 10 seconds and
  // stops after five minutes; the "Check again" button is always there.
  useEffect(() => {
    if (purchase?.status !== 'payment_pending') return;
    let left = 30;
    const id = setInterval(() => {
      if (left-- <= 0) { clearInterval(id); return; }
      void check().catch(() => {});
    }, 10_000);
    return () => clearInterval(id);
  }, [purchase?.status, check]);

  useEffect(() => {
    if (!purchase || purchase.status === lastStatus.current) return;
    lastStatus.current = purchase.status;
    if (purchase.status === 'registered') announce(t('dl_registeredTitle'), 'assertive');
  }, [purchase, announce, t]);

  if (!known) return (<><PageTitle text={t('notFoundTitle')} /><p>{t('notFoundHelp')}</p><p><Link to="/dealers">{t('dl_title')}</Link></p></>);

  const statusKey = (s: string): Key => (hasKey(`dl_st_${s}`) ? (`dl_st_${s}` as Key) : 'dl_status');
  const car = purchase?.car;

  return (
    <>
      <PageTitle text={t('dl_callbackTitle')} />
      <ErrorSummary title={t('errorTitle')} messages={errors} />
      {!purchase && !errors.length && <Loading />}

      {purchase && (
        <>
          <section aria-labelledby="dl-cb-h" className="panel">
            <h2 id="dl-cb-h">{t('dl_myCar')}</h2>
            {car && (
              <dl className="facts">
                <div><dt>{t('dl_colCar')}</dt><dd>{b(car.make)} {b(car.model)} {car.year}</dd></div>
                <div><dt>{t('dl_colTrim')}</dt><dd>{b(car.trim_name)}</dd></div>
                <div><dt>{t('dl_colColor')}</dt><dd>{b(car.color)}</dd></div>
                <div><dt>{t('dl_colPrice')}</dt><dd>{money(t, purchase.price)}</dd></div>
                <div><dt>{t('dl_status')}</dt><dd>{t(statusKey(purchase.status))}</dd></div>
              </dl>
            )}
          </section>

          {purchase.status === 'payment_pending' && (
            <section aria-labelledby="dl-pay-h" className="panel" aria-live="polite">
              <h2 id="dl-pay-h">{t('dl_waitingPayment')}</h2>
              <p>{t('dl_waitingPaymentText', { amount: money(t, payment?.amount ?? purchase.price) })}</p>
              <div className="actions">
                <Link className="btn btn-primary" to="/citizen/banking">{t('dl_goApprove')}</Link>
                <button type="button" className="btn btn-secondary" disabled={busy}
                  onClick={() => { setBusy(true); void check().finally(() => setBusy(false)); }}>{busy ? t('working') : t('dl_checkAgain')}</button>
              </div>
            </section>
          )}

          {purchase.status === 'registered' && (
            <section aria-labelledby="dl-ok-h" className="panel">
              <h2 id="dl-ok-h">{t('dl_registeredTitle')}</h2>
              <p className="check-ok">{t('dl_registeredText', { plate: purchase.plate ?? '', date: fmtDate(purchase.registration_expiry) })}</p>
              <p><Link to="/citizen">{t('navMyData')}</Link></p>
            </section>
          )}

          {purchase.status === 'refused' && (
            <p className="check-bad">{purchase.reason === 'under_18' ? t('dl_refusedUnder18') : t('dl_paymentRefused')}</p>
          )}
          {purchase.status === 'declined' && <p className="check-bad">{t('dl_declined')}</p>}
          {purchase.status === 'failed' && <p className="check-bad">{t('dl_st_failed')}</p>}

          {purchase.buyer_name && (
            <section aria-labelledby="dl-rec-h" className="panel">
              <h2 id="dl-rec-h">{t('dl_received')}</h2>
              <dl className="facts">
                <div><dt>{t('dl_claim_full_name')}</dt><dd>{b(purchase.buyer_name)}</dd></div>
                {purchase.buyer_id && <div><dt>{t('dl_claim_national_id')}</dt><dd dir="ltr">{purchase.buyer_id}</dd></div>}
                {purchase.buyer_address && <div><dt>{t('dl_claim_address_full')}</dt><dd>{b(purchase.buyer_address)}</dd></div>}
                <div><dt>{t('dl_claim_age_over_18')}</dt><dd>{t('yes')}</dd></div>
              </dl>
              <h3>{t('dl_notReceived')}</h3>
              <ul className="claim-list claim-list-negative">
                <li>{t('dl_neverBirthDate')}</li>
                <li>{t('dl_neverBalance')}</li>
              </ul>
            </section>
          )}
        </>
      )}
      <p><Link to={`/dealers/${slug}`}>{t('dl_backToShowroom')}</Link></p>
    </>
  );
}
