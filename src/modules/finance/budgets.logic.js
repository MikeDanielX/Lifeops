// Totales, presupuestos, métricas y alertas de Finanzas. Sin chrome.* ni DOM.
import { addMonths, daysSince, inRange, monthOf, monthRange, toDay } from '../../core/utils/dates.js';
import { formatMoney } from '../../core/utils/money.js';

const kindMap = (state) => new Map(state['finance.categories'].map((c) => [c.id, c.kind]));

/**
 * Aporta { income, spent } de un movimiento, o null si no cuenta (excluido o
 * transferencia). Una devolución en una categoría de gasto resta gasto.
 */
function split(tx, kinds) {
  const kind = kinds.get(tx.categoryId);
  if (tx.excluded || kind === 'transfer') return null;
  const isIncome = kind ? kind === 'income' : tx.amountCents > 0;
  return isIncome ? { income: tx.amountCents, spent: 0 } : { income: 0, spent: -tx.amountCents };
}

export function totals(state, range, { currency, accountId, categoryId } = {}) {
  const kinds = kindMap(state);
  const out = { income: 0, spent: 0 };
  for (const tx of state['finance.transactions']) {
    if (!inRange(tx.date, range) || (currency && tx.currency !== currency)) continue;
    if ((accountId && tx.accountId !== accountId) || (categoryId && tx.categoryId !== categoryId)) continue;
    const part = split(tx, kinds);
    if (!part) continue;
    out.income += part.income;
    out.spent += part.spent;
  }
  return { ...out, savings: out.income - out.spent, savingsRate: out.income > 0 ? (out.income - out.spent) / out.income : null };
}

/** Monedas con movimientos; la base siempre va primero. */
export function currencies(state) {
  const base = state.settings.baseCurrency;
  return [base, ...new Set(state['finance.transactions'].map((t) => t.currency).filter((c) => c !== base))];
}

/** [{ categoryId, spent }] de mayor a menor. `categoryId` null = sin categoría. */
export function spentByCategory(state, range, currency) {
  const kinds = kindMap(state);
  const sums = new Map();
  for (const tx of state['finance.transactions']) {
    if (tx.currency !== currency || !inRange(tx.date, range)) continue;
    const part = split(tx, kinds);
    if (!part?.spent) continue;
    const id = kinds.has(tx.categoryId) ? tx.categoryId : null;
    sums.set(id, (sums.get(id) ?? 0) + part.spent);
  }
  return [...sums].map(([categoryId, spent]) => ({ categoryId, spent })).filter((x) => x.spent > 0).sort((a, b) => b.spent - a.spent);
}

export const monthlySeries = (state, month, currency, n = 12) =>
  Array.from({ length: n }, (_, i) => {
    const m = addMonths(month, i - n + 1);
    return { month: m, ...totals(state, monthRange(m), { currency }) };
  });

/** Presupuestos del mes, siempre en la moneda base. */
export function budgetStatus(state, month) {
  const currency = state.settings.baseCurrency;
  return state['finance.budgets'].map((b) => {
    const { spent } = totals(state, monthRange(month), { currency, categoryId: b.categoryId });
    const usage = b.monthlyLimitCents > 0 ? spent / b.monthlyLimitCents : spent > 0 ? Infinity : 0;
    const warnAt = Math.min(...(b.alertAt?.length ? b.alertAt : [0.8]));
    return { ...b, spent, usage, level: usage > 1 ? 'over' : usage >= warnAt ? 'warn' : 'ok' };
  });
}

export const uncategorized = (state) => state['finance.transactions'].filter((t) => !t.categoryId && !t.excluded);

const money = (id, label, params, pick) => ({
  id,
  label,
  unit: '€',
  module: 'finance',
  params,
  isMoney: true,
  compute: (state, range, p) => pick(totals(state, range, { ...p, currency: state.settings.baseCurrency })) / 100,
});

export const metrics = [
  money('finance.savings', 'Ahorro (ingresos − gastos)', ['accountId'], (t) => t.savings),
  money('finance.income', 'Ingresos', ['categoryId'], (t) => t.income),
  money('finance.spent', 'Gastos', ['categoryId'], (t) => t.spent),
];

export function getAlerts(state, now) {
  const month = monthOf(toDay(now));
  const currency = state.settings.baseCurrency;
  const names = new Map(state['finance.categories'].map((c) => [c.id, c.name]));
  const alerts = [];
  const add = (id, severity, title, detail, link) => alerts.push({ id, module: 'finance', severity, title, detail, link });

  for (const b of budgetStatus(state, month)) {
    if (b.level === 'ok') continue;
    const over = b.level === 'over';
    add(
      `finance.${over ? 'budgetOver' : 'budget80'}.${b.categoryId}.${month}`,
      over ? 'critical' : 'warning',
      over ? `Presupuesto superado: ${names.get(b.categoryId) ?? '?'}` : `Presupuesto al ${Math.floor(b.usage * 100)} %: ${names.get(b.categoryId) ?? '?'}`,
      `${formatMoney(b.spent, currency)} de ${formatMoney(b.monthlyLimitCents, currency)}`,
      '#/finance/summary',
    );
  }
  const pending = uncategorized(state).length;
  if (pending) add(`finance.uncategorized.${month}`, 'info', `${pending} ${pending === 1 ? 'movimiento' : 'movimientos'} sin categoría`, 'Asígnales una o crea reglas', '#/finance/transactions/uncategorized');

  const last = state['finance.imports'].map((i) => i.at).sort().at(-1);
  if (last && daysSince(last, now) > 30) add(`finance.import.${last}`, 'info', 'Sube el CSV del mes', `La última importación es de hace ${daysSince(last, now)} días`, '#/finance/import');
  return alerts;
}
