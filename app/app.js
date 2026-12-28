// Shell de la app: tabs, campana de alertas y ciclo de renderizado.
import { computeAlerts } from '../src/core/alerts.js';
import { alertItem } from '../src/core/alerts.view.js';
import { parseHash } from '../src/core/router.js';
import { loadState, runMigrations } from '../src/core/storage.js';
import { closeDialogs, destroyCharts } from '../src/core/ui.js';
import { el, mount } from '../src/core/utils/dom.js';
import { toDay } from '../src/core/utils/dates.js';
import { renderFinance } from '../src/modules/finance/finance.view.js';
import { renderGitHub } from '../src/modules/github/github.view.js';
import { renderGoals } from '../src/modules/goals/goals.view.js';
import { renderJobs } from '../src/modules/jobs/jobs.view.js';
import { renderSettings } from '../src/modules/settings/settings.view.js';

const VIEWS = {
  goals: ['Objetivos', renderGoals],
  jobs: ['Empleo', renderJobs],
  finance: ['Finanzas', renderFinance],
  github: ['GitHub', renderGitHub],
  settings: ['Ajustes', renderSettings],
};

const view = document.getElementById('view');
const bell = document.getElementById('bell');
const panel = document.getElementById('alerts');
let state;

function renderBell(alerts) {
  const n = alerts.list.length;
  const tone = alerts.counts.critical ? 'critical' : alerts.counts.warning ? 'warning' : 'neutral';
  mount(bell, '🔔', n > 0 && el('span', { class: `count ${tone}` }, n));
  bell.setAttribute('aria-label', `Alertas: ${n}`);
  mount(panel, el('h2', {}, 'Alertas'), n ? alerts.list.map((a) => alertItem(a)) : el('p', { class: 'muted' }, 'Nada pendiente.'));
}

function render() {
  const route = parseHash(location.hash);
  const now = new Date();
  const alerts = computeAlerts(state, now);
  const [title, renderView] = VIEWS[route.tab];

  const { theme } = state.settings;
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  document.title = `${title} · LifeOps`;
  mount(document.getElementById('tabs'), Object.entries(VIEWS).map(([id, [label]]) => el('a', { href: `#/${id}`, class: id === route.tab ? 'active' : '', 'aria-current': id === route.tab ? 'page' : null }, label)));
  renderBell(alerts);

  const scrolls = new Map([...view.querySelectorAll('[data-scroll]')].map((n) => [n.dataset.scroll, [n.scrollLeft, n.scrollTop]]));
  const top = window.scrollY;
  const focusId = view.contains(document.activeElement) ? document.activeElement.id : '';
  destroyCharts();
  try {
    mount(view, renderView({ state, now, today: toDay(now), rest: route.rest, alerts, rerender: render }));
  } catch (e) {
    // Un fallo en un módulo no debe tumbar los demás.
    console.error(e);
    mount(view, el('div', { class: 'empty' }, el('h3', {}, 'Este módulo ha fallado'), el('p', { class: 'muted' }, e.message)));
  }
  for (const node of view.querySelectorAll('[data-scroll]')) {
    const saved = scrolls.get(node.dataset.scroll);
    if (saved) [node.scrollLeft, node.scrollTop] = saved;
  }
  window.scrollTo(0, top);
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
}

// Los cambios de storage repintan, pero nunca a mitad de un click, un arrastre o
// mientras se escribe en un campo de la vista.
let pointerDown = false;
let dragging = false;
let dirty = false;
let timer;

const typing = () => {
  const node = document.activeElement;
  return view.contains(node) && node.matches('input:not([type=checkbox]):not([type=file]), textarea') && node.value !== node.defaultValue;
};

function schedule(delay = 60) {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (pointerDown || dragging || typing()) return;
    dirty = false;
    state = await loadState();
    render();
  }, delay);
}

const settle = () => dirty && schedule();
document.addEventListener('pointerdown', () => (pointerDown = true), true);
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => { pointerDown = false; settle(); }, true);
document.addEventListener('dragstart', () => (dragging = true), true);
document.addEventListener('dragend', () => { dragging = false; pointerDown = false; settle(); }, true);
view.addEventListener('focusout', settle);

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area !== 'local') return;
  dirty = true;
  schedule();
});
// Los días pasan aunque nadie toque nada.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    dirty = true;
    schedule();
  }
});

const togglePanel = (open) => {
  panel.hidden = !open;
  bell.setAttribute('aria-expanded', String(open));
};
bell.addEventListener('click', () => togglePanel(panel.hidden));
document.addEventListener('click', (e) => {
  if (!panel.hidden && !e.composedPath().some((n) => n === panel || n === bell)) togglePanel(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !panel.hidden) {
    togglePanel(false);
    bell.focus();
  }
});
panel.addEventListener('click', (e) => e.target.closest('a') && togglePanel(false));

window.addEventListener('hashchange', () => {
  closeDialogs();
  render();
});

await runMigrations();
state = await loadState();
render();
