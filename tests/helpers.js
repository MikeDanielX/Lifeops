import { createRequire } from 'node:module';
import { emptyValue, EMPTY, withDefaults } from '../src/core/defaults.js';
import { memoryDb, migrate } from '../src/core/migrations.js';

export const Papa = createRequire(import.meta.url)('../vendor/papaparse.min.js');

/** Estado recién migrado, con las claves indicadas sobrescritas. */
export async function makeState(overrides = {}) {
  const data = {};
  await migrate(memoryDb(data), new Date('2027-01-01T10:00:00'));
  for (const key of Object.keys(EMPTY)) data[key] ??= emptyValue(key);
  return { ...data, ...overrides, settings: withDefaults({ ...data.settings, ...overrides.settings }) };
}

export const tx = (fields) => ({ id: fields.id ?? Math.random().toString(36), accountId: 'a', currency: 'EUR', description: '', merchant: '', categoryId: null, categorySource: null, excluded: false, importId: null, ...fields });
