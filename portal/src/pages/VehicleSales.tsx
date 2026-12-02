// Selling a vehicle to another citizen: send an offer, and answer offers made to you.
//
// The seller picks one of their own vehicles, gives the buyer's national ID and the agreed price, and
// signs the contract with their personal key (on their device, if that is where the key lives). The buyer
// sees the vehicle, the seller's name and the price, and accepts — signing the SAME contract — or
// declines. When both signatures verify, the Property & Vehicles Authority moves ownership at once.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api.ts';
import { hasKey, useI18n, type Bi, type Key } from '../i18n.tsx';
import { ErrorSummary, type ErrorItem, Loading, PageTitle, TableRegion, useAnnounce } from '../a11y.tsx';
import { useErrorText, useSession } from '../session.tsx';
import { ceremony, keyStatus, NoDeviceKeyHere } from '../wallet.ts';
import { useVehicleLabel, type Assets, type Vehicle } from './MyData.tsx';

export interface Sale {
  id: string; plate: string; seller_id: string; buyer_id: string; price: number;
  status: 'offered' | 'completed' | 'declined' | 'cancelled' | 'expired';
  vehicle: Vehicle | null; contract: string; contract_sha256: string;
  started_by: string; accepted_by: string | null;
  signatures: { seller: boolean; buyer: boolean };
  seller_name: Bi | null; buyer_name: Bi | null;
  created_at: string; expires_at: string; decided_at: string | null;
}

export function VehicleSales() {
  const { t, b, fmtDate } = useI18n();
  const announce = useAnnounce();
  const errorText = useErrorText();
  const { session } = useSession();
  const [params] = useSearchParams();
  const [sales, setSales] = useState<{ selling: Sale[]; buying: Sale[] } | null>(null);
  const [assets, setAssets] = useState<Assets | null>(null);
  const [errors, setErrors] = useState<ErrorItem[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const [plate, setPlate] = useState(params.get('plate') ?? '');
  const [buyer, setBuyer] = useState('');
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const label = useVehicleLabel();

  const load = useCallback(async () => {
    const [s, a] = await Promise.all([
      api<{ selling: Sale[]; buying: Sale[] }>('/api/identity/me/vehicle-sales'),
      api<Assets>('/api/identity/me/assets'),
    ]);
    setSales({ selling: s.selling, buying: s.buying });
    setAssets(a);
  }, []);
  useEffect(() => { load().catch((e) => setErrors([errorText(e)])); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (confirming) confirmRef.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, [confirming]);

  /** Vehicles that can be offered: mine, with a valid registration and no sale already waiting. */
  const open = new Set((sales?.selling ?? []).filter((s) => s.status === 'offered').map((s) => s.plate));
  const sellable = (assets?.vehicles ?? []).filter((v) => v.status !== 'expired' && !open.has(v.plate));

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErrors([]);
    try { await fn(); } catch (e) {
      setErrors([e instanceof NoDeviceKeyHere ? t('walletKeyElsewhere') : e instanceof Error && e.name === 'NotAllowedError' ? t('passkeyCancelled') : errorText(e)]);
    } finally { setBusy(false); }
  };

  const offer = (e: FormEvent) => {
    e.preventDefault();
    const errs: ErrorItem[] = [];
    if (!plate) errs.push({ field: 'vs-plate', text: `${t('vsChooseVehicle')}: ${t('errRequired')}` });
    if (!/^\d{10}$/.test(buyer.trim())) errs.push({ field: 'vs-buyer', text: `${t('vsBuyerId')}: ${t('delegNeedId')}` });
    if (!/^\d{1,7}$/.test(price.trim()) || Number(price) < 1) errs.push({ field: 'vs-price', text: `${t('vsPrice')}: ${t('errRequired')}` });
    setErrors(errs);
    setDone(null);
    if (errs.length) return;
    void run(async () => {
      const input = { buyer_id: buyer.trim(), price: Number(price) };
      // With a device-held key the contract is signed on this device after a passkey check.
      const sale = (await keyStatus()).mode === 'device'
        ? await ceremony<Sale & { buyer?: { name: Bi | null } }>(session!.sub, 'sale', { action: 'offer', plate, ...input })
        : await api<Sale & { buyer?: { name: Bi | null } }>(`/api/identity/me/vehicles/${encodeURIComponent(plate)}/sale`, { body: input });
      const name = sale.buyer?.name ? b(sale.buyer.name) : buyer.trim();
      const msg = t('vsOfferSent', { name });
      setDone(msg);
      announce(msg);
      setBuyer(''); setPrice('');
      await load();
      document.getElementById('vs-selling-h')?.focus();
    });
  };

  const accept = (s: Sale) => void run(async () => {
    const r = (await keyStatus()).mode === 'device'
      ? await ceremony<Sale>(session!.sub, 'sale', { action: 'accept', sale_id: s.id })
      : await api<Sale>(`/api/identity/me/vehicle-sales/${encodeURIComponent(s.id)}/accept`, { body: {} });
    setConfirming(null);
    const msg = t('vsAccepted', { vehicle: r.vehicle ? label(r.vehicle) : s.plate });
    setDone(msg);
    announce(msg, 'assertive');
    await load();
    document.getElementById('vs-buying-h')?.focus();
  });

  const answer = (s: Sale, what: 'decline' | 'cancel') => void run(async () => {
    await api(`/api/identity/me/vehicle-sales/${encodeURIComponent(s.id)}/${what}`, { body: {} });
    setConfirming(null);
    const msg = what === 'decline' ? t('vsDeclined') : t('vsCancelled');
    setDone(msg);
    announce(msg);
    await load();
    document.getElementById(what === 'decline' ? 'vs-buying-h' : 'vs-selling-h')?.focus();
  });

  const statusBadge = (s: Sale) => (
    <span className={`badge ${s.status === 'completed' ? 'badge-ok' : s.status === 'offered' ? 'badge-info' : 'badge-muted'}`}>
      {hasKey(`vsStatus_${s.status}`) ? t(`vsStatus_${s.status}` as Key) : s.status}
    </span>
  );
  const vehicleOf = (s: Sale) => (s.vehicle ? label(s.vehicle) : s.plate);
  /** The toggle button (in the row) and the contract itself (in a row of its own, below). Each row's
   *  button says WHICH contract it opens, so the names stay unique in a list of sales. */
  const contractToggle = (s: Sale) => (
    <button type="button" className="btn btn-ghost btn-small" aria-expanded={shown === s.id} aria-controls={`contract-${s.id}`}
      aria-label={t(shown === s.id ? 'vsHideContractFor' : 'vsShowContractFor', { vehicle: vehicleOf(s) })}
      onClick={() => setShown(shown === s.id ? null : s.id)}>
      {shown === s.id ? t('vsHideContract') : t('vsShowContract')}
    </button>
  );
  const contractRow = (s: Sale) => (
    <tr key={`${s.id}-contract`} hidden={shown !== s.id}>
      <td colSpan={6}>
        <pre id={`contract-${s.id}`} className="contract">{s.contract}</pre>
      </td>
    </tr>
  );

  return (
    <>
      <PageTitle text={t('vsTitle')} />
      <ErrorSummary title={t('errorTitle')} messages={errors} />
      <p className="lead">{t('vsIntro')}</p>
      <p className="note" role="note">{t('vsRules')}</p>
      {done && <p className="check-ok">{done}</p>}

      <section aria-labelledby="vs-offer-h" className="panel">
        <h2 id="vs-offer-h">{t('vsChooseVehicle')}</h2>
        {!assets ? (errors.length ? null : <Loading />) : sellable.length === 0 ? <p>{t('vsNoVehicles')}</p> : (
          <form onSubmit={offer} noValidate>
            <div className="field">
              <label htmlFor="vs-plate">{t('vehicle')}</label>
              <select id="vs-plate" value={plate} onChange={(e) => setPlate(e.target.value)}>
                <option value="">—</option>
                {sellable.map((v) => <option key={v.plate} value={v.plate}>{label(v)}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="vs-buyer">{t('vsBuyerId')}</label>
              <p id="vs-buyer-hint" className="hint">{t('vsBuyerIdHint')}</p>
              <input id="vs-buyer" inputMode="numeric" dir="ltr" autoComplete="off" maxLength={10} value={buyer} aria-describedby="vs-buyer-hint" onChange={(e) => setBuyer(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="vs-price">{t('vsPrice')}</label>
              <p id="vs-price-hint" className="hint">{t('vsPriceHint')}</p>
              <input id="vs-price" inputMode="numeric" dir="ltr" autoComplete="off" maxLength={7} value={price} aria-describedby="vs-price-hint" onChange={(e) => setPrice(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t('working') : t('vsSendOffer')}</button>
          </form>
        )}
      </section>

      <section aria-labelledby="vs-buying-h" className="panel">
        <h2 id="vs-buying-h" tabIndex={-1}>{t('vsBuying')}</h2>
        {!sales ? (errors.length ? null : <Loading />) : sales.buying.length === 0 ? <p>{t('vsNoneBuying')}</p> : (
          <TableRegion caption={t('vsBuying')} visuallyHiddenCaption>
            <thead><tr><th scope="col">{t('vehicle')}</th><th scope="col">{t('vsSeller')}</th><th scope="col">{t('vsPriceCol')}</th><th scope="col">{t('colStatus')}</th><th scope="col">{t('vsDateCol')}</th><th scope="col">{t('colAction2')}</th></tr></thead>
            <tbody>
              {sales.buying.flatMap((s) => [
                <tr key={s.id}>
                  <th scope="row">{vehicleOf(s)}<br />{contractToggle(s)}</th>
                  <td>{s.seller_name ? b(s.seller_name) : ''} <span className="muted" dir="ltr">({s.seller_id})</span></td>
                  <td>{t('vsAmount', { price: s.price })}</td>
                  <td>{statusBadge(s)}</td>
                  <td>{s.status === 'offered' ? t('vsUntil', { date: fmtDate(s.expires_at, true) }) : fmtDate(s.decided_at)}</td>
                  <td className="row-actions">
                    {s.status === 'offered' && confirming !== s.id && (
                      <>
                        <button type="button" className="btn btn-primary btn-small" disabled={busy} aria-label={t('vsAcceptFor', { vehicle: vehicleOf(s) })} onClick={() => setConfirming(s.id)}>{t('vsAccept')}</button>
                        <button type="button" className="btn btn-secondary btn-small" disabled={busy} aria-label={t('vsDeclineFor', { vehicle: vehicleOf(s) })} onClick={() => answer(s, 'decline')}>{t('vsDecline')}</button>
                      </>
                    )}
                    {confirming === s.id && (
                      <div ref={confirmRef} className="confirm" role="group" aria-labelledby={`vs-confirm-${s.id}`}>
                        <p id={`vs-confirm-${s.id}`}>{t('vsAcceptConfirm', { vehicle: vehicleOf(s), price: t('vsAmount', { price: s.price }) })}</p>
                        <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => accept(s)}>{busy ? t('working') : t('vsAcceptYes')}</button>
                        <button type="button" className="btn btn-secondary btn-small" onClick={() => setConfirming(null)}>{t('cancel')}</button>
                      </div>
                    )}
                  </td>
                </tr>,
                contractRow(s),
              ])}
            </tbody>
          </TableRegion>
        )}
      </section>

      <section aria-labelledby="vs-selling-h" className="panel">
        <h2 id="vs-selling-h" tabIndex={-1}>{t('vsSelling')}</h2>
        {!sales ? (errors.length ? null : <Loading />) : sales.selling.length === 0 ? <p>{t('vsNoneSelling')}</p> : (
          <TableRegion caption={t('vsSelling')} visuallyHiddenCaption>
            <thead><tr><th scope="col">{t('vehicle')}</th><th scope="col">{t('vsBuyer')}</th><th scope="col">{t('vsPriceCol')}</th><th scope="col">{t('colStatus')}</th><th scope="col">{t('vsDateCol')}</th><th scope="col">{t('colAction2')}</th></tr></thead>
            <tbody>
              {sales.selling.flatMap((s) => [
                <tr key={s.id}>
                  <th scope="row">{vehicleOf(s)}<br />{contractToggle(s)}</th>
                  <td>{s.buyer_name ? b(s.buyer_name) : ''} <span className="muted" dir="ltr">({s.buyer_id})</span></td>
                  <td>{t('vsAmount', { price: s.price })}</td>
                  <td>{statusBadge(s)}<br /><span className="muted">{s.signatures.buyer ? t('vsSignedBoth') : t('vsSignedSeller')}</span></td>
                  <td>{s.status === 'offered' ? t('vsUntil', { date: fmtDate(s.expires_at, true) }) : fmtDate(s.decided_at)}</td>
                  <td className="row-actions">
                    {s.status === 'offered' && (
                      <button type="button" className="btn btn-secondary btn-small" disabled={busy} aria-label={t('vsCancelFor', { vehicle: vehicleOf(s) })} onClick={() => answer(s, 'cancel')}>{t('vsCancel')}</button>
                    )}
                  </td>
                </tr>,
                contractRow(s),
              ])}
            </tbody>
          </TableRegion>
        )}
      </section>

      <p><Link to="/citizen/sign">{t('navSign')}</Link></p>
    </>
  );
}
