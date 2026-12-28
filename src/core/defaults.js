export const APP_ID = 'lifeops';

export const DEFAULT_SETTINGS = {
  locale: 'es-ES',
  timezone: 'Europe/Dublin',
  baseCurrency: 'EUR',
  theme: 'system',
  refreshMinutes: 30,
  quietHours: { from: '22:00', to: '08:00' },
  jobs: { followUpDays: 7, ghostedDays: 30, savedStaleDays: 5 },
  github: { staleRepoDays: 14, oldPrDays: 14, streakReminder: false },
  goals: { tolerance: 0.1 },
  backup: { reminderDays: 30 },
};

export const DEFAULT_CATEGORIES = [
  { id: 'c_vivienda', name: 'Vivienda', kind: 'expense', color: '#257de0' },
  { id: 'c_supermercado', name: 'Supermercado', kind: 'expense', color: '#f47230' },
  { id: 'c_restaurantes', name: 'Restaurantes', kind: 'expense', color: '#00b894' },
  { id: 'c_transporte', name: 'Transporte', kind: 'expense', color: '#f2a600' },
  { id: 'c_suscripciones', name: 'Suscripciones', kind: 'expense', color: '#ee7fac' },
  { id: 'c_salud', name: 'Salud', kind: 'expense', color: '#008a17' },
  { id: 'c_ocio', name: 'Ocio', kind: 'expense', color: '#6a4ce2' },
  { id: 'c_viajes', name: 'Viajes', kind: 'expense', color: '#ec4647' },
  { id: 'c_ropa', name: 'Ropa', kind: 'expense', color: '#5b7083' },
  { id: 'c_educacion', name: 'Educación', kind: 'expense', color: '#8a6d3b' },
  { id: 'c_regalos', name: 'Regalos', kind: 'expense', color: '#9aa5b1' },
  { id: 'c_otros', name: 'Otros', kind: 'expense', color: '#8c8c8c' },
  { id: 'c_nomina', name: 'Nómina', kind: 'income', color: '#008a17' },
  { id: 'c_otros_ingresos', name: 'Otros ingresos', kind: 'income', color: '#00b894' },
  { id: 'c_transferencia', name: 'Transferencia interna', kind: 'transfer', color: '#8c8c8c' },
].map((c) => ({ ...c, parentId: null }));

/** Todas las claves de almacenamiento con su valor vacío. */
export const EMPTY = {
  meta: {},
  settings: {},
  secrets: {},
  goals: [],
  jobs: [],
  'finance.accounts': [],
  'finance.categories': [],
  'finance.transactions': [],
  'finance.rules': [],
  'finance.profiles': [],
  'finance.budgets': [],
  'finance.imports': [],
  'finance.recurring': [],
  'github.cache': {},
  'github.repoMeta': {},
  'alerts.state': { dismissed: {}, snoozed: {}, notified: [], lastSeen: {} },
};

export const emptyValue = (key) => structuredClone(EMPTY[key]);

/** Ajustes guardados completados con los valores por defecto (un nivel anidado). */
export function withDefaults(settings = {}) {
  const out = structuredClone(DEFAULT_SETTINGS);
  for (const [key, value] of Object.entries(settings)) {
    const isGroup = value && typeof value === 'object' && !Array.isArray(value);
    out[key] = isGroup ? { ...out[key], ...value } : value;
  }
  return out;
}
