import { computeAlerts } from '../src/core/alerts.js';
import { alertItem } from '../src/core/alerts.view.js';
import { get, loadState, runMigrations, update } from '../src/core/storage.js';
import { button, field, guard, select } from '../src/core/ui.js';
import { el, htmlToText, mount } from '../src/core/utils/dom.js';
import { newId } from '../src/core/utils/ids.js';
import { extractJob, MAX_DESCRIPTION } from '../src/modules/jobs/capture.js';
import { findDuplicate, newJob, PERIODS, REMOTE, SOURCES, sourceFromUrl, STATUSES } from '../src/modules/jobs/jobs.logic.js';

const root = document.getElementById('popup');

/** Abre la app en `hash`, reutilizando su pestaña si ya existe. */
const openApp = guard(async (hash = '#/goals') => {
  const url = chrome.runtime.getURL(`app/index.html${hash}`);
  const [open] = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  if (open && open.tabId >= 0) {
    await chrome.tabs.update(open.tabId, { active: true, url });
    await chrome.windows.update(open.windowId, { focused: true });
  } else await chrome.tabs.create({ url });
  window.close();
});

function home(state) {
  const { list } = computeAlerts(state);
  const status = el('p', { class: 'muted small', role: 'status' });
  mount(
    root,
    el('div', { class: 'row' }, el('h1', { class: 'grow' }, 'LifeOps'), button('Abrir panel', () => openApp())),
    button('Guardar esta oferta', () => capture(status), { kind: 'primary wide' }),
    status,
    el('section', {}, el('h2', {}, list.length ? `Alertas (${list.length})` : 'Alertas'), list.length ? list.slice(0, 4).map((a) => alertItem(a, { onGo: openApp })) : el('p', { class: 'muted' }, 'Nada pendiente.')),
    list.length > 4 && el('p', { class: 'muted small' }, `Y ${list.length - 4} más en el panel.`),
  );
}

async function capture(status) {
  status.textContent = 'Leyendo la página…';
  let job;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    [{ result: job }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractJob });
    if (!job) throw new Error('Sin resultado');
  } catch (e) {
    console.warn(e);
    status.textContent = 'Chrome no permite leer esta página. Abre la oferta en una pestaña normal o añádela a mano en el panel.';
    return;
  }
  const duplicate = findDuplicate(await get('jobs'), job.url);
  if (duplicate) mount(root, el('h1', {}, 'Ya la tienes guardada'), el('p', {}, `${duplicate.company} — ${duplicate.role} (${STATUSES[duplicate.status]})`), el('div', { class: 'row' }, button('Volver', start), button('Abrir candidatura', () => openApp(`#/jobs/${duplicate.id}`), { kind: 'primary' })));
  else confirmForm(job);
}

function confirmForm(job) {
  const text = (job.descriptionIsHtml ? htmlToText(job.description) : job.description).slice(0, MAX_DESCRIPTION);
  const f = {
    role: el('input', { value: job.title }),
    company: el('input', { value: job.company }),
    location: el('input', { value: job.location }),
    remote: select(Object.entries(REMOTE), job.remote),
    source: select(Object.entries(SOURCES), sourceFromUrl(job.url)),
    status: select([['saved', 'Guardada'], ['applied', 'Aplicada']], 'saved'),
    min: el('input', { inputmode: 'numeric', value: job.salary?.min ?? '' }),
    max: el('input', { inputmode: 'numeric', value: job.salary?.max ?? '' }),
  };
  const error = el('p', { class: 'pill critical', role: 'alert' });
  const amount = (input) => Number(input.value.replace(/\D/g, '')) || null;
  const save = button('Guardar', guard(async () => {
    if (!f.role.value.trim() || !f.company.value.trim()) {
      error.textContent = 'Faltan el puesto o la empresa.';
      return;
    }
    save.disabled = true;
    const [min, max] = [amount(f.min), amount(f.max)];
    const now = new Date().toISOString();
    const saved = newJob(
      {
        role: f.role.value.trim(), company: f.company.value.trim(), location: f.location.value.trim(), remote: f.remote.value, source: f.source.value, status: f.status.value, url: job.url, descriptionSnapshot: text,
        salary: min || max ? { min, max, currency: job.salary?.currency ?? (await loadState()).settings.baseCurrency, period: job.salary?.period ?? 'year' } : null,
      },
      { id: newId('j'), at: now, via: 'capture' },
    );
    // Se comprueba otra vez dentro de la escritura por si se guardó desde otra ventana.
    let target = saved;
    await update('jobs', (jobs) => {
      const duplicate = findDuplicate(jobs, job.url);
      if (!duplicate) return [...jobs, { ...saved, createdAt: now, updatedAt: now }];
      target = duplicate;
      return undefined;
    });
    mount(root, el('h1', {}, target === saved ? 'Oferta guardada' : 'Ya la tenías guardada'), el('p', {}, `${target.company} — ${target.role}`), el('div', { class: 'row' }, button('Volver', start), button('Abrir candidatura', () => openApp(`#/jobs/${target.id}`), { kind: 'primary' })));
  }), { kind: 'primary' });
  mount(
    root,
    el('h1', {}, 'Revisa la oferta'),
    job.via === 'generic' && el('p', { class: 'muted small' }, 'Esta página no trae datos estructurados. Comprueba el puesto y la empresa.'),
    field('Puesto', f.role),
    field('Empresa', f.company),
    el('div', { class: 'grid-form' }, field('Ubicación', f.location), field('Modalidad', f.remote), field(`Salario mín.${job.salary ? ` (${job.salary.currency}/${PERIODS[job.salary.period]})` : ''}`, f.min), field('Salario máx.', f.max), field('Fuente', f.source), field('Estado', f.status)),
    text && el('details', {}, el('summary', {}, 'Descripción que se guardará'), el('p', { class: 'pre small', style: { 'max-height': '160px', overflow: 'auto' } }, text)),
    error,
    el('div', { class: 'row' }, button('Cancelar', start), el('span', { class: 'grow' }), save),
  );
}

async function start() {
  await runMigrations();
  const state = await loadState();
  if (state.settings.theme !== 'system') document.documentElement.dataset.theme = state.settings.theme;
  home(state);
}

chrome.storage.onChanged.addListener((changes) => {
  if (changes['alerts.state'] && root.querySelector('.alert')) start();
});
await start();
