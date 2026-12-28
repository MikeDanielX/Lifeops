// Fechas de calendario como 'YYYY-MM-DD' en hora local. La aritmética se hace en
// UTC para que los cambios de hora no desplacen ningún día.

const pad = (n) => String(n).padStart(2, '0');

/** Fecha local (YYYY-MM-DD) de un Date o de un instante ISO. */
export function toDay(value = new Date()) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = value instanceof Date ? value : new Date(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const toUtc = (day) => Date.parse(`${day}T00:00:00Z`);

export function isValidDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const ms = toUtc(day);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

/** Días de `from` a `to` (positivo si `to` es posterior). */
export function diffDays(from, to) {
  return Math.round((toUtc(to) - toUtc(from)) / 86_400_000);
}

export function addDays(day, n) {
  return new Date(toUtc(day) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Días de calendario transcurridos desde un instante ISO o fecha hasta `now`. */
export function daysSince(value, now = new Date()) {
  return diffDays(toDay(value), toDay(now));
}

export const monthOf = (day) => day.slice(0, 7);

export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
}

export function monthRange(month) {
  return { from: `${month}-01`, to: addDays(`${addMonths(month, 1)}-01`, -1) };
}

/** Lunes de la semana a la que pertenece `day`. */
export function weekStart(day) {
  return addDays(day, -((new Date(toUtc(day)).getUTCDay() + 6) % 7));
}

export const inRange = (day, range) => day >= range.from && day <= range.to;

const dayFmt = new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortMonthFmt = new Intl.DateTimeFormat('es-ES', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const dateTimeFmt = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' });

export const formatDay = (value) => (value ? dayFmt.format(toUtc(toDay(value))) : '—');
export const formatMonth = (month) => monthFmt.format(toUtc(`${month}-01`));
export const formatShortMonth = (month) => shortMonthFmt.format(toUtc(`${month}-01`));
export const formatDateTime = (iso) => (iso ? dateTimeFmt.format(new Date(iso)) : '—');
