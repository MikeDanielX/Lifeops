// Único punto de lectura y escritura de chrome.storage.local.
import { EMPTY, emptyValue, withDefaults } from './defaults.js';
import { migrate } from './migrations.js';

const area = () => chrome.storage.local;

function validate(key, value) {
  if (!(key in EMPTY)) throw new Error(`Clave de almacenamiento desconocida: ${key}`);
  const ok = Array.isArray(EMPTY[key]) ? Array.isArray(value) : value && typeof value === 'object' && !Array.isArray(value);
  if (!ok) throw new Error(`Valor inválido para ${key}`);
}

export async function get(key) {
  if (!(key in EMPTY)) throw new Error(`Clave de almacenamiento desconocida: ${key}`);
  return (await area().get(key))[key] ?? emptyValue(key);
}

// Web Locks serializa el leer-modificar-escribir entre app, popup y service worker.
const locked = (key, fn) => navigator.locks.request(`lifeops:${key}`, fn);

export function set(key, value) {
  validate(key, value);
  return locked(key, () => area().set({ [key]: value }));
}

/** Lee, aplica `fn` y escribe. Si `fn` devuelve undefined no se escribe nada. */
export function update(key, fn) {
  return locked(key, async () => {
    const next = fn(await get(key));
    if (next === undefined) return undefined;
    validate(key, next);
    await area().set({ [key]: next });
    return next;
  });
}

/** Inserta o reemplaza un elemento por id y pone createdAt / updatedAt. */
export async function upsert(key, item) {
  const now = new Date().toISOString();
  const saved = { ...item, createdAt: item.createdAt ?? now, updatedAt: now };
  await update(key, (list) => {
    const i = list.findIndex((x) => x.id === item.id);
    return i < 0 ? [...list, saved] : list.with(i, saved);
  });
  return saved;
}

/** Modifica un elemento existente partiendo de su valor actual en storage. */
export function patch(key, id, change) {
  return update(key, (list) => {
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return undefined;
    const next = typeof change === 'function' ? change(list[i]) : { ...list[i], ...change };
    return list.with(i, { ...next, updatedAt: new Date().toISOString() });
  });
}

export const remove = (key, id) => update(key, (list) => list.filter((x) => x.id !== id));

/** Estado completo sin `secrets`, con los ajustes completados. */
export async function loadState() {
  const keys = Object.keys(EMPTY).filter((k) => k !== 'secrets');
  const raw = await area().get(keys);
  const state = Object.fromEntries(keys.map((k) => [k, raw[k] ?? emptyValue(k)]));
  state.settings = withDefaults(state.settings);
  return state;
}

export function runMigrations() {
  return locked('migrations', () =>
    migrate({
      get: async (key) => (await area().get(key))[key],
      set: (key, value) => area().set({ [key]: value }),
    }),
  );
}

/** Sustituye todos los datos por los del backup. Conserva `secrets`. */
export async function replaceAll(data) {
  const next = {};
  for (const key of Object.keys(EMPTY)) {
    if (key === 'secrets') continue;
    next[key] = data[key] ?? emptyValue(key);
    validate(key, next[key]);
  }
  await area().set(next);
}

export async function wipeAll() {
  await area().clear();
  await runMigrations();
}
