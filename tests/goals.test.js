import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate, evaluateGoal, getAlerts, habitStats } from '../src/modules/goals/goals.logic.js';
import { changeStatus, newJob } from '../src/modules/jobs/jobs.logic.js';
import { makeState } from './helpers.js';

const goal = (f) => ({ id: 'g', title: 'x', type: 'number', direction: 'increase', startValue: 0, targetValue: 100, currentValue: null, startDate: '2027-01-01', dueDate: '2027-01-11', status: 'active', checkins: [], milestones: [], ...f });
const at = (value) => [{ date: '2027-01-02', value }];

test('increase: ritmo, proyección y estado', () => {
  const ev = evaluateGoal(goal({ checkins: at(50) }), { today: '2027-01-06' });
  assert.equal(ev.progress, 0.5);
  assert.equal(ev.expected, 0.5);
  assert.equal(ev.rate, 10);
  assert.equal(ev.projected, '2027-01-11');
  assert.equal(ev.state, 'onTrack');
  assert.equal(evaluateGoal(goal({ checkins: at(46) }), { today: '2027-01-06' }).state, 'onTrack');
  assert.equal(evaluateGoal(goal({ checkins: at(40) }), { today: '2027-01-06' }).state, 'behind');
  assert.equal(evaluateGoal(goal({ checkins: at(100) }), { today: '2027-01-06' }).state, 'done');
});
test('decrease', () => {
  const g = goal({ direction: 'decrease', startValue: 85, targetValue: 75, checkins: at(80) });
  const ev = evaluateGoal(g, { today: '2027-01-06' });
  assert.equal(ev.progress, 0.5);
  assert.equal(ev.projected, '2027-01-11');
  assert.equal(evaluateGoal({ ...g, checkins: at(88) }, { today: '2027-01-06' }).projected, null);
});
test('limit', () => {
  const run = (v, today) => evaluateGoal(goal({ direction: 'limit', checkins: at(v) }), { today }).state;
  assert.equal(run(40, '2027-01-06'), 'ok');
  assert.equal(run(60, '2027-01-06'), 'risk');
  assert.equal(run(101, '2027-01-06'), 'over');
  assert.equal(run(90, '2027-02-01'), 'ended');
});
test('casos borde', () => {
  const first = evaluateGoal(goal({}), { today: '2027-01-01' });
  assert.equal(first.rate, null);
  assert.equal(first.projected, null);
  assert.equal(first.state, 'onTrack');
  assert.equal(evaluateGoal(goal({}), { today: '2027-01-06' }).projected, null); // rate = 0
  const open = evaluateGoal(goal({ dueDate: null, checkins: at(50) }), { today: '2027-01-06' });
  assert.deepEqual([open.progress, open.projected, open.state], [0.5, null, 'active']);
  assert.equal(evaluateGoal(goal({ checkins: at(50) }), { today: '2027-01-12' }).state, 'overdue');
  assert.equal(evaluateGoal(goal({ startValue: 5, targetValue: 5, checkins: at(5) }), { today: '2027-01-02' }).progress, 1);
  assert.equal(evaluateGoal(goal({ startValue: 5, targetValue: 5, checkins: at(4) }), { today: '2027-01-02' }).progress, 0);
});
test('hábito: racha y semana en curso', () => {
  const days = ['2026-12-21', '2026-12-22', '2026-12-28', '2026-12-30', '2027-01-05'];
  const g = goal({ type: 'habit', habit: { timesPerPeriod: 2, period: 'week' }, checkins: days.map((date) => ({ date, value: 1 })) });
  const stats = habitStats(g, '2027-01-06');
  assert.deepEqual([stats.done, stats.streak, stats.daysLeft], [1, 2, 5]);
  assert.equal(habitStats({ ...g, checkins: [...g.checkins, { date: '2027-01-06', value: 1 }] }, '2027-01-06').streak, 3);
});
test('hábito: por detrás solo en periodos completos', () => {
  const g = goal({ type: 'habit', dueDate: null, habit: { timesPerPeriod: 3, period: 'week' } });
  assert.equal(evaluateGoal(g, { today: '2027-01-10' }).state, 'behind');
  assert.equal(evaluateGoal(g, { today: '2027-01-03' }).state, 'active'); // empezó a mitad de semana
  assert.equal(evaluateGoal(g, { today: '2026-12-27' }).state, 'active'); // aún no ha empezado
});
test('check: hitos', () => {
  const g = goal({ type: 'check', milestones: [{ done: true }, { done: false }] });
  assert.equal(evaluateGoal(g, { today: '2027-01-06' }).progress, 0.5);
  assert.equal(evaluateGoal({ ...g, status: 'done' }, { today: '2027-01-06' }).state, 'done');
});
test('linked: sube al mover una candidatura a aplicada', async () => {
  const g = goal({ type: 'linked', targetValue: 2, metric: { id: 'jobs.applied', params: {} } });
  const job = newJob({ company: 'Acme', role: 'Dev' }, { id: 'j', at: '2027-01-02T10:00:00Z' });
  const now = new Date('2027-01-06T12:00:00');
  assert.equal(evaluate(g, await makeState({ jobs: [job] }), now).current, 0);
  const applied = changeStatus(job, 'applied', '2027-01-05T10:00:00Z');
  assert.equal(evaluate(g, await makeState({ jobs: [applied] }), now).current, 1);
  assert.equal(evaluate(g, await makeState({ jobs: [changeStatus(applied, 'saved')] }), now).current, 0);
});
test('alertas', async () => {
  const ids = async (g, now) => getAlerts(await makeState({ goals: [g] }), new Date(now)).map((a) => a.id);
  assert.deepEqual(await ids(goal({}), '2027-01-10T12:00:00'), ['goals.behind.g']);
  assert.deepEqual(await ids(goal({}), '2027-01-12T12:00:00'), ['goals.overdue.g.2027-01-11']);
  assert.deepEqual(await ids(goal({ status: 'paused' }), '2027-01-12T12:00:00'), []);
});
