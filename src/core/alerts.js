// Motor de alertas. Lógica pura.
import { getAlerts as goalAlerts } from '../modules/goals/goals.logic.js';
import { getAlerts as jobAlerts } from '../modules/jobs/jobs.logic.js';
import { getAlerts as financeAlerts } from '../modules/finance/budgets.logic.js';
import { getAlerts as githubAlerts } from '../modules/github/github.logic.js';
import { daysSince, diffDays, monthOf, toDay } from './utils/dates.js';

const SEVERITY = { critical: 0, warning: 1, info: 2 };
const KEEP_DAYS = 30;

export function backupAlerts(state, now, settings) {
  const since = state.meta.lastBackupAt ?? state.meta.createdAt;
  if (!since || daysSince(since, now) <= settings.backup.reminderDays) return [];
  return [
    {
      id: `backup.reminder.${monthOf(toDay(now))}`,
      module: 'settings',
      severity: 'info',
      title: 'Haz un backup',
      detail: state.meta.lastBackupAt ? `El último es de hace ${daysSince(since, now)} días` : 'Todavía no has hecho ninguno',
      link: '#/settings',
    },
  ];
}

const SOURCES = [goalAlerts, jobAlerts, financeAlerts, githubAlerts, backupAlerts];

/** Alertas vigentes de todos los módulos, sin filtrar. */
export const collectAlerts = (state, now = new Date(), sources = SOURCES) => sources.flatMap((fn) => fn(state, now, state.settings));

/** Quita descartadas y aplazadas, ordena y cuenta. */
export function visibleAlerts(alerts, alertState, now = new Date()) {
  const { dismissed = {}, snoozed = {} } = alertState ?? {};
  const list = alerts
    .filter((a) => !dismissed[a.id] && !(snoozed[a.id] && new Date(snoozed[a.id]) > now))
    .sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity] || (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'));
  const counts = { critical: 0, warning: 0, info: 0 };
  for (const a of list) counts[a.severity]++;
  return { list, counts };
}

export const computeAlerts = (state, now = new Date()) => visibleAlerts(collectAlerts(state, now), state['alerts.state'], now);

export const dismiss = (alertState, id) => ({ ...alertState, dismissed: { ...alertState.dismissed, [id]: true } });

export const snooze = (alertState, id, days, now = new Date()) => ({
  ...alertState,
  snoozed: { ...alertState.snoozed, [id]: new Date(now.getTime() + days * 86_400_000).toISOString() },
});

/**
 * Olvida descartes y aplazamientos de alertas que llevan más de 30 días sin aparecer.
 * Devuelve undefined si no hay nada que guardar (lastSeen tiene granularidad de un día).
 */
export function pruneAlertState(alertState, activeIds, now = new Date()) {
  const today = toDay(now);
  const active = new Set(activeIds);
  const { dismissed = {}, snoozed = {}, notified = [], lastSeen = {} } = alertState;
  const tracked = new Set([...Object.keys(dismissed), ...Object.keys(snoozed), ...notified]);
  const nextSeen = {};
  for (const id of tracked) {
    const seen = active.has(id) ? today : (lastSeen[id] ?? today);
    if (diffDays(seen, today) <= KEEP_DAYS) nextSeen[id] = seen;
  }
  const keep = (map) => Object.fromEntries(Object.entries(map).filter(([id]) => id in nextSeen));
  const changed = Object.keys(lastSeen).length !== Object.keys(nextSeen).length || Object.entries(nextSeen).some(([id, d]) => lastSeen[id] !== d);
  if (!changed) return undefined;
  return { ...alertState, dismissed: keep(dismissed), snoozed: keep(snoozed), notified: notified.filter((id) => id in nextSeen), lastSeen: nextSeen };
}

