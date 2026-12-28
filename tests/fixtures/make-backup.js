// Regenera backup-example.json (datos ficticios): node tests/fixtures/make-backup.js
import { writeFileSync } from 'node:fs';
import { buildBackup } from '../../src/core/backup.js';
import { addDays, addMonths } from '../../src/core/utils/dates.js';
import { changeStatus, newJob } from '../../src/modules/jobs/jobs.logic.js';
import { makeState } from '../helpers.js';

const TODAY = '2027-01-20';
const iso = (daysAgo) => `${addDays(TODAY, -daysAgo)}T10:00:00.000Z`;
const stamp = { createdAt: iso(30), updatedAt: iso(1) };
const goal = (f) => ({ description: '', area: '', unit: '', direction: 'increase', startValue: 0, targetValue: null, currentValue: null, metric: null, habit: null, startDate: '2027-01-01', dueDate: null, status: 'active', checkins: [], milestones: [], ...stamp, ...f });
const job = (id, company, role, source, savedAgo, steps = []) => ({
  ...steps.reduce((j, [status, ago]) => changeStatus(j, status, iso(ago)), newJob({ company, role, source, url: `https://example.com/jobs/${id}`, location: 'Dublin' }, { id, at: iso(savedAgo) })),
  ...stamp,
});

const transactions = [];
const spend = [['c_vivienda', 'Alquiler', 80000, 1], ['c_supermercado', 'Mercadona', 6200, 6], ['c_supermercado', 'Lidl', 4100, 14], ['c_restaurantes', 'Bar La Esquina', 2350, 9], ['c_transporte', 'Metro', 4000, 2], ['c_suscripciones', 'Spotify', 1099, 3], ['c_ocio', 'Cine', 1850, 16], ['c_salud', 'Farmacia', 1240, 11], [null, 'Bizum recibido', -2000, 12]];
for (let i = 11; i >= 0; i--) {
  const month = addMonths('2027-01', -i);
  const add = (description, categoryId, amountCents, day) =>
    transactions.push({ id: `t_demo_${transactions.length}`, accountId: 'a_demo', date: `${month}-${String(day).padStart(2, '0')}`, amountCents, currency: 'EUR', description, merchant: description.toLowerCase(), categoryId, categorySource: categoryId ? 'manual' : null, ruleId: null, importId: null, excluded: false, notes: '', tags: [], ...stamp });
  add('Nómina ACME', 'c_nomina', 210000, 1);
  spend.forEach(([categoryId, name, cents, day], n) => add(name, categoryId, -Math.round(cents * (categoryId === 'c_vivienda' ? 1 : 1 + ((i * 7 + n * 3) % 5) / 10)), day));
}

const state = await makeState({
  goals: [
    goal({ id: 'g_demo1', title: 'Aplicar a 20 empleos en enero', area: 'empleo', type: 'linked', unit: 'candidaturas', targetValue: 20, metric: { id: 'jobs.applied', params: {} }, dueDate: '2027-01-31' }),
    goal({ id: 'g_demo2', title: 'Leer 12 libros', area: 'personal', type: 'number', unit: 'libros', targetValue: 12, dueDate: '2027-12-31', checkins: [{ date: '2027-01-10', value: 1, note: '' }] }),
    goal({ id: 'g_demo3', title: 'Gym 3 veces por semana', area: 'salud', type: 'habit', habit: { timesPerPeriod: 3, period: 'week' }, checkins: ['2027-01-11', '2027-01-13', '2027-01-15', '2027-01-18'].map((date) => ({ date, value: 1, note: '' })) }),
    goal({ id: 'g_demo4', title: 'Sacar el carnet de conducir', area: 'personal', type: 'check', dueDate: '2027-06-30', milestones: [{ id: 'm_1', title: 'Teórico', done: true }, { id: 'm_2', title: 'Práctico', done: false }] }),
  ],
  jobs: [
    job('j_demo1', 'Acme', 'Platform Engineer', 'linkedin', 12, [['applied', 9]]),
    job('j_demo2', 'Globex', 'SRE', 'indeed', 15, [['applied', 14], ['screening', 8], ['interview', 3]]),
    job('j_demo3', 'Initech', 'Salesforce Developer', 'linkedin', 7),
    job('j_demo4', 'Umbrella', 'DevOps Engineer', 'empresa', 18, [['applied', 17], ['rejected', 10]]),
  ],
  'finance.accounts': [{ id: 'a_demo', name: 'Cuenta demo', currency: 'EUR', type: 'checking', ...stamp }],
  'finance.transactions': transactions,
  'finance.budgets': [{ categoryId: 'c_supermercado', monthlyLimitCents: 12000, alertAt: [0.8, 1] }, { categoryId: 'c_ocio', monthlyLimitCents: 15000, alertAt: [0.8, 1] }],
});
writeFileSync(new URL('backup-example.json', import.meta.url), `${JSON.stringify(buildBackup(state, new Date(`${TODAY}T12:00:00Z`)), null, 1)}\n`);
