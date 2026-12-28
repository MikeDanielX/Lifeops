import assert from 'node:assert/strict';
import test from 'node:test';
import { centsToInput, parseAmount } from '../src/core/utils/money.js';

test('parsea los formatos habituales', () => {
  const cases = { '1.234,56': 123456, '1,234.56': 123456, '-12,50': -1250, '12,50-': -1250, '(12.50)': -1250, 0: 0, '1.234': 123400, '1.234.567,8': 123456780, '12,5': 1250, '0,125': 13, '−3,10 €': -310, '1 234,56 EUR': 123456, '+7': 700, ',50': 50 };
  for (const [text, cents] of Object.entries(cases)) assert.equal(parseAmount(text), cents, text);
});

test('respeta el separador decimal del perfil', () => {
  assert.equal(parseAmount('1.234', '.'), 123);
  assert.equal(parseAmount('1.234', ','), 123400);
  assert.equal(parseAmount('1,234', '.'), 123400);
});

test('no devuelve -0', () => assert.ok(Object.is(parseAmount('-0,00'), 0)));

test('rechaza vacíos y basura', () => {
  for (const bad of ['', '   ', null, 'abc', '1,2,3', '--5', '-5-', '.', '12a']) assert.throws(() => parseAmount(bad), undefined, String(bad));
  assert.throws(() => parseAmount('12,34', '.'));
});

test('ida y vuelta con el formulario', () => assert.equal(parseAmount(centsToInput(-123456)), -123456));
