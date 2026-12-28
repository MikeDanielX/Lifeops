// Progreso, proyección y estado de los objetivos. Sin chrome.* ni DOM.
import { goalMetricValue } from '../../core/metrics.js';
import { addDays, addMonths, daysSince, diffDays, inRange, monthOf, monthRange, toDay, weekStart } from '../../core/utils/dates.js';

export const TYPES = { check: 'Hecho / no hecho', number: 'Número', linked: 'Vinculado a una métrica', habit: 'Hábito' };
export const DIRECTIONS = { increase: 'Subir hasta', decrease: 'Bajar hasta', limit: 'No pasar de' };
export const STATUSES = { active: 'Activo', done: 'Hecho', paused: 'En pausa', abandoned: 'Abandonado' };

/** Estado calculado → etiqueta y tono visual. */
export const HEALTH = {
  done: { label: 'Conseguido', tone: 'good' },
  onTrack: { label: 'En ritmo', tone: 'good' },
  ok: { label: 'Dentro del límite', tone: 'good' },
  active: { label: 'En curso', tone: 'neutral' },
  ended: { label: 'Finalizado', tone: 'neutral' },
  paused: { label: 'En pausa', tone: 'neutral' },
  abandoned: { label: 'Abandonado', tone: 'neutral' },
  behind: { label: 'Por detrás', tone: 'warning' },
  risk: { label: 'Vas a pasarte', tone: 'warning' },
  overdue: { label: 'Vencido', tone: 'critical' },
  over: { label: 'Límite superado', tone: 'critical' },
};
export const AT_RISK = new Set(['behind', 'risk', 'overdue', 'over']);

/** Check-ins por fecha; en la misma fecha se respeta el orden de creación. */
export const sortedCheckins = (goal) => [...(goal.checkins ?? [])].sort((a, b) => a.date.localeCompare(b.date));

/** Valor acumulado actual de un objetivo `number`: el del último check-in. */
export const lastValue = (goal) => sortedCheckins(goal).at(-1)?.value ?? goal.currentValue ?? goal.startValue ?? 0;

function timing(goal, today) {
  const left = goal.dueDate ? diffDays(today, goal.dueDate) : null;
  const sinceStart = Math.max(0, diffDays(goal.startDate, today));
  if (!goal.dueDate) return { left, total: null, elapsed: sinceStart, fraction: null };
  const total = Math.max(0, diffDays(goal.startDate, goal.dueDate));
  const elapsed = Math.min(sinceStart, total);
  const fraction = total === 0 ? (today >= goal.dueDate ? 1 : 0) : elapsed / total;
  return { left, total, elapsed, fraction };
}

function paceState({ progress, fraction, left, tolerance }) {
  if (progress >= 1) return 'done';
  if (left === null) return 'active';
  if (left < 0) return 'overdue';
  return progress >= fraction * (1 - tolerance) ? 'onTrack' : 'behind';
}

function evalCheck(goal, time, tolerance) {
  const items = goal.milestones ?? [];
  const progress = goal.status === 'done' ? 1 : items.length ? items.filter((m) => m.done).length / items.length : 0;
  let state = paceState({ progress: goal.status === 'done' ? 1 : Math.min(progress, 0.999), fraction: time.fraction, left: time.left, tolerance });
  // Sin hitos no hay forma de medir el ritmo: solo está pendiente o vencido.
  if (!items.length && (state === 'behind' || state === 'onTrack')) state = 'active';
  return { progress, expected: items.length ? time.fraction : null, state };
}

function evalValue(goal, current, time, today, tolerance) {
  const start = goal.startValue ?? 0;
  const target = goal.targetValue;
  const span = target - start;
  let progress;
  if (span !== 0) progress = (current - start) / span;
  else progress = (goal.direction === 'decrease' ? current <= target : current >= target) ? 1 : 0;

  const rate = time.elapsed > 0 ? (current - start) / time.elapsed : null;
  let projected = null;
  if (goal.dueDate && progress < 1 && rate && (target - current) / rate > 0) {
    const days = Math.ceil((target - current) / rate);
    if (days <= 36_500) projected = addDays(today, days);
  }
  return { progress, expected: time.fraction, rate, projected, state: paceState({ progress, fraction: time.fraction, left: time.left, tolerance }) };
}

function evalLimit(goal, current, time) {
  const target = goal.targetValue;
  const usage = target > 0 ? current / target : current > 0 ? Infinity : 0;
  const pace = time.fraction ? usage / time.fraction : null;
  let state = 'ok';
  if (usage > 1) state = 'over';
  else if (time.left !== null && time.left < 0) state = 'ended';
  else if (pace !== null && pace > 1) state = 'risk';
  return { progress: usage, usage, pace, expected: time.fraction, state };
}

const periodOf = (day, period) => (period === 'month' ? monthRange(monthOf(day)) : { from: weekStart(day), to: addDays(weekStart(day), 6) });
const previousPeriod = (range, period) => (period === 'month' ? monthRange(addMonths(monthOf(range.from), -1)) : { from: addDays(range.from, -7), to: addDays(range.from, -1) });

/** Cumplimiento del periodo actual y racha de periodos cumplidos. */
export function habitStats(goal, today) {
  const { timesPerPeriod, period } = goal.habit;
  const days = [...new Set((goal.checkins ?? []).map((c) => c.date))];
  const count = (range) => days.filter((d) => inRange(d, range)).length;
  const current = periodOf(today, period);
  const done = count(current);

  let streak = done >= timesPerPeriod ? 1 : 0; // el periodo en curso aún no rompe la racha
  let range = previousPeriod(current, period);
  while (count(range) >= timesPerPeriod) {
    streak++;
    range = previousPeriod(range, period);
  }
  return { done, times: timesPerPeriod, period, streak, daysLeft: diffDays(today, current.to) + 1, from: current.from, doneToday: days.includes(today) };
}

function evalHabit(goal, time, today) {
  const habit = habitStats(goal, today);
  let state = 'active';
  if (time.left !== null && time.left < 0) state = 'ended';
  else if (habit.done >= habit.times) state = 'onTrack';
  // En un periodo empezado a medias (o futuro) no se exige el total.
  else if (goal.startDate <= habit.from && habit.times - habit.done > habit.daysLeft - (habit.doneToday ? 1 : 0)) state = 'behind';
  return { progress: habit.done / habit.times, expected: null, state, habit };
}

/**
 * @param goal     objetivo
 * @param opts.current   valor de la métrica (solo `linked`)
 * @param opts.today     YYYY-MM-DD
 * @param opts.tolerance margen antes de considerarlo por detrás
 */
export function evaluateGoal(goal, { current = null, today, tolerance = 0.1 }) {
  const time = timing(goal, today);
  const value = goal.type === 'linked' ? (current ?? 0) : goal.type === 'number' ? lastValue(goal) : null;
  let result;
  if (goal.type === 'check') result = evalCheck(goal, time, tolerance);
  else if (goal.type === 'habit') result = evalHabit(goal, time, today);
  else if (goal.direction === 'limit') result = evalLimit(goal, value, time);
  else result = evalValue(goal, value, time, today, tolerance);

  if (goal.status !== 'active') result.state = goal.status;
  return { rate: null, projected: null, usage: null, pace: null, habit: null, ...result, current: value, daysLeft: time.left, fraction: time.fraction };
}

export const evaluate = (goal, state, now = new Date()) =>
  evaluateGoal(goal, {
    current: goal.type === 'linked' ? goalMetricValue(goal, state, now) : null,
    today: toDay(now),
    tolerance: state.settings.goals.tolerance,
  });

/** Errores de validación de un formulario de objetivo. */
export function validateGoal(goal) {
  const errors = [];
  if (!goal.title?.trim()) errors.push('Escribe un título.');
  if (!goal.startDate) errors.push('Indica la fecha de inicio.');
  if (goal.dueDate && goal.dueDate < goal.startDate) errors.push('La fecha límite es anterior al inicio.');
  if (goal.type === 'number' || goal.type === 'linked') {
    if (!Number.isFinite(goal.targetValue)) errors.push('Indica el valor objetivo.');
    if (!Number.isFinite(goal.startValue)) errors.push('El valor inicial no es un número.');
  }
  if (goal.type === 'linked' && !goal.metric?.id) errors.push('Elige una métrica.');
  if (goal.type === 'habit') {
    const max = goal.habit.period === 'month' ? 28 : 7;
    if (!Number.isInteger(goal.habit.timesPerPeriod) || goal.habit.timesPerPeriod < 1 || goal.habit.timesPerPeriod > max) {
      errors.push(`Las veces por periodo deben estar entre 1 y ${max}.`);
    }
  }
  return errors;
}

export function getAlerts(state, now, settings) {
  const today = toDay(now);
  const alerts = [];
  for (const goal of state.goals) {
    if (goal.status !== 'active') continue;
    const ev = evaluate(goal, state, now);
    const add = (id, severity, title, detail) =>
      alerts.push({ id, module: 'goals', severity, title: `${title}: ${goal.title}`, detail, dueAt: goal.dueDate ?? undefined, link: `#/goals/${goal.id}` });

    if (ev.state === 'overdue') add(`goals.overdue.${goal.id}.${goal.dueDate}`, 'critical', 'Objetivo vencido', `Venció hace ${-ev.daysLeft} días al ${Math.max(0, Math.floor(ev.progress * 100))} %`);
    if (ev.state === 'behind' && goal.type !== 'habit' && ev.fraction > 0.75) {
      add(`goals.behind.${goal.id}`, 'warning', 'Vas por detrás', `Quedan ${ev.daysLeft} días y llevas el ${Math.max(0, Math.floor(ev.progress * 100))} %`);
    }
    if (ev.state === 'risk' || ev.state === 'over') {
      add(`goals.limit.${goal.id}.${ev.state}`, 'warning', ev.state === 'over' ? 'Límite superado' : 'A este ritmo te pasas', `Llevas el ${Math.round(ev.usage * 100)} % del límite`);
    }
    const started = goal.startDate <= today;
    if (ev.habit && started && ev.state !== 'ended' && ev.habit.done < ev.habit.times && ev.habit.daysLeft <= 2) {
      add(`goals.habit.${goal.id}.${ev.habit.from}`, 'info', 'Hábito pendiente', `Llevas ${ev.habit.done} de ${ev.habit.times} y quedan ${ev.habit.daysLeft} días`);
    }
    if ((goal.type === 'number' || goal.type === 'habit') && started && !['done', 'ended'].includes(ev.state)) {
      const last = sortedCheckins(goal).at(-1)?.date ?? goal.startDate;
      const idle = daysSince(last, now);
      if (idle >= 14) add(`goals.idle.${goal.id}.${last}`, 'info', 'Sin check-ins', `No registras nada desde hace ${idle} días`);
    }
  }
  return alerts;
}
