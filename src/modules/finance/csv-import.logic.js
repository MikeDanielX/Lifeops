// Importación de CSV: decodificar, mapear, normalizar y deduplicar. Sin chrome.* ni DOM.
// Papa Parse se recibe como parámetro porque en la app es un script global.
import { isValidDay } from '../../core/utils/dates.js';
import { sha256 } from '../../core/utils/hash.js';
import { parseAmount } from '../../core/utils/money.js';
import { applyRules } from './rules.logic.js';

export const DATE_FORMATS = ['DD/MM/YYYY', 'YYYY-MM-DD', 'YYYY-MM-DD HH:mm:ss', 'DD-MM-YYYY', 'DD.MM.YYYY', 'DD/MM/YY', 'YYYY/MM/DD', 'YYYYMMDD', 'MM/DD/YYYY'];

/** Bytes → texto. Con 'auto' prueba UTF-8 y, si hay caracteres rotos, Windows-1252. */
export function decode(bytes, encoding = 'auto') {
  let used = encoding === 'auto' ? 'utf-8' : encoding;
  let text = new TextDecoder(used).decode(bytes);
  if (encoding === 'auto' && text.includes('\ufffd')) {
    used = 'windows-1252';
    text = new TextDecoder(used).decode(bytes);
  }
  return { text: text.replace(/^\ufeff/, ''), encoding: used };
}

const skipLines = (text, n) => (n > 0 ? text.split(/\r\n|\r|\n/).slice(n).join('\n') : text);

/** Texto → { header, rows } con filas como arrays. */
export function parseCsv(text, { skipRows = 0, delimiter = 'auto' } = {}, Papa) {
  const { data } = Papa.parse(skipLines(text.replace(/^\ufeff/, ''), skipRows), {
    delimiter: delimiter === 'auto' ? '' : delimiter,
    skipEmptyLines: 'greedy',
  });
  const [header = [], ...rows] = data;
  return { header: header.map((h) => h.trim()), rows };
}

const signature = (header) => header.map((h) => h.trim().toLowerCase()).join('\u0001');

/** Primer perfil cuya cabecera guardada coincide con la del archivo. */
export function detectProfile(text, profiles, Papa) {
  return profiles.find((p) => p.headerSignature?.length && signature(parseCsv(text, p, Papa).header) === signature(p.headerSignature)) ?? null;
}

const TOKENS = { YYYY: '(?<Y>\\d{4})', YY: '(?<y>\\d{2})', MM: '(?<M>\\d{1,2})', DD: '(?<D>\\d{1,2})', HH: '\\d{1,2}', mm: '\\d{2}', ss: '\\d{2}' };

/** Texto → 'YYYY-MM-DD'. Una hora extra al final se ignora. */
export function parseDate(value, format) {
  const compact = format === 'YYYYMMDD';
  const source = format.replace(/YYYY|YY|MM|DD|HH|mm|ss|[^A-Za-z]/g, (t) => {
    const token = TOKENS[t] ?? t.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    return compact ? token.replace('{1,2}', '{2}') : token;
  });
  const m = String(value ?? '').trim().match(new RegExp(`^${source}(?:[ T,].*)?$`));
  if (!m) throw new Error(`Fecha inválida: "${value ?? ''}"`);
  const { Y, y, M, D } = m.groups;
  const day = `${Y ?? `20${y}`}-${M.padStart(2, '0')}-${D.padStart(2, '0')}`;
  if (!isValidDay(day)) throw new Error(`Fecha inválida: "${value}"`);
  return day;
}

/** Primer formato que entiende todas las muestras, o null. */
export function guessDateFormat(samples) {
  const values = samples.filter((s) => s?.trim());
  if (!values.length) return null;
  return (
    DATE_FORMATS.find((f) =>
      values.every((v) => {
        try {
          return Boolean(parseDate(v, f));
        } catch {
          return false;
        }
      }),
    ) ?? null
  );
}

const PLACES = 'stockholm|dublin|london|madrid|barcelona|valencia|sevilla|amsterdam|luxembourg|paris|berlin|ireland|spain|espana|españa|irl|esp|gbr|gb|ie|es|lu|nl|se';
const TRAILING_PLACE = new RegExp(`\\s+(?:${PLACES})$`, 'u');

/** Nombre de comercio estable: sin referencias, fechas, asteriscos ni ciudad final. */
export function normalizeMerchant(description) {
  const base = description.toLowerCase().replace(/\s+/g, ' ').trim();
  let text = base
    .replace(/\b\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b/g, ' ')
    .replace(/[*#]/g, ' ')
    .split(/\s+/)
    .filter((t) => !/^\W+$/u.test(t) || t === '&')
    .filter((t) => !/^\d+$/.test(t) && (t.match(/\d/g)?.length ?? 0) < 2)
    .join(' ')
    .replace(/[\s,;:.-]+$/, '');
  while (TRAILING_PLACE.test(text)) text = text.replace(TRAILING_PLACE, '').replace(/[\s,;:.-]+$/, '');
  return text || base;
}

/** Aplica el perfil. Devuelve { items, filtered }; cada item trae datos o `error`. */
export function normalizeRows({ header, rows }, profile, defaultCurrency = 'EUR') {
  const col = (name) => (name ? header.indexOf(name) : -1);
  const c = profile.columns;
  const at = { date: col(c.date), description: col(c.description), amount: col(c.amount), fee: col(c.fee), currency: col(c.currency), debit: col(profile.debitColumn), credit: col(profile.creditColumn), filter: col(profile.rowFilter?.column) };
  const cell = (row, i) => (i >= 0 ? String(row[i] ?? '').trim() : '');
  const amount = (text) => parseAmount(text, profile.decimalSeparator);

  const items = [];
  let filtered = 0;
  rows.forEach((row, index) => {
    if (at.filter >= 0 && cell(row, at.filter).toLowerCase() !== profile.rowFilter.equals.trim().toLowerCase()) {
      filtered++;
      return;
    }
    const item = { line: profile.skipRows + index + 2, description: cell(row, at.description), raw: row };
    try {
      item.date = parseDate(cell(row, at.date), profile.dateFormat);
      let cents;
      if (profile.amountMode === 'debitCredit') {
        const debit = cell(row, at.debit);
        const credit = cell(row, at.credit);
        if (!debit && !credit) throw new Error('Importe vacío');
        cents = (credit ? Math.abs(amount(credit)) : 0) - (debit ? Math.abs(amount(debit)) : 0);
      } else {
        cents = amount(cell(row, at.amount));
      }
      if (profile.invertSign) cents = -cents;
      const fee = cell(row, at.fee);
      if (fee) cents -= Math.abs(amount(fee));
      item.amountCents = cents === 0 ? 0 : cents;
      item.currency = cell(row, at.currency).toUpperCase() || defaultCurrency;
      item.merchant = normalizeMerchant(item.description);
    } catch (e) {
      item.error = e.message;
    }
    items.push(item);
  });
  return { items, filtered };
}

/** ID estable: la enésima fila idéntica del archivo recibe siempre el mismo id. */
export async function transactionId({ accountId, date, amountCents, description }, n) {
  return `t_${(await sha256([accountId, date, amountCents, description, n].join('|'))).slice(0, 32)}`;
}

/** Items normalizados → movimientos con id, categoría por reglas y marca de duplicado. */
export async function buildPreview(items, { accountId, existingIds, rules }) {
  const seen = new Map();
  const existing = new Set(existingIds);
  const out = [];
  for (const item of items) {
    if (item.error) {
      out.push({ line: item.line, error: item.error, description: item.description, raw: item.raw });
      continue;
    }
    const { date, amountCents, currency, description, merchant } = item;
    const key = [date, amountCents, description].join('|');
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    const id = await transactionId({ accountId, date, amountCents, description }, n);
    const tx = applyRules(
      { id, accountId, date, amountCents, currency, description, merchant, categoryId: null, categorySource: null, ruleId: null, importId: null, excluded: false, notes: '', tags: [] },
      rules,
    );
    out.push({ line: item.line, tx, duplicate: existing.has(id) });
  }
  return out;
}

/** Añade movimientos sin repetir ids. */
export function addTransactions(current, incoming) {
  const ids = new Set(current.map((t) => t.id));
  return [...current, ...incoming.filter((t) => !ids.has(t.id) && ids.add(t.id))];
}

export const undoImport = (transactions, importId) => transactions.filter((t) => t.importId !== importId);

export function validateProfile(profile, header) {
  const errors = [];
  const need = (name, label) => {
    if (!name) errors.push(`Elige la columna de ${label}.`);
    else if (!header.includes(name)) errors.push(`La columna "${name}" no está en el archivo.`);
  };
  need(profile.columns.date, 'fecha');
  need(profile.columns.description, 'descripción');
  if (profile.amountMode === 'single') need(profile.columns.amount, 'importe');
  else if (!profile.debitColumn || !profile.creditColumn) errors.push('Elige las columnas de cargo y abono.');
  if (!profile.dateFormat) errors.push('Elige el formato de fecha.');
  if (!profile.accountId) errors.push('Elige la cuenta.');
  if (!profile.name.trim()) errors.push('Ponle nombre al perfil.');
  return errors;
}
