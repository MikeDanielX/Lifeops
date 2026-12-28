import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, addMonths, diffDays, isValidDay, monthRange, toDay, weekStart } from '../src/core/utils/dates.js';

test('aritmética de días sin saltos por cambio de hora', () => {
  assert.equal(diffDays('2027-03-27', '2027-03-29'), 2);
  assert.equal(addDays('2027-10-30', 2), '2027-11-01');
  assert.equal(toDay(new Date(2027, 0, 5, 23, 59)), '2027-01-05');
});
test('meses y semanas', () => {
  assert.equal(addMonths('2027-01', -1), '2026-12');
  assert.deepEqual(monthRange('2028-02'), { from: '2028-02-01', to: '2028-02-29' });
  assert.equal(weekStart('2027-01-03'), '2026-12-28');
  assert.equal(weekStart('2027-01-04'), '2027-01-04');
});
test('valida fechas reales', () => {
  assert.ok(isValidDay('2028-02-29'));
  assert.ok(!isValidDay('2027-02-29'));
});
