// Importes siempre en céntimos enteros.

const strip = (value) =>
  String(value ?? '')
    .replace(/[\s\u00a0\u202f'’]/g, '')
    .replace(/\u2212/g, '-')
    .replace(/[€$£]|EUR|USD|GBP/gi, '');

/** Deduce el separador decimal cuando no hay un perfil que lo indique. */
function guessDecimal(digits) {
  const dot = digits.lastIndexOf('.');
  const comma = digits.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) return dot > comma ? '.' : ',';
  const sep = dot >= 0 ? '.' : ',';
  // Un grupo exacto de 3 cifras ("1.234") o varios separadores son miles.
  const looksLikeThousands = /^[1-9]\d{0,2}([.,]\d{3})+$/.test(digits);
  return looksLikeThousands ? (sep === '.' ? ',' : '.') : sep;
}

/**
 * Convierte texto a céntimos. Acepta signo delante o detrás y paréntesis.
 * @throws si está vacío o no es un importe reconocible.
 */
export function parseAmount(value, decimalSeparator = null) {
  let text = strip(value);
  if (!text) throw new Error('Importe vacío');

  let negative = false;
  const parens = text.match(/^\((.+)\)$/);
  if (parens) {
    negative = true;
    text = parens[1];
  }
  const signed = text.match(/^([+-]?)([\d.,]+)([+-]?)$/);
  if (!signed || (signed[1] && signed[3])) throw new Error(`Importe inválido: "${value}"`);
  if (signed[1] === '-' || signed[3] === '-') negative = true;

  const digits = signed[2];
  const decimal = decimalSeparator || guessDecimal(digits);
  const thousands = decimal === ',' ? '.' : ',';
  const pattern = new RegExp(`^(\\d+|\\d{1,3}(?:\\${thousands}\\d{3})+)?(?:\\${decimal}(\\d*))?$`);
  const parts = digits.match(pattern);
  if (!parts || (!parts[1] && !parts[2])) throw new Error(`Importe inválido: "${value}"`);

  const whole = Number((parts[1] ?? '0').replaceAll(thousands, ''));
  const fraction = (parts[2] ?? '').padEnd(3, '0');
  const cents = whole * 100 + Number(fraction.slice(0, 2)) + (fraction[2] >= '5' ? 1 : 0);
  if (!Number.isSafeInteger(cents)) throw new Error(`Importe fuera de rango: "${value}"`);
  return negative && cents !== 0 ? -cents : cents;
}

const formatters = new Map();

export function formatMoney(cents, currency = 'EUR') {
  if (!formatters.has(currency)) {
    let fmt;
    try {
      fmt = new Intl.NumberFormat('es-ES', { style: 'currency', currency });
    } catch {
      const plain = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      fmt = { format: (n) => `${plain.format(n)} ${currency}` };
    }
    formatters.set(currency, fmt);
  }
  return formatters.get(currency).format(cents / 100);
}

/** Céntimos → texto editable en un formulario ("12,50"). */
export const centsToInput = (cents) => (cents == null ? '' : (cents / 100).toFixed(2).replace('.', ','));
