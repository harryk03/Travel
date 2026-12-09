import { useMemo, useState } from 'react';
import { fmtDay, todayISO } from '../lib/dates';
import { balances, betweenPair, CURRENCIES, equalShares, formatMoney, round, roundUpOwed, settleUp, sharesTotal, stillOwed, unit, type Settlement } from '../lib/money';
import type { Currency, Expense, Share } from '../lib/types';
import { Empty, Field, Icon, Segmented, Sheet, useTrip } from '../ui';

export function Expenses() {
  const { data, offline, me } = useTrip();
  const { expenses, travellers } = data;
  const myId = travellers.find((t) => t.user_id === me.id)?.id;
  const [currency, setCurrency] = useState<Currency>(() => (expenses[0]?.currency ?? 'AUD'));
  const [form, setForm] = useState<Partial<Expense> | null>(null);
  const name = (id: string) => travellers.find((t) => t.id === id)?.name ?? 'Removed traveller';

  // Group spend totals use shared costs only. Who owes whom is one line per pair of people, shared and private
  // together, so any payment between them clears it. (The database only sends private items to the people in
  // them, so nobody sees anyone else's private money.)
  const shared = useMemo(() => expenses.filter((e) => !e.is_private), [expenses]);
  const priv = useMemo(() => expenses.filter((e) => e.is_private), [expenses]);
  const net = useMemo(() => balances(expenses, travellers), [expenses, travellers]);
  const order = (id: string) => travellers.findIndex((t) => t.id === id);
  const sortPlan = (p: Settlement[]) => p.sort((a, b) => order(a.from) - order(b.from) || order(a.to) - order(b.to));
  const plan = useMemo(() => sortPlan(settleUp(expenses, currency)), [expenses, travellers, currency]); // eslint-disable-line react-hooks/exhaustive-deps
  const spent = shared.filter((e) => e.kind === 'expense' && e.currency === currency);
  const mine = expenses.filter((e) => e.kind === 'expense' && e.currency === currency);
  const myShareOf = (e: Expense) => e.shares.find((s) => s.traveller_id === myId)?.amount ?? 0;
  const myShare = mine.reduce((a, e) => a + myShareOf(e), 0);
  const myPaid = mine.filter((e) => e.paid_by === myId && !(e.shares.length === 1 && e.shares[0].traveller_id === myId)).reduce((a, e) => a + e.amount, 0);
  const myPrivate = mine.filter((e) => e.is_private).reduce((a, e) => a + myShareOf(e), 0);
  const [mineOpen, setMineOpen] = useState(false);
  // Detail views: one line of "Who pays who" (its expenses and repayments), or one person's summary.
  const [pair, setPair] = useState<{ s: Settlement } | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  // Full history between you and one person (Payments tab), kept out of Who pays who.
  const [history, setHistory] = useState<string | null>(null);
  const historyWith = myId ? travellers.filter((t) => t.id !== myId && betweenPair(expenses, myId, t.id, currency).length > 0) : [];
  const isPersonal = (e: Expense) => e.kind === 'expense' && e.paid_by === myId && e.shares.length === 1 && e.shares[0].traveller_id === myId;
  const myItems = mine.filter((e) => myShareOf(e) > 0).sort((a, b) => (a.spent_on < b.spent_on ? 1 : a.spent_on > b.spent_on ? -1 : 0));
  const myPersonal = myItems.filter(isPersonal).reduce((a, e) => a + e.amount, 0);
  const owedToMe = plan.filter((x) => x.to === myId);
  const iOwe = plan.filter((x) => x.from === myId);
  const repayments = expenses.filter((e) => e.kind === 'repayment' && e.currency === currency);
  const received = repayments.filter((e) => e.shares[0]?.traveller_id === myId);
  const sent = repayments.filter((e) => e.paid_by === myId);
  const tag = (e: Expense) => (isPersonal(e) ? 'Personal' : e.is_private ? 'Private' : 'Shared');
  const addPersonal = () => myId && setForm({ kind: 'expense', currency, paid_by: myId, split_type: 'equal', shares: [{ traveller_id: myId, amount: 0 }], is_private: true, description: '' });
  const download = () => {
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [['Date', 'What', 'Type', 'Currency', 'Your share', 'Total', 'Paid by']];
    for (const e of [...expenses].filter((x) => x.kind === 'expense' && myShareOf(x) > 0).sort((a, b) => (a.spent_on < b.spent_on ? -1 : 1))) {
      rows.push([e.spent_on, e.description || 'Expense', tag(e), e.currency, String(myShareOf(e)), String(e.amount), name(e.paid_by)]);
    }
    rows.push([]);
    rows.push(['Date', 'Repayment', '', 'Currency', 'Amount', '', '']);
    for (const e of expenses.filter((x) => x.kind === 'repayment' && (x.paid_by === myId || x.shares[0]?.traveller_id === myId))) {
      rows.push([e.spent_on, `${name(e.paid_by)} paid ${name(e.shares[0]?.traveller_id ?? '')}`, e.is_private ? 'Private' : 'Shared', e.currency, String(e.amount), '', '']);
    }
    const blob = new Blob([rows.map((r) => r.map((c) => q(c ?? '')).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(data.trip.name.replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Trip')} - ${myId ? name(myId) : 'my'} spending.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const total = spent.reduce((s, e) => s + e.amount, 0);
  const paid = new Map<string, number>();
  spent.forEach((e) => paid.set(e.paid_by, (paid.get(e.paid_by) ?? 0) + e.amount));
  const payers = [...paid.entries()].sort((a, b) => b[1] - a[1]);
  const shades = ['var(--accent)', 'var(--text2)', 'var(--muted)', 'var(--line-strong)'];
  type Tab = 'expenses' | 'payments' | 'balances';
  const [tab, setTab] = useState<Tab>(() => {
    try { const v = localStorage.getItem('expenses-tab'); return v === 'payments' || v === 'balances' ? v : 'expenses'; } catch { return 'expenses'; }
  });
  const pickTab = (v: Tab) => { setTab(v); try { localStorage.setItem('expenses-tab', v); } catch { /* not saved */ } };
  const byDate = (a: Expense, b: Expense) => (a.spent_on < b.spent_on ? 1 : a.spent_on > b.spent_on ? -1 : 0);
  const costs = expenses.filter((e) => e.kind === 'expense' && e.currency === currency).sort(byDate);
  const payments = expenses.filter((e) => e.kind === 'repayment' && e.currency === currency).sort(byDate);
  const withWho = (e: Expense) => {
    const others = e.shares.map((x) => x.traveller_id).filter((t) => t !== e.paid_by);
    return others.length === 0 ? 'personal' : `with ${others.map((t) => (t === myId ? 'you' : name(t))).join(', ')}`;
  };
  const who = (id: string) => (id === myId ? 'You' : name(id));
  const months = (list: Expense[]) => {
    const out: Array<[string, Expense[]]> = [];
    for (const e of list) {
      const d = new Date(`${e.spent_on}T00:00:00`);
      const m = d.toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
      const last = out[out.length - 1];
      if (last && last[0] === m) last[1].push(e); else out.push([m, [e]]);
    }
    return out;
  };

  // Recording a payment: the full amount on the line, private only if everything between the two is private.
  // Either way it counts against the whole line, so the line goes (or drops to what's left) once it's saved.
  const repay = (s: Settlement) => {
    const items = betweenPair(expenses, s.from, s.to, s.currency);
    setForm({
      kind: 'repayment', amount: s.amount, currency: s.currency, paid_by: s.from, split_type: 'custom',
      shares: [{ traveller_id: s.to, amount: s.amount }], description: 'Repayment',
      is_private: items.length > 0 && items.every((e) => e.is_private),
    });
  };

  return (
    <div className="page">
      <div className="page-head">
        <div><h1 className="page-title">Expenses</h1><p className="page-sub">Everyone pays back whoever paid</p></div>
        {!offline && <button className="btn btn-primary" onClick={() => setForm({ kind: 'expense', currency })}><Icon name="plus" size={16} />Add expense</button>}
      </div>

      <Segmented value={currency} onChange={setCurrency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} />

      <div className="ex-stats">
        <div><span>Group spend</span><b>{formatMoney(total, currency, true)}</b></div>
        {myId && <div><span>You paid</span><b>{formatMoney(myPaid, currency, true)}</b></div>}
        {myId && <div><span>Your share</span><b>{formatMoney(myShare, currency, true)}</b></div>}
      </div>

      <div className="ex-tabs">
        <Segmented value={tab} onChange={pickTab} options={[{ value: 'expenses', label: 'Expenses' }, { value: 'payments', label: 'Payments' }, { value: 'balances', label: 'Balances' }]} />
      </div>

      {tab === 'expenses' && (
        <section className="section ex-pane">
          {costs.length === 0 ? <Empty title={`No ${currency} expenses yet`} /> : months(costs).map(([m, list]) => (
            <div key={m} className="ex-month">
              <div className="section-head"><h2 className="section-title">{m}</h2><span className="section-meta">{list.length}</span></div>
              <div className="list">
                {list.map((e) => (
                  <div key={e.id} className="exp" role="button" tabIndex={0} onClick={offline ? undefined : () => setForm(e)}
                    onKeyDown={(ev) => !offline && ev.key === 'Enter' && setForm(e)}>
                    <span className="exp-title">{e.description || 'Expense'}{e.is_private && <Icon name="lock" size={14} />}</span>
                    <span className="exp-amt">{formatMoney(e.amount, e.currency)}</span>
                    <span className="exp-sub">{who(e.paid_by)} · {e.is_private ? withWho(e) : `${e.shares.length} ${e.shares.length === 1 ? 'person' : 'people'}`} · {fmtDay(e.spent_on)}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {tab === 'payments' && historyWith.length > 0 && (
        <section className="section ex-pane">
          <div className="section-head"><h2 className="section-title">History with</h2><span className="section-meta">Everything, paid or not</span></div>
          <div className="list">
            {historyWith.map((t) => {
              const line = plan.find((x) => (x.from === t.id && x.to === myId) || (x.from === myId && x.to === t.id));
              return (
                <div key={t.id} className="exp" role="button" tabIndex={0} onClick={() => setHistory(t.id)} onKeyDown={(ev) => ev.key === 'Enter' && setHistory(t.id)}>
                  <span className="exp-title">{t.name}</span>
                  <span className={`exp-amt ${line ? (line.to === myId ? 'pos' : '') : 'muted'}`}>
                    {line ? (line.to === myId ? `owes you ${formatMoney(line.amount, currency, true)}` : `you owe ${formatMoney(line.amount, currency, true)}`) : 'settled'}
                  </span>
                  <span className="exp-sub">{(() => { const n = betweenPair(expenses, myId!, t.id, currency).length; return `${n} ${n === 1 ? 'entry' : 'entries'}`; })()}<Icon name="right" size={14} /></span>
                </div>
              );
            })}
          </div>
        </section>
      )}
      {tab === 'payments' && (
        <section className="section ex-pane">
          {payments.length === 0 ? <Empty title={`No ${currency} payments yet`}>When someone pays someone back, tap Record in Balances</Empty> : months(payments).map(([m, list]) => (
            <div key={m} className="ex-month">
              <div className="section-head"><h2 className="section-title">{m}</h2><span className="section-meta">{list.length}</span></div>
              <div className="list">
                {list.map((e) => (
                  <div key={e.id} className="exp" role="button" tabIndex={0} onClick={offline ? undefined : () => setForm(e)}
                    onKeyDown={(ev) => !offline && ev.key === 'Enter' && setForm(e)}>
                    <span className="exp-title">{who(e.paid_by)} paid {e.shares[0]?.traveller_id === myId ? 'you' : name(e.shares[0]?.traveller_id ?? '')}{e.is_private && <Icon name="lock" size={14} />}</span>
                    <span className="exp-amt">{formatMoney(e.amount, e.currency)}</span>
                    <span className="exp-sub">{fmtDay(e.spent_on)}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {tab === 'balances' && (
        <div className="ex-grid">
          <div>
          {myId && (
            <section className={`card spend mine ${mineOpen ? 'open' : ''}`}>
              <button type="button" className="mine-head" onClick={() => setMineOpen(!mineOpen)} aria-expanded={mineOpen}>
                <span>
                  <span className="spend-k">Your spending</span>
                  <span className="spend-v">{formatMoney(myShare, currency)}</span>
                  <span className="spend-note">Your share of everything you’re in{myPrivate > 0 ? `, including ${formatMoney(myPrivate, currency)} private` : ''}</span>
                </span>
                <Icon name={mineOpen ? 'up' : 'down'} size={18} />
              </button>
              <div className="mine-row"><span>You paid upfront</span><span className="amt">{formatMoney(myPaid, currency)}</span></div>
              {owedToMe.length > 0 && !mineOpen && (
                <div className="mine-row"><span>Still owed to you</span><span className="amt pos">{formatMoney(owedToMe.reduce((a, x) => a + x.amount, 0), currency, true)}</span></div>
              )}
              {mineOpen && (
                <div className="mine-detail">
                  <div className="mine-sec">
                    <h3>Still owed to you</h3>
                    {owedToMe.length === 0 ? <p className="muted small">No one owes you anything in {currency}</p> : owedToMe.map((x, i) => (
                      <div key={i} className="mine-line">
                        <span>{name(x.from)}{x.hasPrivate && <Icon name="lock" size={14} />}</span>
                        <span className="amt pos">{formatMoney(x.amount, currency, true)}</span>
                        {!offline && <button className="btn btn-sm" onClick={() => repay(x)}>Record</button>}
                      </div>
                    ))}
                  </div>
                  {iOwe.length > 0 && (
                    <div className="mine-sec">
                      <h3>You still owe</h3>
                      {iOwe.map((x, i) => (
                        <div key={i} className="mine-line">
                          <span>{name(x.to)}{x.hasPrivate && <Icon name="lock" size={14} />}</span>
                          <span className="amt">{formatMoney(x.amount, currency, true)}</span>
                          {!offline && <button className="btn btn-sm" onClick={() => repay(x)}>Record</button>}
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="mine-sec">
                    <h3>Money received</h3>
                    {received.length === 0 ? <p className="muted small">Nothing received yet</p> : received.map((e) => (
                      <div key={e.id} className="mine-line" role="button" tabIndex={0} onClick={offline ? undefined : () => setForm(e)}>
                        <span>{name(e.paid_by)} sent you<span className="when">{fmtDay(e.spent_on)}</span></span>
                        <span className="amt pos">{formatMoney(e.amount, currency)}</span>
                      </div>
                    ))}
                  </div>
                  {sent.length > 0 && (
                    <div className="mine-sec">
                      <h3>Money sent</h3>
                      {sent.map((e) => (
                        <div key={e.id} className="mine-line" role="button" tabIndex={0} onClick={offline ? undefined : () => setForm(e)}>
                          <span>You sent {name(e.shares[0]?.traveller_id ?? '')}<span className="when">{fmtDay(e.spent_on)}</span></span>
                          <span className="amt">{formatMoney(e.amount, currency)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="mine-sec">
                    <h3>Your spending, item by item</h3>
                    {myPersonal > 0 && <p className="muted small">Personal spending {formatMoney(myPersonal, currency)}</p>}
                    {myItems.length === 0 ? <p className="muted small">Nothing yet</p> : myItems.map((e) => (
                      <div key={e.id} className="mine-line item" role="button" tabIndex={0} onClick={offline ? undefined : () => setForm(e)}>
                        <span>
                          {e.description || 'Expense'}
                          <span className="when">{fmtDay(e.spent_on)} · {tag(e)}{e.paid_by === myId && !isPersonal(e) ? ' · you paid' : ''}</span>
                        </span>
                        <span className="amt">{formatMoney(myShareOf(e), currency)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="btn-row">
                    {!offline && <button className="btn btn-primary btn-sm" onClick={addPersonal}><Icon name="plus" size={16} />Add personal expense</button>}
                    <button className="btn btn-sm" onClick={download}>Download my spending</button>
                  </div>
                  <p className="muted small">Personal expenses are only visible to you and don’t affect anyone else’s balances. The download covers AUD and IDR.</p>
                </div>
              )}
            </section>
          )}
          <section className="card spend">
            <p className="spend-k">Group spend</p>
            <p className="spend-note">Spend is shared costs only. Balances below also count any private costs and payments you’re part of</p>
            <p className="spend-v">{formatMoney(total, currency)}</p>
            {payers.length > 0 && (
              <>
                <div className="paidbar" aria-hidden="true">
                  {payers.map(([id, v], i) => <span key={id} style={{ flex: v, background: shades[Math.min(i, 3)] }} />)}
                </div>
                <div className="legend">
                  {payers.map(([id, v], i) => <span key={id}><i style={{ background: shades[Math.min(i, 3)] }} />{name(id)} paid<b>{formatMoney(v, currency, true)}</b></span>)}
                </div>
              </>
            )}
            <div className="balances">
              {travellers.map((t) => {
                const v = net[currency][t.id] ?? 0;
                const owed = roundUpOwed(v, currency);
                return (
                  <div key={t.id} className="bal tappable" role="button" tabIndex={0} onClick={() => setPerson(t.id)}
                    onKeyDown={(ev) => ev.key === 'Enter' && setPerson(t.id)} aria-label={`${t.name}: details`}>
                    <span>{t.name}<Icon name="right" size={14} /></span>
                    <span className={`amt ${owed === 0 ? 'muted' : v > 0 ? 'pos' : 'neg'}`}>
                      {owed === 0 ? 'settled' : v > 0 ? `gets back ${formatMoney(owed, currency, true)}` : `owes ${formatMoney(owed, currency, true)}`}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          </div>
        <section className="section ledger-col">
          <div className="section-head"><h2 className="section-title">Who pays who</h2><span className="section-meta">Rounded up</span></div>
          {plan.length === 0 ? <p className="muted">Everyone’s square in {currency}</p> : (
            <div className="ledger">
              {plan.map((s) => (
                <div key={`${s.from}|${s.to}`} className={`owe tappable ${s.hasPrivate ? 'private' : ''}`} role="button" tabIndex={0} onClick={() => setPair({ s })}
                  onKeyDown={(ev) => ev.key === 'Enter' && setPair({ s })}>
                  <span className="who">{s.hasPrivate && <Icon name="lock" size={14} />}{name(s.from)}<span className="arrow">→</span>{name(s.to)}</span>
                  <span className="amt">{formatMoney(s.amount, s.currency, true)}</span>
                  {!offline && <button className="btn btn-sm" onClick={(ev) => { ev.stopPropagation(); repay(s); }}>Record</button>}
                </div>
              ))}
            </div>
          )}
          {plan.some((s) => s.hasPrivate) && <p className="ledger-note"><Icon name="lock" size={14} />Includes private costs, which only the people in them can see. Any payment between two people counts against their whole line.</p>}
        </section>
        </div>
      )}

      {history && myId && !form && (() => {
        const line = plan.find((x) => (x.from === history && x.to === myId) || (x.from === myId && x.to === history));
        return <PairSheet mode="history" s={line ?? { from: history, to: myId, amount: 0, currency }} list={expenses} name={name}
          onOpen={offline ? undefined : (e) => setForm(e)} onClose={() => setHistory(null)} />;
      })()}
      {pair && !form && (
        <PairSheet mode="owed" s={pair.s} list={expenses} name={name}
          onOpen={offline ? undefined : (e) => setForm(e)} onRecord={offline ? undefined : () => { repay(pair.s); setPair(null); }}
          onClose={() => setPair(null)} />
      )}
      {person && !form && !pair && (
        <PersonSheet id={person} currency={currency} shared={shared} priv={priv} plan={plan} name={name}
          onPair={(s) => setPair({ s })} onOpen={offline ? undefined : (e) => setForm(e)} onClose={() => setPerson(null)} />
      )}
      {form && <ExpenseForm initial={form} onClose={() => setForm(null)} />}
    </div>
  );
}

/**
 * Between two people. "owed" (from Who pays who): only what's still to pay, with payments taken off the oldest
 * costs first. "history" (from Payments): every expense and payment between them, paid or not.
 */
function PairSheet({ mode, s, list, name, onOpen, onRecord, onClose }: {
  mode: 'owed' | 'history'; s: Settlement; list: Expense[]; name: (id: string) => string;
  onOpen?: (e: Expense) => void; onRecord?: () => void; onClose: () => void;
}) {
  const { from, to, currency } = s;
  const shareOf = (e: Expense, id: string) => e.shares.find((x) => x.traveller_id === id)?.amount ?? 0;
  // +: "from" owes "to" this much more; −: "to" owes "from" (it reduces the line).
  const rows = list.filter((e) => e.currency === currency).flatMap((e) => {
    if (e.paid_by === to && shareOf(e, from) > 0) return [{ e, v: shareOf(e, from) }];
    if (e.paid_by === from && shareOf(e, to) > 0) return [{ e, v: -shareOf(e, to) }];
    return [];
  }).sort((a, b) => (a.e.spent_on < b.e.spent_on ? -1 : a.e.spent_on > b.e.spent_on ? 1 : 0));
  const owed = round(rows.filter((r) => r.v > 0).reduce((a, r) => a + r.v, 0), currency);
  const back = round(-rows.filter((r) => r.v < 0).reduce((a, r) => a + r.v, 0), currency);
  const net = round(owed - back, currency);
  const open = stillOwed(rows.map((r) => ({ item: r.e, v: r.v, day: r.e.spent_on })), currency);
  const label = (e: Expense) => (e.kind === 'repayment' ? `${name(e.paid_by)} paid ${name(e.shares[0]?.traveller_id ?? '')}` : e.description || 'Expense');
  const sub = (e: Expense) => e.kind === 'repayment'
    ? `Repayment · ${fmtDay(e.spent_on)}`
    : `Share of ${formatMoney(e.amount, currency)} · paid by ${name(e.paid_by)} · ${fmtDay(e.spent_on)}`;
  const lock = (e: Expense) => e.is_private && <Icon name="lock" size={14} />;
  const tap = (e: Expense) => (onOpen ? { role: 'button', tabIndex: 0, onClick: () => onOpen(e) } : {});

  if (mode === 'history') {
    return (
      <Sheet title={`${name(from)} & ${name(to)}`} onClose={onClose}>
        <p className="pair-total"><span className="amt">{s.amount > 0 ? formatMoney(s.amount, currency, true) : 'Settled'}</span>
          <span className="muted small">{s.amount > 0 ? `${name(from)} still ${name(from) === 'You' ? 'owe' : 'owes'} ${name(to)}` : `Nothing left to pay in ${currency}`}</span></p>
        <div className="pair-list">
          {rows.map(({ e, v }) => (
            <div key={e.id} className="pair-row" {...tap(e)}>
              <span className="pair-what"><span>{label(e)}{lock(e)}</span><span className="when">{sub(e)}</span></span>
              <span className={`amt ${v < 0 ? 'pos' : ''}`}>{v < 0 ? '−' : '+'}{formatMoney(Math.abs(v), currency)}</span>
            </div>
          ))}
        </div>
        <div className="pair-sum">
          <div><span>Owed to {name(to)}</span><span className="amt">{formatMoney(owed, currency)}</span></div>
          {back > 0 && <div><span>Paid back, or owed the other way</span><span className="amt">−{formatMoney(back, currency)}</span></div>}
          <div className="total"><span>Left</span><span className="amt">{formatMoney(Math.max(net, 0), currency)}</span></div>
        </div>
        <p className="muted small">Everything between {name(from) === 'You' ? 'you' : name(from)} and {name(to) === 'You' ? 'you' : name(to)}, shared and private, paid or not. Tap one to open it.</p>
      </Sheet>
    );
  }

  return (
    <Sheet title={`${name(from)} → ${name(to)}`} onClose={onClose}
      footer={<><span className="spacer" />{onRecord && <button className="btn btn-primary" onClick={onRecord}>Record a payment</button>}</>}>
      <p className="pair-total"><span className="amt">{formatMoney(s.amount, currency, true)}</span>
        <span className="muted small">{s.hasPrivate ? 'Includes private · ' : ''}Exact {formatMoney(net, currency)}, rounded up to pay</span></p>
      <div className="pair-list">
        {open.map(({ item: e, left, full }) => (
          <div key={e.id} className="pair-row" {...tap(e)}>
            <span className="pair-what"><span>{label(e)}{lock(e)}</span>
              <span className="when">{left < full ? `${formatMoney(left, currency)} of ${formatMoney(full, currency)} left · ` : ''}{sub(e)}</span></span>
            <span className="amt">{formatMoney(left, currency)}</span>
          </div>
        ))}
      </div>
      <div className="pair-sum"><div className="total"><span>Still to pay</span><span className="amt">{formatMoney(net, currency)}</span></div></div>
      <p className="muted small">Payments come off the oldest costs first, so what’s paid drops off this list. The full history is under Payments → History with.</p>
    </Sheet>
  );
}

/** One person's money in this currency: what they paid, their share, what's been paid back, and who owes whom. */
function PersonSheet({ id, currency, shared, priv, plan, name, onPair, onOpen, onClose }: {
  id: string; currency: Currency; shared: Expense[]; priv: Expense[]; plan: Settlement[]; name: (id: string) => string;
  onPair: (s: Settlement) => void; onOpen?: (e: Expense) => void; onClose: () => void;
}) {
  const list = shared.filter((e) => e.currency === currency);
  const exp = list.filter((e) => e.kind === 'expense');
  const shareOf = (e: Expense) => e.shares.find((x) => x.traveller_id === id)?.amount ?? 0;
  const paidUpfront = exp.filter((e) => e.paid_by === id).reduce((a, e) => a + e.amount, 0);
  const share = exp.reduce((a, e) => a + shareOf(e), 0);
  const sent = list.filter((e) => e.kind === 'repayment' && e.paid_by === id);
  const got = list.filter((e) => e.kind === 'repayment' && e.shares[0]?.traveller_id === id);
  const lines = plan.filter((s) => s.from === id || s.to === id);
  // Private expenses this device can see (the database only sends the ones you're part of): shown in the
  // lists with a lock, but left out of the totals above so the group figures match on everyone's phone.
  const mineToo = priv.filter((e) => e.currency === currency);
  const allExp = [...exp, ...mineToo.filter((e) => e.kind === 'expense')];
  const allSent = [...sent, ...mineToo.filter((e) => e.kind === 'repayment' && e.paid_by === id)];
  const allGot = [...got, ...mineToo.filter((e) => e.kind === 'repayment' && e.shares[0]?.traveller_id === id)];
  const items = allExp.filter((e) => shareOf(e) > 0 || e.paid_by === id).sort((a, b) => (a.spent_on < b.spent_on ? 1 : -1));
  const lock = (e: Expense) => e.is_private && <Icon name="lock" size={14} />;
  return (
    <Sheet title={name(id)} onClose={onClose}>
      <div className="pair-sum person">
        <div><span>Paid upfront for the group</span><span className="amt">{formatMoney(paidUpfront, currency)}</span></div>
        <div><span>Share of everything</span><span className="amt">{formatMoney(share, currency)}</span></div>
        <div><span>Paid back to others</span><span className="amt">{formatMoney(sent.reduce((a, e) => a + e.amount, 0), currency)}</span></div>
        <div><span>Received back</span><span className="amt">{formatMoney(got.reduce((a, e) => a + e.amount, 0), currency)}</span></div>
      </div>
      <h3 className="person-h">Still to settle</h3>
      {lines.length === 0 ? <p className="muted small">Nothing to settle in {currency}</p> : (
        <div className="pair-list">
          {lines.map((s) => (
            <div key={`${s.from}|${s.to}`} className="pair-row" role="button" tabIndex={0} onClick={() => onPair(s)}>
              <span className="pair-what"><span>{s.from === id ? `Pays ${name(s.to)}` : `Gets from ${name(s.from)}`}{s.hasPrivate && <Icon name="lock" size={14} />}</span></span>
              <span className={`amt ${s.to === id ? 'pos' : ''}`}>{formatMoney(s.amount, currency, true)}<Icon name="right" size={14} /></span>
            </div>
          ))}
        </div>
      )}
      <h3 className="person-h">Expenses they’re in</h3>
      <div className="pair-list">
        {items.length === 0 ? <p className="muted small">None yet</p> : items.map((e) => (
          <div key={e.id} className="pair-row" role={onOpen ? 'button' : undefined} tabIndex={onOpen ? 0 : undefined} onClick={onOpen ? () => onOpen(e) : undefined}>
            <span className="pair-what"><span>{e.description || 'Expense'}{lock(e)}</span><span className="when">{fmtDay(e.spent_on)}{e.paid_by === id ? ` · paid ${formatMoney(e.amount, currency)}` : ` · paid by ${name(e.paid_by)}`}</span></span>
            <span className="amt">{formatMoney(shareOf(e), currency)}</span>
          </div>
        ))}
      </div>
      {(allSent.length > 0 || allGot.length > 0) && (
        <>
          <h3 className="person-h">Repayments</h3>
          <div className="pair-list">
            {[...allSent, ...allGot].sort((a, b) => (a.spent_on < b.spent_on ? 1 : -1)).map((e) => (
              <div key={e.id} className="pair-row" role={onOpen ? 'button' : undefined} tabIndex={onOpen ? 0 : undefined} onClick={onOpen ? () => onOpen(e) : undefined}>
                <span className="pair-what"><span>{e.paid_by === id ? `Paid ${name(e.shares[0]?.traveller_id ?? '')}` : `Received from ${name(e.paid_by)}`}{lock(e)}</span><span className="when">{fmtDay(e.spent_on)}</span></span>
                <span className={`amt ${e.paid_by === id ? '' : 'pos'}`}>{formatMoney(e.amount, currency)}</span>
              </div>
            ))}
          </div>
        </>
      )}
      <p className="muted small">{mineToo.some((e) => (e.kind === 'expense' ? shareOf(e) > 0 || e.paid_by === id : e.paid_by === id || e.shares[0]?.traveller_id === id))
        ? 'Totals at the top are shared expenses only. Private ones (with a lock) are listed here only for the people in them.'
        : 'Shared expenses only. Private ones stay between the people in them.'}</p>
    </Sheet>
  );
}

function ExpenseForm({ initial, onClose }: { initial: Partial<Expense>; onClose: () => void }) {
  const { data, act, backend, me } = useTrip();
  const { travellers } = data;
  const isRepay = initial.kind === 'repayment';
  const mine = travellers.find((t) => t.user_id === me.id)?.id ?? travellers[0]?.id ?? '';
  const [desc, setDesc] = useState(initial.description ?? '');
  const [amount, setAmount] = useState(initial.amount != null ? String(initial.amount) : '');
  const [currency, setCurrency] = useState<Currency>(initial.currency ?? 'AUD');
  const [paidBy, setPaidBy] = useState(initial.paid_by ?? mine);
  const [date, setDate] = useState(initial.spent_on ?? todayISO());
  const [split, setSplit] = useState<'equal' | 'custom'>(initial.split_type ?? 'equal');
  const [included, setIncluded] = useState<string[]>(initial.shares?.map((s) => s.traveller_id) ?? travellers.map((t) => t.id));
  const [custom, setCustom] = useState<Record<string, string>>(
    Object.fromEntries((initial.shares ?? []).map((s) => [s.traveller_id, String(s.amount)])),
  );
  const [recipient, setRecipient] = useState(initial.shares?.[0]?.traveller_id ?? travellers.find((t) => t.id !== paidBy)?.id ?? '');
  const [isPrivate, setIsPrivate] = useState(initial.is_private ?? false);

  const amt = parseFloat(amount.replace(/,/g, ''));
  const valid = Number.isFinite(amt) && amt > 0;
  let shares: Share[] = [];
  let problem = '';
  if (isRepay) {
    shares = valid ? [{ traveller_id: recipient, amount: round(amt, currency) }] : [];
    if (recipient === paidBy) problem = 'Pick two different people.';
  } else if (split === 'equal') {
    shares = valid ? equalShares(amt, currency, included) : [];
    if (included.length === 0) problem = 'Pick at least one person.';
  } else {
    shares = travellers.map((t) => ({ traveller_id: t.id, amount: round(parseFloat(custom[t.id] || '0') || 0, currency) })).filter((s) => s.amount > 0);
    const diff = valid ? round(amt - sharesTotal(shares, currency), currency) : 0;
    if (valid && Math.abs(diff) >= 1 / unit(currency)) problem = diff > 0 ? `${formatMoney(diff, currency)} left to assign` : `${formatMoney(-diff, currency)} over the total`;
  }
  const canSave = valid && !problem && paidBy && shares.length > 0;
  const involvedNames = [...new Set([paidBy, ...shares.map((s) => s.traveller_id)])]
    .map((id) => travellers.find((t) => t.id === id)?.name).filter(Boolean).join(', ');

  const save = async () => {
    if (!canSave) return;
    const row = {
      ...(initial.id ? { id: initial.id } : {}), trip_id: data.trip.id, kind: isRepay ? 'repayment' : 'expense',
      description: isRepay ? 'Repayment' : desc.trim(), amount: round(amt, currency), currency, paid_by: paidBy,
      split_type: isRepay ? 'custom' : split, shares, spent_on: date,
      // Only sent when used, so saving still works before the database has the column.
      ...(isPrivate || initial.is_private ? { is_private: isPrivate } : {}),
    };
    if (await act(() => backend.save('expenses', row), initial.id ? 'Saved' : isRepay ? 'Repayment recorded' : 'Expense added')) onClose();
  };
  const remove = async () => {
    if (initial.id && confirm('Delete this entry?') && (await act(() => backend.remove('expenses', initial.id!), 'Deleted'))) onClose();
  };
  const toggle = (id: string) => setIncluded(included.includes(id) ? included.filter((x) => x !== id) : [...included, id]);

  return (
    <Sheet title={isRepay ? 'Record repayment' : initial.id ? 'Edit expense' : 'Add expense'} onClose={onClose}
      footer={<>
        {initial.id && <button className="btn btn-danger-ghost" onClick={remove}>Delete</button>}
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!canSave} onClick={save}>Save</button>
      </>}>
      {travellers.length < 2 && <p className="warn">Add your travel mates under Settings → Travellers first.</p>}
      {!isRepay && <Field label="What for?"><input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Villa deposit" autoFocus={!initial.id} /></Field>}
      <div className="row2">
        <Field label="Amount"><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" /></Field>
        <Field label="Currency" group><Segmented value={currency} onChange={setCurrency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} /></Field>
      </div>
      <div className="row2">
        <Field label={isRepay ? 'From' : 'Paid by'}>
          <select value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
            {travellers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        {isRepay ? (
          <Field label="To">
            <select value={recipient} onChange={(e) => setRecipient(e.target.value)}>
              {travellers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
        ) : <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
      </div>
      {!isRepay && (
        <>
          <Field label="Split" group><Segmented value={split} onChange={setSplit} options={[{ value: 'equal', label: 'Equally' }, { value: 'custom', label: 'Custom amounts' }]} /></Field>
          <ul className="split-list">
            {travellers.map((t) => {
              const share = shares.find((s) => s.traveller_id === t.id);
              return (
                <li key={t.id}>
                  {split === 'equal' ? (
                    <label className="check">
                      <input type="checkbox" checked={included.includes(t.id)} onChange={() => toggle(t.id)} />
                      <span>{t.name}</span>
                      <span className="muted">{share ? formatMoney(share.amount, currency) : '—'}</span>
                    </label>
                  ) : (
                    <label className="check">
                      <span>{t.name}</span>
                      <input className="amt-input" inputMode="decimal" value={custom[t.id] ?? ''} placeholder="0"
                        onChange={(e) => setCustom({ ...custom, [t.id]: e.target.value })} />
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <Field label="Who can see this" group hint={isPrivate
        ? `Only ${involvedNames || 'the people involved'} can see it. It isn’t added to the group spend`
        : 'Everyone in the trip. Counts toward the group spend'}>
        <Segmented value={isPrivate ? 'private' : 'everyone'} onChange={(v) => setIsPrivate(v === 'private')}
          options={[{ value: 'everyone', label: 'Everyone' }, { value: 'private', label: 'Only the people involved' }]} />
      </Field>
      {problem && <p className="warn">{problem}</p>}
    </Sheet>
  );
}
