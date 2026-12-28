import assert from 'node:assert/strict';
import test from 'node:test';
import { applyRules, matches, validateRule } from '../src/modules/finance/rules.logic.js';
import { tx } from './helpers.js';

const rule = (f) => ({ id: 'r', priority: 10, field: 'description', match: 'contains', value: 'spotify', amountMinCents: null, amountMaxCents: null, accountId: null, set: { categoryId: 'c1', merchant: null, excluded: false }, ...f });
const spotify = tx({ description: 'SPOTIFY AB', merchant: 'spotify ab', amountCents: -1099 });

test('gana la prioridad más baja, sea cual sea el orden', () => {
  const rules = [rule({ id: 'b', priority: 20, set: { categoryId: 'c2' } }), rule({ id: 'a', priority: 5 })];
  const out = applyRules(spotify, rules);
  assert.equal(out.categoryId, 'c1');
  assert.equal(out.ruleId, 'a');
  assert.equal(out.categorySource, 'rule');
});
test('tipos de coincidencia', () => {
  assert.ok(matches(rule({ match: 'equals', value: 'spotify ab' }), spotify));
  assert.ok(!matches(rule({ match: 'equals' }), spotify));
  assert.ok(matches(rule({ match: 'startsWith' }), spotify));
  assert.ok(matches(rule({ match: 'regex', value: '^spot.*ab$' }), spotify));
  assert.ok(!matches(rule({ match: 'regex', value: '(' }), spotify));
  assert.ok(!matches(rule({ value: ' ' }), spotify));
});
test('rango de importe y cuenta', () => {
  assert.ok(matches(rule({ amountMinCents: 1000, amountMaxCents: 1100 }), spotify));
  assert.ok(!matches(rule({ amountMinCents: 1100 }), spotify));
  assert.ok(!matches(rule({ accountId: 'otra' }), spotify));
});
test('no pisa lo manual y sabe excluir', () => {
  const manual = { ...spotify, categoryId: 'x', categorySource: 'manual' };
  assert.equal(applyRules(manual, [rule()]), manual);
  assert.equal(applyRules(spotify, [rule({ set: { categoryId: null, excluded: true } })]).excluded, true);
});
test('validación', () => {
  assert.equal(validateRule(rule()).length, 0);
  assert.equal(validateRule(rule({ match: 'regex', value: '(' })).length, 1);
});
