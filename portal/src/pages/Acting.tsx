// A delegate acting for the person who authorised them: renewing a registration, and — only with the
// separate "vehicles.sell" / "vehicles.buy" permissions — selling a vehicle or answering an offer.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../api.ts';
import { hasKey, useI18n, type Key } from '../i18n.tsx';
import { ErrorSummary, type ErrorItem, Loading, PageTitle, TableRegion, useAnnounce } from '../a11y.tsx';
import { useErrorText } from '../session.tsx';
import { useVehicleLabel, VehiclesTable, type Assets, type Vehicle } from './MyData.tsx';
import type { Sale } from './VehicleSales.tsx';
import type { Delegation } from './Delegations.tsx';

export function Acting() {
  const { id = '' } = useParams();
  const { t, b, fmtDate } = useI18n();
  const announce = useAnnounce();
  const errorText = useErrorText();
  const label = useVehicleLabel();
  const [data, setData] = useState<{ delegation: Delegation; assets: Assets } | null>(null);
  const [sales, setSales] = useState<{ selling: Sale[]; buying: Sale[] } | null>(null);
  const [errors, setErrors] = useState<ErrorItem[]>([]);
  const [result, setResult] = useState<string | null>(null);
  const [selling, setSelling] = useState<Vehicle | null>(null);
  const [buyer, setBuyer] = useState('');
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);

  const path = (rest: string) => `/api/identity/acting/${encodeURIComponent(id)}${rest}`;
  const load = useCallback(async () => {
    const d = await api<{ delegation: Delegation; assets: Assets }>(path('/assets'));
    setData(d);
    const can = (sc: string) => d.delegation.scopes.some((x) => x.scope === sc);
    if (can('vehicles.sell') || can('vehicles.buy') || can('assets.view')) {
      setSales(await api<{ selling: Sale[]; buying: Sale[] }>(path('/vehicle-sales')).catch(() => null));
    }
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load().catch((e) => setErrors([errorText(e)])); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setErrors([]);
    try {
      const msg = await fn();
      setResult(msg);
      announce(msg);
      await load();
    } catch (e) { setErrors([errorText(e)]); } finally { setBusy(false); }
  };

  const renew = (v: Vehicle) => run(async () => {
    const r = await api<{ new_expiry: string; fee: number }>(path(`/vehicles/${encodeURIComponent(v.plate)}/renew`), { method: 'POST', body: {} });
    return t('renewDone', { vehicle: label(v), date: fmtDate(r.new_expiry), fee: `${r.fee} ${t('currency')}` });
  });

  const offer = (e: FormEvent) => {
    e.preventDefault();
    const errs: ErrorItem[] = [];
    if (!/^\d{10}$/.test(buyer.trim())) errs.push({ field: 'ac-buyer', text: `${t('vsBuyerId')}: ${t('delegNeedId')}` });
    if (!/^\d{1,7}$/.test(price.trim()) || Number(price) < 1) errs.push({ field: 'ac-price', text: `${t('vsPrice')}: ${t('errRequired')}` });
    setErrors(errs);
    if (errs.length || !selling) return;
    const v = selling;
    void run(async () => {
      await api(path(`/vehicles/${encodeURIComponent(v.plate)}/sale`), { body: { buyer_id: buyer.trim(), price: Number(price) } });
      setSelling(null); setBuyer(''); setPrice('');
      return t('vsOfferSent', { name: buyer.trim() });
    });
  };

  const answer = (s: Sale, what: 'accept' | 'decline' | 'cancel') => run(async () => {
    await api(path(`/vehicle-sales/${encodeURIComponent(s.id)}/${what}`), { body: {} });
    return what === 'accept' ? t('vsAccepted', { vehicle: s.vehicle ? label(s.vehicle) : s.plate }) : what === 'decline' ? t('vsDeclined') : t('vsCancelled');
  });

  const name = data ? b(data.delegation.grantor_name) : '…';
  const can = (sc: string) => !!data?.delegation.scopes.some((x) => x.scope === sc);
  const vehicleOf = (s: Sale) => (s.vehicle ? label(s.vehicle) : s.plate);
  const status = (s: Sale) => (hasKey(`vsStatus_${s.status}`) ? t(`vsStatus_${s.status}` as Key) : s.status);

  return (
    <>
      <PageTitle text={t('actingTitle', { name })} />
      <ErrorSummary title={t('errorTitle')} messages={errors} />
      <p><Link to="/citizen/delegations">{t('actingBack')}</Link></p>
      {!data ? (errors.length ? null : <Loading />) : (
        <>
          <p className="acting-banner" role="note">{t('actingBanner', { name, id: data.delegation.id })}</p>
          {result && <p className="check-ok">{result}</p>}
          <section aria-labelledby="act-veh-h" className="panel">
            <h2 id="act-veh-h" tabIndex={-1}>{t('vehicles')}</h2>
            {can('vehicles.sell') && <p className="note" role="note">{t('vsSellingAs', { name })}</p>}
            <VehiclesTable
              vehicles={data.assets.vehicles}
              onRenew={can('vehicles.renew') ? renew : undefined}
              onSell={can('vehicles.sell') ? (v) => { setSelling(v); setBuyer(''); setPrice(''); window.setTimeout(() => document.getElementById('ac-sell-h')?.focus(), 50); } : undefined}
            />
            {selling && (
              <div className="sub-form" role="group" aria-labelledby="ac-sell-h">
                <h3 id="ac-sell-h" tabIndex={-1}>{t('vsSellHeading', { vehicle: label(selling) })}</h3>
                <form onSubmit={offer} noValidate>
                  <div className="field">
                    <label htmlFor="ac-buyer">{t('vsBuyerId')}</label>
                    <p id="ac-buyer-hint" className="hint">{t('vsBuyerIdHint')}</p>
                    <input id="ac-buyer" inputMode="numeric" dir="ltr" autoComplete="off" maxLength={10} value={buyer} aria-describedby="ac-buyer-hint" onChange={(e) => setBuyer(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="ac-price">{t('vsPrice')}</label>
                    <p id="ac-price-hint" className="hint">{t('vsPriceHint')}</p>
                    <input id="ac-price" inputMode="numeric" dir="ltr" autoComplete="off" maxLength={7} value={price} aria-describedby="ac-price-hint" onChange={(e) => setPrice(e.target.value)} />
                  </div>
                  <div className="actions">
                    <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t('working') : t('vsSendOffer')}</button>
                    <button type="button" className="btn btn-secondary" onClick={() => setSelling(null)}>{t('cancel')}</button>
                  </div>
                </form>
              </div>
            )}
          </section>

          {sales && (sales.selling.length > 0 || sales.buying.length > 0) && (
            <section aria-labelledby="act-sales-h" className="panel">
              <h2 id="act-sales-h">{t('vsTitle')}</h2>
              <TableRegion caption={t('vsTitle')} visuallyHiddenCaption>
                <thead><tr><th scope="col">{t('vehicle')}</th><th scope="col">{t('vsPriceCol')}</th><th scope="col">{t('colStatus')}</th><th scope="col">{t('colAction2')}</th></tr></thead>
                <tbody>
                  {[...sales.selling, ...sales.buying].map((s) => (
                    <tr key={s.id}>
                      <th scope="row">{vehicleOf(s)}</th>
                      <td>{t('vsAmount', { price: s.price })}</td>
                      <td>{status(s)}</td>
                      <td className="row-actions">
                        {s.status === 'offered' && s.seller_id === data.delegation.grantor && can('vehicles.sell') && (
                          <button type="button" className="btn btn-secondary btn-small" disabled={busy} aria-label={t('vsCancelFor', { vehicle: vehicleOf(s) })} onClick={() => answer(s, 'cancel')}>{t('vsCancel')}</button>
                        )}
                        {s.status === 'offered' && s.buyer_id === data.delegation.grantor && can('vehicles.buy') && (
                          <>
                            <button type="button" className="btn btn-primary btn-small" disabled={busy} aria-label={t('vsAcceptFor', { vehicle: vehicleOf(s) })} onClick={() => answer(s, 'accept')}>{t('vsAccept')}</button>
                            <button type="button" className="btn btn-secondary btn-small" disabled={busy} aria-label={t('vsDeclineFor', { vehicle: vehicleOf(s) })} onClick={() => answer(s, 'decline')}>{t('vsDecline')}</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableRegion>
            </section>
          )}
        </>
      )}
    </>
  );
}
