import { buildBackup, mergeData, readBackup, summarize } from '../../core/backup.js';
import { withDefaults } from '../../core/defaults.js';
import { get, loadState, replaceAll, set, update, wipeAll } from '../../core/storage.js';
import { button, checkbox, confirmDialog, downloadFile, field, formDialog, guard, select, toast } from '../../core/ui.js';
import { formatDay, toDay } from '../../core/utils/dates.js';
import { el, mount } from '../../core/utils/dom.js';
import { testToken } from '../github/github.api.js';
import { requestSync } from '../github/github.view.js';

/** Guarda un ajuste; `path` es 'clave' o 'grupo.clave'. */
const save = (path, value) =>
  update('settings', (current) => {
    const settings = withDefaults(current);
    const [group, key] = path.split('.');
    if (key) settings[group] = { ...settings[group], [key]: value };
    else settings[group] = value;
    return settings;
  });

function numberSetting(settings, label, path, { min = 1, max = 365, hint } = {}) {
  const [group, key] = path.split('.');
  const value = key ? settings[group][key] : settings[group];
  const input = el('input', {
    type: 'number', min, max, value, id: `set-${path}`,
    onchange: guard(async () => {
      const n = Number(input.value);
      if (!input.value || !Number.isInteger(n) || n < min || n > max) {
        input.value = input.defaultValue;
        throw new Error(`"${label}" debe ser un entero entre ${min} y ${max}.`);
      }
      input.defaultValue = input.value;
      await save(path, n);
    }),
  });
  return field(label, input, hint);
}

async function exportBackup({ safety = false } = {}) {
  const state = await loadState();
  const now = new Date();
  downloadFile(`lifeops-backup-${toDay(now)}${safety ? '-previo' : ''}.json`, JSON.stringify(buildBackup(state, now), null, 2), 'application/json');
  await update('meta', (meta) => ({ ...meta, lastBackupAt: now.toISOString() }));
}

const importBackup = guard(async (input) => {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  const data = await readBackup(await file.text());
  const mode = select([['merge', 'Fusionar con lo que tengo'], ['replace', 'Reemplazar todo']], 'merge');
  formDialog({
    title: 'Importar backup',
    submitLabel: 'Importar',
    body: [
      el('dl', { class: 'facts' }, summarize(data).map(([label, n]) => [el('dt', {}, label), el('dd', {}, n)])),
      field('Qué hacer', mode, 'Al fusionar gana la versión más reciente de cada elemento. Al reemplazar se descarga antes un backup de lo actual.'),
    ],
    submit: async () => {
      if (mode.value === 'replace') {
        await exportBackup({ safety: true });
        await replaceAll(data);
      } else await replaceAll(mergeData(await loadState(), data));
      toast('Backup importado');
    },
  });
});

const wipe = guard(async () => {
  if (!(await confirmDialog('Borrar todo', 'Se borrarán todos tus datos y el token de GitHub de este navegador. Antes se descargará un backup, que no incluye el token.', { label: 'Borrar todo', danger: true }))) return;
  await exportBackup({ safety: true });
  await wipeAll();
  toast('Datos borrados');
});

const mask = (token) => `${token.slice(0, 4)}…${token.slice(-4)}`;

function githubSection(state) {
  const box = el('section', { class: 'card' });
  const draw = async () => {
    const { githubToken } = await get('secrets');
    const input = el('input', { type: 'password', autocomplete: 'off', placeholder: 'github_pat_…', id: 'github-token' });
    const status = el('p', { class: 'muted small', role: 'status' });
    // Al cambiar de token se tira la caché: podría ser de otra cuenta.
    const setToken = async (secrets) => {
      await set('secrets', secrets);
      await set('github.cache', {});
    };
    const connect = button('Probar y guardar', async () => {
      const token = input.value.trim();
      if (!token) {
        status.textContent = 'Pega el token primero.';
        return;
      }
      connect.disabled = true;
      status.textContent = 'Probando…';
      try {
        const { login } = await testToken(token);
        input.value = '';
        await setToken({ githubToken: token });
        toast(`Conectado como ${login}. Descargando datos…`);
        const result = await requestSync();
        if (!result?.ok) toast(result?.error ?? 'No se pudo sincronizar', { tone: 'critical' });
      } catch (e) {
        status.textContent = e.message;
      }
      connect.disabled = false;
    }, { kind: 'primary' });
    const cache = state['github.cache'];
    mount(
      box,
      el('h2', {}, 'GitHub'),
      githubToken
        ? el('div', { class: 'row' }, el('span', { class: 'grow' }, 'Token guardado: ', el('code', {}, mask(githubToken)), cache.login && ` · ${cache.login}`, cache.tokenExpiresAt && ` · caduca el ${formatDay(cache.tokenExpiresAt)}`), button('Borrar token', guard(async () => { await setToken({}); toast('Token borrado'); }), { kind: 'danger' }))
        : el('p', { class: 'muted' }, 'Crea un token fine-grained con permisos Read-only de Metadata, Contents, Issues, Pull requests y Actions.'),
      el('div', { class: 'row' }, el('div', { class: 'grow' }, field(githubToken ? 'Sustituir token' : 'Token', input, 'Se guarda sin cifrar en tu perfil de Chrome y nunca se incluye en los backups.')), connect, el('a', { class: 'btn', href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener noreferrer' }, 'Crear token')),
      status,
    );
  };
  draw().catch(console.error);
  return box;
}

export function renderSettings({ state }) {
  const s = state.settings;
  const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => importBackup(file) });
  const currency = el('input', {
    value: s.baseCurrency, maxlength: 3, id: 'set-currency',
    onchange: guard(async () => {
      const code = currency.value.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(code)) {
        currency.value = currency.defaultValue;
        throw new Error('La moneda es un código de 3 letras, como EUR.');
      }
      currency.defaultValue = currency.value;
      await save('baseCurrency', code);
    }),
  });
  return [
    el('h1', {}, 'Ajustes'),
    el(
      'section',
      { class: 'card' },
      el('h2', {}, 'General'),
      el(
        'div',
        { class: 'grid-form' },
        field('Tema', select([['system', 'El del sistema'], ['light', 'Claro'], ['dark', 'Oscuro']], s.theme, { id: 'set-theme', onchange: guard((e) => save('theme', e.target.value)) })),
        field('Moneda base', currency),
        numberSetting(s, 'Refrescar cada (min)', 'refreshMinutes', { min: 5, max: 1440 }),
      ),
    ),
    githubSection(state),
    el(
      'section',
      { class: 'card' },
      el('h2', {}, 'Avisos'),
      el(
        'div',
        { class: 'grid-form' },
        numberSetting(s, 'Follow-up tras (días)', 'jobs.followUpDays'),
        numberSetting(s, 'Sin respuesta tras (días)', 'jobs.ghostedDays'),
        numberSetting(s, 'Guardada sin aplicar (días)', 'jobs.savedStaleDays'),
        numberSetting(s, 'Repo parado tras (días)', 'github.staleRepoDays'),
        numberSetting(s, 'PR antiguo tras (días)', 'github.oldPrDays'),
        numberSetting(s, 'Recordar backup cada (días)', 'backup.reminderDays'),
        field('Tolerancia de objetivos', select([[0, 'Ninguna'], [0.05, '5 %'], [0.1, '10 %'], [0.2, '20 %']].map(([v, l]) => [String(v), l]), String(s.goals.tolerance), { onchange: guard((e) => save('goals.tolerance', Number(e.target.value))) }), 'Margen antes de marcar "por detrás"'),
      ),
      checkbox('Avisar a partir de las 20:00 si la racha de GitHub peligra', s.github.streakReminder, { onchange: guard((e) => save('github.streakReminder', e.target.checked)) }),
    ),
    el(
      'section',
      { class: 'card' },
      el('h2', {}, 'Backup'),
      el('p', { class: 'muted' }, state.meta.lastBackupAt ? `Último: ${formatDay(state.meta.lastBackupAt)}.` : 'Todavía no has hecho ninguno.'),
      el('div', { class: 'row' }, button('Exportar', guard(() => exportBackup()), { kind: 'primary' }), button('Importar', () => file.click()), file, el('span', { class: 'grow' }), button('Borrar todo', wipe, { kind: 'danger' })),
    ),
  ];
}
