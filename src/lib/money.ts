import type { Currency, Expense, Share, Traveller } from './types';

export const CURRENCIES: Currency[] = ['AUD', 'IDR'];

/** Smallest unit we split to: cents for AUD, whole rupiah for IDR. */
export function unit(c: Currency): number {
  return c === 'AUD' ? 100 : 1;
}

export function round(amount: number, c: Currency): number {
  return Math.round(amount * unit(c)) / unit(c);
}

export function formatMoney(amount: number, c: Currency, whole = false): string {
  if (c === 'IDR') return 'Rp ' + Math.round(amount).toLocaleString('id-ID');
  const d = whole ? 0 : 2;
  return 'A$' + amount.toLocaleString('en-AU', { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** Settle-up rounding step: whole dollars for AUD, Rp 1,000 for IDR. Anything smaller counts as settled. */
export function settleStep(c: Currency): number {
  return c === 'AUD' ? 1 : 1000;
}

/** Rounds an amount owed up to the next step, or 0 if it is less than one step. */
export function roundUpOwed(amount: number, c: Currency): number {
  const step = settleStep(c);
  const a = Math.abs(amount);
  return a < step ? 0 : Math.ceil(round(a, c) / step) * step;
}

/** Split evenly in whole units; leftover units go to the first people so shares always sum to the total. */
export function equalShares(amount: number, currency: Currency, travellerIds: string[]): Share[] {
  if (travellerIds.length === 0) return [];
  const u = unit(currency);
  const total = Math.round(amount * u);
  const base = Math.floor(total / travellerIds.length);
  let rest = total - base * travellerIds.length;
  return travellerIds.map((id) => {
    const extra = rest > 0 ? 1 : 0;
    rest -= extra;
    return { traveller_id: id, amount: (base + extra) / u };
  });
}

export function sharesTotal(shares: Share[], currency: Currency): number {
  return round(shares.reduce((s, x) => s + x.amount, 0), currency);
}

/** Net balance per traveller per currency: positive = is owed money, negative = owes. */
export function balances(expenses: Expense[], travellers: Traveller[]): Record<Currency, Record<string, number>> {
  const out: Record<Currency, Record<string, number>> = { AUD: {}, IDR: {} };
  for (const c of CURRENCIES) for (const t of travellers) out[c][t.id] = 0;
  for (const e of expenses) {
    const b = out[e.currency];
    b[e.paid_by] = (b[e.paid_by] ?? 0) + e.amount;
    for (const s of e.shares) b[s.traveller_id] = (b[s.traveller_id] ?? 0) - s.amount;
  }
  for (const c of CURRENCIES) for (const k of Object.keys(out[c])) out[c][k] = round(out[c][k], c);
  return out;
}

export interface Settlement {
  from: string;
  to: string;
  amount: number;
  currency: Currency;
  /** Some of what's between these two people is private (only they can see it). */
  hasPrivate?: boolean;
}

/** Expenses and repayments that count between two people (one paid, the other has a share or received it). */
export function betweenPair(expenses: Expense[], a: string, b: string, currency: Currency): Expense[] {
  return expenses.filter((e) => e.currency === currency && (
    (e.paid_by === a && e.shares.some((s) => s.traveller_id === b && s.amount > 0)) ||
    (e.paid_by === b && e.shares.some((s) => s.traveller_id === a && s.amount > 0))));
}

/**
 * Who pays whom: everyone pays back the person who paid for each expense, and the only netting is
 * between the same two people (if A owes B and B owes A, just the difference is paid).
 * Repayments count as money the payer gave the recipient, so they reduce what the payer owes.
 * Shared and private money between the same two people is one line: a payment clears either.
 */
export function settleUp(expenses: Expense[], currency: Currency): Settlement[] {
  const owed = new Map<string, number>(); // "debtor|creditor" -> amount
  const add = (from: string, to: string, amt: number) => owed.set(`${from}|${to}`, (owed.get(`${from}|${to}`) ?? 0) + amt);
  for (const e of expenses) {
    if (e.currency !== currency) continue;
    for (const s of e.shares) if (s.traveller_id !== e.paid_by) add(s.traveller_id, e.paid_by, s.amount);
  }
  const eps = 0.5 / unit(currency);
  const out: Settlement[] = [];
  const seen = new Set<string>();
  for (const key of owed.keys()) {
    const [a, b] = key.split('|');
    const pair = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    const net = round((owed.get(`${a}|${b}`) ?? 0) - (owed.get(`${b}|${a}`) ?? 0), currency);
    const amount = roundUpOwed(net, currency); // whole dollars / Rp 1,000, rounded up; tiny leftovers count as settled
    const flag = betweenPair(expenses, a, b, currency).some((e) => e.is_private) ? { hasPrivate: true } : {};
    if (amount > 0 && net > eps) out.push({ from: a, to: b, amount, currency, ...flag });
    else if (amount > 0 && net < -eps) out.push({ from: b, to: a, amount, currency, ...flag });
  }
  return out;
}

/**
 * What's still owed on a line, item by item. Payments (and anything owed the other way) go against the oldest
 * costs first, so fully paid items drop off and the one being paid shows what's left of it.
 * `items` are signed: + is a cost owed, − is a payment or credit. Returns the costs with something left.
 */
export function stillOwed<T>(items: Array<{ item: T; v: number; day: string }>, c: Currency): Array<{ item: T; left: number; full: number }> {
  let credit = items.filter((x) => x.v < 0).reduce((a, x) => a - x.v, 0);
  const out: Array<{ item: T; left: number; full: number }> = [];
  for (const x of items.filter((y) => y.v > 0).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))) {
    const used = Math.min(credit, x.v);
    credit = round(credit - used, c);
    const left = round(x.v - used, c);
    if (left >= 1 / unit(c)) out.push({ item: x.item, left, full: x.v });
  }
  return out;
}
