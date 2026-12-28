import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetStatus, getAlerts, spentByCategory, totals } from '../src/modules/finance/budgets.logic.js';
import { makeState, tx } from './helpers.js';

const jan = { from: '2027-01-01', to: '2027-01-31' };
const transactions = [
  tx({ date: '2027-01-02', amountCents: 200000, categoryId: 'c_nomina' }),
  tx({ date: '2027-01-03', amountCents: -10000, categoryId: 'c_ocio' }),
  tx({ date: '2027-01-04', amountCents: 2000, categoryId: 'c_ocio' }), // devolución
  tx({ date: '2027-01-05', amountCents: -50000, categoryId: 'c_transferencia' }),
  tx({ date: '2027-01-06', amountCents: -7000, excluded: true }),
  tx({ date: '2027-01-07', amountCents: -1000 }),
  tx({ date: '2027-01-08', amountCents: -9999, currency: 'USD', categoryId: 'c_ocio' }),
  tx({ date: '2027-02-01', amountCents: -500, categoryId: 'c_ocio' }),
];

test('totales por moneda sin transferencias ni excluidos', async () => {
  const state = await makeState({ 'finance.transactions': transactions });
  const t = totals(state, jan, { currency: 'EUR' });
  assert.deepEqual([t.income, t.spent, t.savings], [200000, 9000, 191000]);
  assert.deepEqual(spentByCategory(state, jan, 'EUR'), [{ categoryId: 'c_ocio', spent: 8000 }, { categoryId: null, spent: 1000 }]);
});

test('presupuestos y sus alertas', async () => {
  const now = new Date('2027-01-20T12:00:00');
  const at = async (limit) => {
    const state = await makeState({ 'finance.transactions': transactions, 'finance.budgets': [{ categoryId: 'c_ocio', monthlyLimitCents: limit, alertAt: [0.8, 1] }] });
    return { level: budgetStatus(state, '2027-01')[0].level, ids: getAlerts(state, now).map((a) => `${a.severity}:${a.id}`) };
  };
  assert.equal((await at(20000)).level, 'ok');
  assert.ok((await at(10000)).ids.includes('warning:finance.budget80.c_ocio.2027-01'));
  assert.ok((await at(5000)).ids.includes('critical:finance.budgetOver.c_ocio.2027-01'));
});
