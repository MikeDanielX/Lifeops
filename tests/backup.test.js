import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildBackup, mergeData, readBackup } from '../src/core/backup.js';
import { makeState, tx } from './helpers.js';

test('exportar e importar recupera todo salvo secrets', async () => {
  const state = await makeState({ secrets: { githubToken: 'ghp_x' }, goals: [{ id: 'g1' }], 'finance.transactions': [tx({ id: 't1', date: '2027-01-01', amountCents: -1 })], 'github.repoMeta': { 'a/b': { state: 'active' } } });
  const text = JSON.stringify(buildBackup(state));
  assert.ok(!text.includes('ghp_x'));
  const { secrets, ...rest } = state;
  assert.deepEqual(await readBackup(text), rest);
});
test('rechaza archivos ajenos, dañados o más nuevos', async () => {
  const good = buildBackup(await makeState());
  for (const bad of ['x', '{}', { ...good, app: 'otra' }, { ...good, schemaVersion: 99 }, { ...good, data: { ...good.data, goals: {} } }, { ...good, data: { ...good.data, jobs: [null] } }]) {
    await assert.rejects(readBackup(typeof bad === 'string' ? bad : JSON.stringify(bad)));
  }
});
test('fusionar: gana el más reciente', async () => {
  const mine = await makeState({ goals: [{ id: 'a', v: 1, updatedAt: '2027-01-02' }, { id: 'b', v: 1, updatedAt: '2027-01-01' }] });
  const theirs = await makeState({ goals: [{ id: 'a', v: 2, updatedAt: '2027-01-01' }, { id: 'b', v: 2, updatedAt: '2027-01-03' }, { id: 'c', v: 2 }] });
  assert.deepEqual(mergeData(mine, theirs).goals.map((g) => [g.id, g.v]), [['a', 1], ['b', 2], ['c', 2]]);
});
test('el backup de ejemplo es válido', async () => {
  const data = await readBackup(readFileSync(new URL('fixtures/backup-example.json', import.meta.url), 'utf8'));
  assert.ok(data.goals.length > 0);
});
