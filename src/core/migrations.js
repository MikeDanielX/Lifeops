import { DEFAULT_CATEGORIES, DEFAULT_SETTINGS, EMPTY, emptyValue } from './defaults.js';

// Cada entrada migra de la versión N-1 a la N. Nunca editar una migración ya publicada.
// `db` es { get(key), set(key, value) }: el almacenamiento de Chrome en la app, un objeto en tests e imports.
export const migrations = [
  /* 1: claves vacías, ajustes y categorías por defecto */
  async (db) => {
    for (const key of Object.keys(EMPTY)) {
      if (key !== 'meta' && (await db.get(key)) === undefined) await db.set(key, emptyValue(key));
    }
    if (Object.keys(await db.get('settings')).length === 0) await db.set('settings', structuredClone(DEFAULT_SETTINGS));
    if ((await db.get('finance.categories')).length === 0) {
      await db.set('finance.categories', structuredClone(DEFAULT_CATEGORIES));
    }
  },
];

export const SCHEMA_VERSION = migrations.length;

export async function migrate(db, now = new Date()) {
  const meta = (await db.get('meta')) ?? {};
  const from = meta.schemaVersion ?? 0;
  if (from >= SCHEMA_VERSION) return;
  for (let v = from; v < SCHEMA_VERSION; v++) {
    await migrations[v](db);
    await db.set('meta', { lastBackupAt: null, createdAt: now.toISOString(), ...meta, schemaVersion: v + 1 });
  }
}

/** Adaptador en memoria sobre un objeto plano. */
export const memoryDb = (data) => ({
  get: async (key) => data[key],
  set: async (key, value) => {
    data[key] = value;
  },
});
