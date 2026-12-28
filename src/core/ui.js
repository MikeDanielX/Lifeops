// Componentes de interfaz compartidos por la app y el popup.
import { el, mount } from './utils/dom.js';

export const button = (label, onclick, { kind = '', ...attrs } = {}) => el('button', { type: 'button', class: `btn ${kind}`.trim(), onclick, ...attrs }, label);

export const field = (label, control, hint) => el('label', { class: 'field' }, el('span', { class: 'field-label' }, label), control, hint && el('small', { class: 'muted' }, hint));

/** options: [[valor, etiqueta], ...] */
export function select(options, value, attrs = {}) {
  const node = el('select', attrs, options.map(([v, label]) => el('option', { value: v ?? '' }, label)));
  node.value = value ?? '';
  return node;
}

export const checkbox = (label, checked, attrs = {}) => {
  const input = el('input', { type: 'checkbox', checked: Boolean(checked), ...attrs });
  return Object.assign(el('label', { class: 'check' }, input, el('span', {}, label)), { input });
};

const TONE_ICON = { good: '✓', warning: '!', critical: '✕', info: 'i', neutral: '·' };
export const pill = (label, tone = 'neutral') => el('span', { class: `pill ${tone}` }, el('span', { class: 'pill-icon', 'aria-hidden': 'true' }, TONE_ICON[tone]), label);

export const progressBar = (ratio, tone, { marker = null, label = 'Progreso' } = {}) => {
  const pct = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 1)) * 100;
  return el(
    'div',
    { class: `bar ${tone}`, role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(pct) },
    el('div', { class: 'bar-fill', style: { width: `${pct}%` } }),
    marker != null && el('div', { class: 'bar-marker', title: 'Progreso esperado', style: { left: `${Math.min(1, marker) * 100}%` } }),
  );
};

export const emptyState = (title, text, ...actions) => el('div', { class: 'empty' }, el('h3', {}, title), el('p', { class: 'muted' }, text), el('div', { class: 'row center' }, actions));

export const stat = (label, value, detail) => el('div', { class: 'stat' }, el('span', { class: 'stat-label' }, label), el('strong', { class: 'stat-value' }, value), detail && el('span', { class: 'muted small' }, detail));

export const subtabs = (items, current) => el('nav', { class: 'subtabs', 'aria-label': 'Secciones' }, items.map(([href, label, id]) => el('a', { href, class: id === current ? 'active' : '', 'aria-current': id === current ? 'page' : null }, label)));

export const table = (head, rows, attrs = {}) => el('div', { class: 'table-wrap', ...attrs }, el('table', {}, el('thead', {}, el('tr', {}, head.map((h) => (h instanceof Node ? h : el('th', {}, h))))), el('tbody', {}, rows)));

export function toast(message, { tone = 'neutral', action } = {}) {
  let host = document.getElementById('toasts');
  if (!host) {
    host = el('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(host);
  }
  const node = el('div', { class: `toast ${tone}` }, el('span', {}, message), action && button(action.label, () => { node.remove(); action.run(); }, { kind: 'small' }));
  host.append(node);
  setTimeout(() => node.remove(), action ? 10_000 : 5000);
}

/** Ejecuta una acción asíncrona mostrando su error, si lo hay. */
export const guard = (fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch (e) {
    console.error(e);
    toast(e.message, { tone: 'critical' });
    return undefined;
  }
};

const openDialogs = new Set();
export const closeDialogs = () => [...openDialogs].forEach((d) => d.close());

function showDialog(title, content, { wide = false, onClose } = {}) {
  const dialog = el('dialog', { class: wide ? 'dialog wide' : 'dialog', 'aria-label': title });
  mount(dialog, el('header', { class: 'dialog-head' }, el('h2', {}, title), button('✕', () => dialog.close(), { kind: 'ghost', 'aria-label': 'Cerrar' })), content);
  dialog.addEventListener('close', () => {
    openDialogs.delete(dialog);
    dialog.remove();
    onClose?.();
  });
  document.body.append(dialog);
  openDialogs.add(dialog);
  dialog.showModal();
  return dialog;
}

/**
 * Formulario modal. `submit` devuelve una lista de errores (y no se cierra) o nada.
 * `danger` añade un botón secundario destructivo a la izquierda.
 */
export function formDialog({ title, body, submit, submitLabel = 'Guardar', danger, wide }) {
  const errors = el('ul', { class: 'errors', role: 'alert', hidden: true });
  const save = el('button', { type: 'submit', class: 'btn primary' }, submitLabel);
  const form = el(
    'form',
    {
      class: 'dialog-form',
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        save.disabled = true;
        let problems;
        try {
          problems = await submit();
        } catch (err) {
          problems = [err.message];
        }
        save.disabled = false;
        if (problems?.length) {
          mount(errors, problems.map((p) => el('li', {}, p)));
          errors.hidden = false;
        } else dialog.close();
      },
    },
    el('div', { class: 'dialog-body' }, body, errors),
    el('footer', { class: 'dialog-foot' }, danger && button(danger.label, async () => { if (await danger.run()) dialog.close(); }, { kind: 'danger' }), el('span', { class: 'grow' }), button('Cancelar', () => dialog.close()), save),
  );
  const dialog = showDialog(title, form, { wide });
  return dialog;
}

export function confirmDialog(title, text, { label = 'Confirmar', danger = false } = {}) {
  return new Promise((resolve) => {
    let answer = false;
    const dialog = showDialog(
      title,
      el('div', {}, el('div', { class: 'dialog-body' }, el('p', {}, text)), el('footer', { class: 'dialog-foot' }, el('span', { class: 'grow' }), button('Cancelar', () => dialog.close()), button(label, () => { answer = true; dialog.close(); }, { kind: danger ? 'danger' : 'primary' }))),
      { onClose: () => resolve(answer) },
    );
  });
}

export function downloadFile(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------- Gráficos ----------
const charts = new Set();
export function destroyCharts() {
  charts.forEach((c) => c.destroy());
  charts.clear();
}

export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * Gráfico de Chart.js con tabla alternativa. `config` es una función para leer
 * los colores del tema en el momento de pintar.
 */
export function chart({ label, config, height = 220, head, rows }) {
  const canvas = el('canvas', { role: 'img', 'aria-label': label });
  // El canvas necesita estar en el documento para medir: la vista se monta en este mismo turno.
  queueMicrotask(() => {
    if (!canvas.isConnected) return;
    const { Chart } = globalThis;
    Chart.defaults.color = cssVar('--text-2');
    Chart.defaults.borderColor = cssVar('--line');
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.animation = false;
    Chart.defaults.maintainAspectRatio = false;
    charts.add(new Chart(canvas, config()));
  });
  return el(
    'div',
    { class: 'chart' },
    el('div', { class: 'chart-canvas', style: { height: `${height}px` } }, canvas),
    rows && el('details', {}, el('summary', {}, 'Ver como tabla'), table(head, rows.map((r) => el('tr', {}, r.map((c) => el('td', {}, c)))))),
  );
}
