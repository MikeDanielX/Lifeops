// Registro de métricas que los objetivos `linked` y `limit` pueden usar.
import { metrics as jobMetrics } from '../modules/jobs/jobs.logic.js';
import { metrics as financeMetrics } from '../modules/finance/budgets.logic.js';
import { metrics as githubMetrics } from '../modules/github/github.logic.js';
import { addDays, toDay } from './utils/dates.js';

export const METRICS = [...jobMetrics, ...financeMetrics, ...githubMetrics];

export const getMetric = (id) => METRICS.find((m) => m.id === id) ?? null;

/** Valor de la métrica de un objetivo en startDate..min(hoy, dueDate), o null si no existe. */
export function goalMetricValue(goal, state, now = new Date(), until = null) {
  const metric = getMetric(goal.metric?.id);
  if (!metric) return null;
  const today = until ?? toDay(now);
  const to = goal.dueDate && goal.dueDate < today ? goal.dueDate : today;
  if (to < goal.startDate) return 0;
  return metric.compute(state, { from: goal.startDate, to }, goal.metric.params ?? {});
}

/** Serie acumulada para el gráfico de detalle (como mucho ~60 puntos). */
export function goalMetricSeries(goal, state, now = new Date()) {
  const today = toDay(now);
  const end = goal.dueDate && goal.dueDate < today ? goal.dueDate : today;
  const days = [];
  for (let d = goal.startDate; d <= end; d = addDays(d, 1)) days.push(d);
  const step = Math.max(1, Math.ceil(days.length / 60));
  return days
    .filter((_, i) => (days.length - 1 - i) % step === 0)
    .map((date) => ({ date, value: goalMetricValue(goal, state, now, date) }));
}
