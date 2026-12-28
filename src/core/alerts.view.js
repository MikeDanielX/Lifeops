import { dismiss, snooze } from './alerts.js';
import { update } from './storage.js';
import { button, guard, pill } from './ui.js';
import { el } from './utils/dom.js';

const LABEL = { critical: 'Crítica', warning: 'Aviso', info: 'Info' };

/** Fila de alerta. `onGo` sustituye la navegación por hash (lo usa el popup). */
export function alertItem(alert, { onGo } = {}) {
  const act = (fn) => guard(() => update('alerts.state', fn));
  return el(
    'article',
    { class: 'alert' },
    pill(LABEL[alert.severity], alert.severity),
    el('div', { class: 'grow' }, el('strong', {}, alert.title), el('p', { class: 'muted small' }, alert.detail)),
    el(
      'div',
      { class: 'row alert-actions' },
      el('a', { class: 'btn small', href: alert.link, onclick: onGo && ((e) => { e.preventDefault(); onGo(alert.link); }) }, 'Ir'),
      button('1 día', act((s) => snooze(s, alert.id, 1)), { kind: 'small ghost', title: 'Aplazar 1 día' }),
      button('1 semana', act((s) => snooze(s, alert.id, 7)), { kind: 'small ghost', title: 'Aplazar 1 semana' }),
      button('Descartar', act((s) => dismiss(s, alert.id)), { kind: 'small ghost' }),
    ),
  );
}
