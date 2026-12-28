import { APP_ID, EMPTY } from './defaults.js';
import { memoryDb, migrate, SCHEMA_VERSION } from './migrations.js';

const DATA_KEYS = Object.keys(EMPTY).filter((k) => k !== 'secrets');

export function buildBackup(state, now = new Date()) {
  const data = Object.fromEntries(DATA_KEYS.map((k) => [k, state[k]]));
  return { app: APP_ID, schemaVersion: state.meta.schemaVersion ?? SCHEMA_VERSION, exportedAt: now.toISOString(), data };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Colecciones cuyos elementos no se identifican por `id`.
const ID_FIELD = { 'finance.budgets': 'categoryId', 'finance.recurring': 'merchant' };
const idField = (key) => ID_FIELD[key] ?? 'id';

/** Valida un backup y lo migra a la versión actual. Devuelve sus datos. */
export async function readBackup(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('El archivo no es un JSON válido.');
  }
  if (!isObject(json) || json.app !== APP_ID || !isObject(json.data)) throw new Error('El archivo no es un backup de LifeOps.');
  if (!Number.isInteger(json.schemaVersion) || json.schemaVersion < 1) throw new Error('El backup no indica una versión de esquema válida.');
  if (json.schemaVersion > SCHEMA_VERSION) throw new Error('El backup es de una versión más nueva de LifeOps. Actualiza la extensión.');

  const data = {};
  for (const key of DATA_KEYS) {
    const value = json.data[key];
    if (value === undefined) {
      data[key] = structuredClone(EMPTY[key]);
      continue;
    }
    if (Array.isArray(EMPTY[key])) {
      const field = idField(key);
      const ok = Array.isArray(value) && value.every((x) => isObject(x) && typeof x[field] === 'string');
      if (!ok) throw new Error(`El backup está dañado: "${key}" no tiene el formato esperado.`);
    } else if (!isObject(value)) {
      throw new Error(`El backup está dañado: "${key}" no tiene el formato esperado.`);
    }
    data[key] = value;
  }
  data.meta = { ...data.meta, schemaVersion: json.schemaVersion };
  await migrate(memoryDb(data));
  return data;
}

export function summarize(data) {
  return [
    ['Objetivos', data.goals.length],
    ['Candidaturas', data.jobs.length],
    ['Movimientos', data['finance.transactions'].length],
    ['Cuentas', data['finance.accounts'].length],
    ['Reglas', data['finance.rules'].length],
    ['Repos con notas', Object.keys(data['github.repoMeta']).length],
  ];
}

/** Fusiona por id; ante un conflicto gana el `updatedAt` más reciente y, si empatan, lo actual. */
export function mergeData(current, incoming) {
  const out = {};
  for (const key of DATA_KEYS) {
    if (Array.isArray(EMPTY[key])) {
      const field = idField(key);
      const byId = new Map(current[key].map((x) => [x[field], x]));
      for (const item of incoming[key]) {
        const mine = byId.get(item[field]);
        if (!mine || (item.updatedAt ?? '') > (mine.updatedAt ?? '')) byId.set(item[field], item);
      }
      out[key] = [...byId.values()];
    } else if (key === 'github.repoMeta') {
      out[key] = { ...incoming[key], ...current[key] };
    } else {
      out[key] = current[key]; // ajustes, meta, caché y estado de alertas: mandan los actuales
    }
  }
  return out;
}
