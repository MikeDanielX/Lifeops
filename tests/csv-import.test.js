import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { addTransactions, buildPreview, decode, detectProfile, guessDateFormat, normalizeMerchant, normalizeRows, parseCsv, parseDate, undoImport } from '../src/modules/finance/csv-import.logic.js';
import { Papa } from './helpers.js';

const load = (name) => decode(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));
const revolut = {
  id: 'bp_revolut', name: 'Revolut', accountId: 'a_rev', delimiter: 'auto', skipRows: 0,
  headerSignature: ['Type', 'Product', 'Started Date', 'Completed Date', 'Description', 'Amount', 'Fee', 'Currency', 'State', 'Balance'],
  columns: { date: 'Completed Date', description: 'Description', amount: 'Amount', fee: 'Fee', currency: 'Currency' },
  amountMode: 'single', debitColumn: null, creditColumn: null, dateFormat: 'YYYY-MM-DD HH:mm:ss', decimalSeparator: '.', invertSign: false,
  rowFilter: { column: 'State', equals: 'COMPLETED' },
};
const spanish = { ...revolut, headerSignature: null, columns: { date: 'Fecha', description: 'Concepto', amount: 'Importe' }, dateFormat: 'DD/MM/YYYY', decimalSeparator: ',', rowFilter: null };
const preview = (existingIds = [], rules = []) => {
  const { items } = normalizeRows(parseCsv(load('comma.csv').text, revolut, Papa), revolut);
  return buildPreview(items, { accountId: 'a_rev', existingIds, rules });
};

test('coma, filtro de filas, comisión e importes con miles', () => {
  const { items, filtered } = normalizeRows(parseCsv(load('comma.csv').text, revolut, Papa), revolut);
  assert.equal(filtered, 1);
  assert.deepEqual(items.map((i) => i.amountCents), [-1099, -250, -250, -5100, 200000]);
  assert.equal(items[0].date, '2027-01-03');
  assert.equal(items[0].merchant, 'spotify');
});

test('punto y coma, BOM, comillas y errores por fila', () => {
  const parsed = parseCsv(load('semicolon-bom.csv').text, spanish, Papa);
  assert.deepEqual(parsed.header, ['Fecha', 'Concepto', 'Importe']);
  const { items } = normalizeRows(parsed, spanish);
  assert.equal(items[0].amountCents, -104520);
  assert.equal(items[1].description, 'Bar; La Esquina');
  assert.match(items[2].error, /Fecha inválida/);
  assert.match(items[3].error, /Importe inválido/);
});

test('Latin-1 se detecta solo', () => {
  const { text, encoding } = load('latin1.csv');
  assert.equal(encoding, 'windows-1252');
  assert.match(text, /Peluquería Núñez/);
});

test('cargo y abono separados, con filas de cabecera que saltar', () => {
  const p = { ...spanish, skipRows: 2, columns: { date: 'Fecha', description: 'Descripción' }, amountMode: 'debitCredit', debitColumn: 'Cargo', creditColumn: 'Abono' };
  const { items } = normalizeRows(parseCsv(load('debit-credit.csv').text, p, Papa), p);
  assert.deepEqual(items.map((i) => i.amountCents), [-80000, 210000]);
});

test('detecta el perfil por la cabecera', () => {
  assert.equal(detectProfile(load('comma.csv').text, [revolut], Papa)?.id, 'bp_revolut');
  assert.equal(detectProfile(load('latin1.csv').text, [revolut], Papa), null);
});

test('dos filas idénticas no se fusionan y reimportar no duplica', async () => {
  const first = await preview();
  const txs = first.map((p) => p.tx);
  assert.equal(new Set(txs.map((t) => t.id)).size, 5);
  const second = await preview(txs.map((t) => t.id));
  assert.ok(second.every((p) => p.duplicate));
  assert.equal(addTransactions(txs, second.map((p) => p.tx)).length, 5);
});

test('deshacer deja los movimientos como estaban', async () => {
  const before = [{ id: 'x', importId: null }, { id: 'y', importId: 'imp_0' }];
  const after = addTransactions(before, (await preview()).map((p) => ({ ...p.tx, importId: 'imp_1' })));
  assert.equal(after.length, 7);
  assert.deepEqual(undoImport(after, 'imp_1'), before);
});

test('fechas', () => {
  assert.equal(parseDate('3/1/2027', 'DD/MM/YYYY'), '2027-01-03');
  assert.equal(parseDate('20270103', 'YYYYMMDD'), '2027-01-03');
  assert.equal(parseDate('03/01/27', 'DD/MM/YY'), '2027-01-03');
  assert.throws(() => parseDate('31/02/2027', 'DD/MM/YYYY'));
  assert.equal(guessDateFormat(['03/01/2027', '25/01/2027']), 'DD/MM/YYYY');
  assert.equal(guessDateFormat(['01/25/2027']), 'MM/DD/YYYY');
  assert.equal(guessDateFormat(['2027-01-03 10:00:00']), 'YYYY-MM-DD');
  assert.equal(guessDateFormat(['ayer']), null);
});

test('comercio normalizado', () => {
  assert.equal(normalizeMerchant('SPOTIFY P1A2B3C4 STOCKHOLM'), 'spotify');
  assert.equal(normalizeMerchant('PAYPAL *STEAM 03/01/2027'), 'paypal steam');
  assert.equal(normalizeMerchant('H & M  Dublin IE'), 'h & m');
  assert.equal(normalizeMerchant('123456'), '123456');
});
