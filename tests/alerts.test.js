import assert from 'node:assert/strict';
import test from 'node:test';
import { backupAlerts, collectAlerts, computeAlerts, dismiss, pruneAlertState, snooze, visibleAlerts } from '../src/core/alerts.js';
import { newJob } from '../src/modules/jobs/jobs.logic.js';
import { makeState } from './helpers.js';

const now = new Date('2027-01-20T12:00:00Z');
const a = (id, severity, dueAt) => ({ id, severity, dueAt });
const empty = { dismissed: {}, snoozed: {}, notified: [], lastSeen: {} };

test('ordena por severidad y después por fecha', () => {
  const { list, counts } = visibleAlerts([a('i', 'info'), a('w2', 'warning'), a('w1', 'warning', '2027-01-01'), a('c', 'critical')], empty, now);
  assert.deepEqual(list.map((x) => x.id), ['c', 'w1', 'w2', 'i']);
  assert.deepEqual(counts, { critical: 1, warning: 2, info: 1 });
});
test('descartadas y aplazadas', () => {
  const st = snooze(dismiss(empty, 'x'), 'y', 1, now);
  const show = (when) => visibleAlerts([a('x', 'info'), a('y', 'info')], st, when).list.map((x) => x.id);
  assert.deepEqual(show(now), []);
  assert.deepEqual(show(new Date('2027-01-21T12:00:01Z')), ['y']);
});
test('ids estables entre cálculos', async () => {
  const state = await makeState({ jobs: [newJob({ status: 'applied' }, { id: 'j', at: '2027-01-10T10:00:00Z' })] });
  const ids = (d) => collectAlerts(state, new Date(d)).map((x) => x.id);
  assert.deepEqual(ids('2027-01-20T12:00:00Z'), ['jobs.followup.j']);
  assert.deepEqual(ids('2027-01-21T12:00:00Z'), ['jobs.followup.j']);
  assert.equal(computeAlerts(state, now).counts.warning, 1);
});
test('limpieza a los 30 días sin aparecer, sin escrituras de más', () => {
  const st = pruneAlertState(dismiss(empty, 'x'), ['x'], now);
  assert.equal(st.lastSeen.x, '2027-01-20');
  assert.equal(pruneAlertState(st, ['x'], now), undefined);
  assert.equal(pruneAlertState(st, [], new Date('2027-02-10T12:00:00Z')), undefined);
  assert.deepEqual(pruneAlertState(st, [], new Date('2027-02-25T12:00:00Z')).dismissed, {});
});
test('recordatorio de backup', async () => {
  const state = await makeState();
  assert.equal(backupAlerts(state, now, state.settings).length, 0);
  assert.equal(backupAlerts(state, new Date('2027-02-15T12:00:00Z'), state.settings).length, 1);
});
