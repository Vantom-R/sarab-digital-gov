// My bank account at Bank Al-Waha: balance, transactions, payment requests and personal loans.
//
// The bank is a private company; Mithaq asks it through Jisr on the citizen's behalf, so everything on
// this page is an audited exchange that shows up in "who accessed my data". Money only ever moves on a
// fresh confirmation (passkey, or password + one-time code) plus the citizen's own signature on the text
// the bank wrote — on this device when the key lives here.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api.ts';
import { hasKey, useI18n, type Bi, type Key } from '../i18n.tsx';
import { ErrorSummary, type ErrorItem, Loading, PageTitle, TableRegion, useAnnounce } from '../a11y.tsx';
import { useErrorText, useSession } from '../session.tsx';
import { ceremony, keyStatus, NoDeviceKeyHere } from '../wallet.ts';

interface Tx { id: number; at: string; direction: 'in' | 'out'; amount: number; balance_after: number; kind: string; description: Bi; counterparty: Bi | null; reference: string | null }
interface PaymentRequest {
  id: string; payee: string; payee_name: Bi; amount: number; description: Bi; reference: string | null;
  status: 'pending' | 'paid' | 'declined' | 'refused' | 'expired'; reason: string | null;
  contract: string; contract_sha256: string; created_at: string; expires_at: string; decided_at: string | null;
}
interface Loan {
  id: string; amount: number; term_months: number; rate_percent: number; monthly_payment: number; total_payable: number;
  status: 'offered' | 'declined' | 'active' | 'cancelled' | 'expired'; reason: string;
  employed: boolean | null; income_bracket: Bi | null; max_amount: number | null;
  agreement: string; agreement_sha256: string; created_at: string; expires_at: string; decided_at: string | null; disbursed_at: string | null;
}
interface Banking {
  national_id: string;
  // `unlimited` is the Presidential Treasury: there is no balance to show, only what it has paid out.
  account: { account_number: string; holder_name: Bi; balance: number; currency: string; opened_at: string; unlimited?: boolean; total_spent?: number } | null;
  transactions: Tx[];
  payment_requests: PaymentRequest[];
  loans: Loan[];
  loan_terms: { terms: number[]; rate_percent: number; min_amount: number; max_amount: number };
}

export function Banking() {
  const { t, b, fmtDate } = useI18n();
  const announce = useAnnounce();
  const errorText = useErrorText();
  const { session } = useSession();
  const [data, setData] = useState<Banking | null>(null);
  const [errors, setErrors] = useState<ErrorItem[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [term, setTerm] = useState('36');
  const confirmRef = useRef<HTMLDivElement>(null);

  const money = (n: number) => t('bk_amount', { n: n.toLocaleString('en-US') });
  const load = useCallback(() => api<Banking>('/api/identity/me/banking').then(setData), []);
  useEffect(() => { load().catch((e) => setErrors([errorText(e)])); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (confirming) confirmRef.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, [confirming]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErrors([]);
    try { await fn(); } catch (e) {
      setErrors([e instanceof NoDeviceKeyHere ? t('walletKeyElsewhere') : e instanceof Error && e.name === 'NotAllowedError' ? t('passkeyCancelled') : errorText(e)]);
    } finally { setBusy(false); }
  };

  /** Approving a payment / signing a loan: on this device when the key lives here. */
  const signAndSend = async <T,>(kind: 'payment' | 'loan', id: string, path: string): Promise<T> =>
    (await keyStatus()).mode === 'device'
      ? ceremony<T>(session!.sub, 'banking', { kind, id })
      : api<T>(path, { body: {} });

  const approve = (p: PaymentRequest) => void run(async () => {
    const r = await signAndSend<{ balance: number }>('payment', p.id, `/api/identity/me/payments/${encodeURIComponent(p.id)}/approve`);
    setConfirming(null);
    const msg = t('bk_paidMsg', { balance: money(r.balance) });
    setDone(msg);
    announce(msg, 'assertive');
    await load();
    document.getElementById('bk-pay-h')?.focus();
  });

  const decline = (p: PaymentRequest) => void run(async () => {
    await api(`/api/identity/me/payments/${encodeURIComponent(p.id)}/decline`, { body: {} });
    setConfirming(null);
    setDone(t('bk_declinedMsg'));
    announce(t('bk_declinedMsg'));
    await load();
    document.getElementById('bk-pay-h')?.focus();
  });

  const apply = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(amount.trim());
    const min = data?.loan_terms.min_amount ?? 5000;
    const max = data?.loan_terms.max_amount ?? 400000;
    if (!/^\d{4,7}$/.test(amount.trim()) || n < min || n > max) {
      setErrors([{ field: 'bk-amount', text: `${t('bk_loanAmount')}: ${t('bk_loanAmountHint', { min: min.toLocaleString('en-US'), max: max.toLocaleString('en-US') })}` }]);
      return;
    }
    setDone(null);
    void run(async () => {
      const r = await api<{ loan: Loan }>('/api/identity/me/loans', { body: { amount: n, term_months: Number(term) } });
      const msg = r.loan.status === 'offered'
        ? t('bk_loanAppliedMsg', { amount: money(r.loan.amount), monthly: money(r.loan.monthly_payment) })
        : t('bk_loanRefusedMsg', { reason: reasonText(r.loan) });
      setDone(msg);
      announce(msg, 'assertive');
      setAmount('');
      await load();
      document.getElementById('bk-loan-h')?.focus();
    });
  };

  const acceptLoan = (l: Loan) => void run(async () => {
    const r = await signAndSend<{ balance: number }>('loan', l.id, `/api/identity/me/loans/${encodeURIComponent(l.id)}/accept`);
    setConfirming(null);
    const msg = t('bk_loanSignedMsg', { balance: money(r.balance) });
    setDone(msg);
    announce(msg, 'assertive');
    await load();
    document.getElementById('bk-loan-h')?.focus();
  });

  const turnDown = (l: Loan) => void run(async () => {
    await api(`/api/identity/me/loans/${encodeURIComponent(l.id)}/decline`, { body: {} });
    setConfirming(null);
    setDone(t('bk_loanTurnedDownMsg'));
    announce(t('bk_loanTurnedDownMsg'));
    await load();
    document.getElementById('bk-loan-h')?.focus();
  });

  const reasonText = (l: Loan) => {
    const key = `bk_reason_${l.reason}`;
    const text = hasKey(key) ? t(key as Key) : l.reason;
    return l.reason === 'over_limit' && l.max_amount !== null ? `${text} (${money(l.max_amount)})` : text;
  };
  const kindText = (k: string) => (hasKey(`bk_kind_${k}`) ? t(`bk_kind_${k}` as Key) : k);
  const payStatus = (p: PaymentRequest) => (
    <span className={`badge ${p.status === 'paid' ? 'badge-ok' : p.status === 'pending' ? 'badge-info' : 'badge-muted'}`}>
      {t(`bk_payStatus_${p.status}` as Key)}
    </span>
  );
  const loanStatus = (l: Loan) => (
    <span className={`badge ${l.status === 'active' ? 'badge-ok' : l.status === 'offered' ? 'badge-info' : 'badge-muted'}`}>
      {t(`bk_loanStatus_${l.status}` as Key)}
    </span>
  );
  /** A document in a row of its own, opened by the button in the row above it. The button's accessible
   *  name says WHICH document it opens, so the names stay unique in a list of requests or loans. */
  const docToggle = (id: string, labels: [Key, Key], aria: [Key, Key], vars: Record<string, string>) => (
    <button type="button" className="btn btn-ghost btn-small" aria-expanded={shown === id} aria-controls={`doc-${id}`}
      aria-label={t(shown === id ? aria[1] : aria[0], vars)}
      onClick={() => setShown(shown === id ? null : id)}>
      {t(shown === id ? labels[1] : labels[0])}
    </button>
  );
  const docRow = (id: string, text: string, cols: number) => (
    <tr key={`${id}-doc`} hidden={shown !== id}>
      <td colSpan={cols}><pre id={`doc-${id}`} className="contract">{text}</pre></td>
    </tr>
  );

  return (
    <>
      <PageTitle text={t('bk_title')} />
      <ErrorSummary title={t('errorTitle')} messages={errors} />
      <p className="lead">{t('bk_intro')}</p>
      <p className="note" role="note">{t('bk_freshNote')}</p>
      {done && <p className="check-ok">{done}</p>}

      <section aria-labelledby="bk-acct-h" className="panel">
        <h2 id="bk-acct-h">{t('bk_accountHeading')}</h2>
        {!data ? (errors.length ? null : <Loading />) : !data.account ? <p>{t('bk_noAccount')}</p> : (<>
          <dl className="facts">
            <div><dt>{t('bk_accountNo')}</dt><dd dir="ltr">{data.account.account_number}</dd></div>
            {data.account.unlimited ? (
              <>
                <div><dt>{t('bk_balance')}</dt><dd><strong>{t('bk_treasury')}</strong></dd></div>
                <div><dt>{t('bk_totalSpent')}</dt><dd>{money(data.account.total_spent ?? 0)}</dd></div>
              </>
            ) : (
              <div><dt>{t('bk_balance')}</dt><dd><strong>{money(data.account.balance)}</strong></dd></div>
            )}
            <div><dt>{t('bk_openedAt')}</dt><dd>{fmtDate(data.account.opened_at)}</dd></div>
          </dl>
          {data.account.unlimited && <p className="note" role="note">{t('bk_treasuryNote')}</p>}
        </>)}
      </section>

      {data?.account && (
        <section aria-labelledby="bk-pay-h" className="panel">
          <h2 id="bk-pay-h" tabIndex={-1}>{t('bk_payHeading')}</h2>
          {data.payment_requests.length === 0 ? <p>{t('bk_noPayments')}</p> : (
            <TableRegion caption={t('bk_payHeading')} visuallyHiddenCaption>
              <thead><tr>
                <th scope="col">{t('bk_colPayee')}</th><th scope="col">{t('bk_colAmount')}</th>
                <th scope="col">{t('colStatus')}</th><th scope="col">{t('bk_colExpires')}</th><th scope="col">{t('colAction2')}</th>
              </tr></thead>
              <tbody>
                {data.payment_requests.flatMap((p) => [
                  <tr key={p.id}>
                    <th scope="row">{b(p.payee_name)}<br /><span className="muted">{b(p.description)}</span><br />{docToggle(p.id, ['bk_showAuth', 'bk_hideAuth'], ['bk_showAuthFor', 'bk_hideAuthFor'], { payee: b(p.payee_name) })}</th>
                    <td>{money(p.amount)}</td>
                    <td>{payStatus(p)}</td>
                    <td>{p.status === 'pending' ? fmtDate(p.expires_at, true) : fmtDate(p.decided_at, true)}</td>
                    <td className="row-actions">
                      {p.status === 'pending' && confirming !== p.id && (
                        <>
                          <button type="button" className="btn btn-primary btn-small" disabled={busy}
                            aria-label={t('bk_approveFor', { amount: money(p.amount), payee: b(p.payee_name) })}
                            onClick={() => setConfirming(p.id)}>{t('bk_approve')}</button>
                          <button type="button" className="btn btn-secondary btn-small" disabled={busy}
                            aria-label={t('bk_declineFor', { payee: b(p.payee_name) })}
                            onClick={() => decline(p)}>{t('bk_decline')}</button>
                        </>
                      )}
                      {confirming === p.id && (
                        <div ref={confirmRef} className="confirm" role="group" aria-labelledby={`bk-confirm-${p.id}`}>
                          <p id={`bk-confirm-${p.id}`}>{t('bk_approveConfirm', { amount: money(p.amount), payee: b(p.payee_name) })}</p>
                          <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => approve(p)}>{busy ? t('working') : t('bk_approveYes')}</button>
                          <button type="button" className="btn btn-secondary btn-small" onClick={() => setConfirming(null)}>{t('cancel')}</button>
                        </div>
                      )}
                    </td>
                  </tr>,
                  docRow(p.id, p.contract, 5),
                ])}
              </tbody>
            </TableRegion>
          )}
        </section>
      )}

      {data?.account && (
        <section aria-labelledby="bk-loan-h" className="panel">
          <h2 id="bk-loan-h" tabIndex={-1}>{t('bk_loanHeading')}</h2>
          <p>{t('bk_loanIntro')}</p>
          <form onSubmit={apply} noValidate>
            <div className="field">
              <label htmlFor="bk-amount">{t('bk_loanAmount')}</label>
              <p id="bk-amount-hint" className="hint">{t('bk_loanAmountHint', { min: data.loan_terms.min_amount.toLocaleString('en-US'), max: data.loan_terms.max_amount.toLocaleString('en-US') })}</p>
              <input id="bk-amount" inputMode="numeric" dir="ltr" autoComplete="off" maxLength={7} value={amount} aria-describedby="bk-amount-hint" onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="bk-term">{t('bk_loanTerm')}</label>
              <select id="bk-term" value={term} onChange={(e) => setTerm(e.target.value)}>
                {data.loan_terms.terms.map((n) => <option key={n} value={String(n)}>{t('bk_loanTermMonths', { n })}</option>)}
              </select>
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t('working') : t('bk_loanApply')}</button>
          </form>

          {data.loans.length === 0 ? <p>{t('bk_noLoans')}</p> : (
            <TableRegion caption={t('bk_loanHeading')} visuallyHiddenCaption>
              <thead><tr>
                <th scope="col">{t('bk_colAmount')}</th><th scope="col">{t('bk_colTerm')}</th>
                <th scope="col">{t('bk_colMonthly')}</th><th scope="col">{t('colStatus')}</th><th scope="col">{t('colAction2')}</th>
              </tr></thead>
              <tbody>
                {data.loans.flatMap((l) => [
                  <tr key={l.id}>
                    <th scope="row">{money(l.amount)}
                      {l.income_bracket && <><br /><span className="muted">{t('bk_bracket')}: {b(l.income_bracket)}</span></>}
                      {l.status === 'offered' && <><br />{docToggle(l.id, ['bk_showAgreement', 'bk_hideAgreement'], ['bk_showAgreementFor', 'bk_hideAgreementFor'], { amount: money(l.amount) })}</>}
                    </th>
                    <td>{l.term_months ? t('bk_loanTermMonths', { n: l.term_months }) : ''}</td>
                    <td>{l.monthly_payment ? money(l.monthly_payment) : ''}</td>
                    <td>{loanStatus(l)}{l.status === 'declined' && <><br /><span className="muted">{reasonText(l)}</span></>}</td>
                    <td className="row-actions">
                      {l.status === 'offered' && confirming !== l.id && (
                        <>
                          <button type="button" className="btn btn-primary btn-small" disabled={busy}
                            aria-label={t('bk_loanAcceptFor', { amount: money(l.amount) })}
                            onClick={() => setConfirming(l.id)}>{t('bk_loanAccept')}</button>
                          <button type="button" className="btn btn-secondary btn-small" disabled={busy} onClick={() => turnDown(l)}>{t('bk_loanTurnDown')}</button>
                        </>
                      )}
                      {confirming === l.id && (
                        <div ref={confirmRef} className="confirm" role="group" aria-labelledby={`bk-lconfirm-${l.id}`}>
                          <p id={`bk-lconfirm-${l.id}`}>{t('bk_loanAcceptConfirm', { amount: money(l.amount), term: t('bk_loanTermMonths', { n: l.term_months }), monthly: money(l.monthly_payment) })}</p>
                          <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => acceptLoan(l)}>{busy ? t('working') : t('bk_loanAcceptYes')}</button>
                          <button type="button" className="btn btn-secondary btn-small" onClick={() => setConfirming(null)}>{t('cancel')}</button>
                        </div>
                      )}
                    </td>
                  </tr>,
                  docRow(l.id, l.agreement, 5),
                ])}
              </tbody>
            </TableRegion>
          )}
        </section>
      )}

      {data?.account && (
        <section aria-labelledby="bk-tx-h" className="panel">
          <h2 id="bk-tx-h">{t('bk_txHeading')}</h2>
          {data.transactions.length === 0 ? <p>{t('bk_noTx')}</p> : (
            <TableRegion caption={t('bk_txHeading')} visuallyHiddenCaption>
              <thead><tr>
                <th scope="col">{t('bk_colDate')}</th><th scope="col">{t('bk_colWhat')}</th>
                <th scope="col">{t('bk_colIn')}</th><th scope="col">{t('bk_colOut')}</th><th scope="col">{t('bk_colBalanceAfter')}</th>
              </tr></thead>
              <tbody>
                {data.transactions.map((x) => (
                  <tr key={x.id}>
                    <th scope="row">{fmtDate(x.at)}</th>
                    <td>{b(x.description)}<br /><span className="muted">{kindText(x.kind)}{x.counterparty ? ` — ${b(x.counterparty)}` : ''}</span></td>
                    <td>{x.direction === 'in' ? money(x.amount) : ''}</td>
                    <td>{x.direction === 'out' ? money(x.amount) : ''}</td>
                    {/* The Presidential Treasury has no balance to run down, so there is none to show here. */}
                    <td>{data.account?.unlimited ? t('bk_noBalance') : money(x.balance_after)}</td>
                  </tr>
                ))}
              </tbody>
            </TableRegion>
          )}
        </section>
      )}

      <p>{t('bk_docKept')} <Link to="/citizen/sign">{t('navSign')}</Link></p>
      <p><Link to="/dealers">{t('navDealers')}</Link></p>
    </>
  );
}
