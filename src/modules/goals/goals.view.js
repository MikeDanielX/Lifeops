import { AT_RISK, DIRECTIONS, evaluate, HEALTH, lastValue, sortedCheckins, STATUSES, TYPES, validateGoal } from './goals.logic.js';
import { goalMetricSeries, getMetric, METRICS } from '../../core/metrics.js';
import { navigate } from '../../core/router.js';
import { patch, remove, upsert } from '../../core/storage.js';
import { button, chart, checkbox, confirmDialog, cssVar, emptyState, field, formDialog, guard, pill, progressBar, select, table } from '../../core/ui.js';
import { alertItem } from '../../core/alerts.view.js';
import { diffDays, formatDay } from '../../core/utils/dates.js';
import { el, mount } from '../../core/utils/dom.js';
import { newId } from '../../core/utils/ids.js';
import { SOURCES } from '../jobs/jobs.logic.js';

const numberFmt = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const parseNumber = (text) => {
  const clean = String(text).trim().replace(/\s/g, '');
  if (!clean) return NaN;
  return Number(clean.includes(',') ? clean.replaceAll('.', '').replace(',', '.') : clean);
};
const inputNumber = (n) => (n == null ? '' : String(n).replace('.', ','));

const filters = { area: '', status: 'active', risk: false };

const unitOf = (goal, state) => {
  const metric = goal.type === 'linked' && getMetric(goal.metric?.id);
  return metric?.isMoney ? state.settings.baseCurrency : goal.unit;
};
const amount = (value, unit) => `${numberFmt.format(value)}${unit ? ` ${unit}` : ''}`;

function daysText(ev) {
  if (ev.daysLeft === null) return 'Sin fecha límite';
  if (ev.daysLeft < 0) return `Venció hace ${-ev.daysLeft} días`;
  if (ev.daysLeft === 0) return 'Termina hoy';
  return `Faltan ${ev.daysLeft} ${ev.daysLeft === 1 ? 'día' : 'días'}`;
}

function projectionText(goal, ev) {
  if (goal.status !== 'active' || !goal.dueDate || !['number', 'linked'].includes(goal.type)) return null;
  if (goal.direction === 'limit') return ev.pace === null ? null : `Ritmo: ${Math.round(ev.pace * 100)} % del previsto`;
  if (ev.progress >= 1) return null;
  if (!ev.projected) return 'Sin ritmo todavía';
  const late = diffDays(goal.dueDate, ev.projected);
  return `A este ritmo llegas el ${formatDay(ev.projected)}${late > 0 ? ` (${late} días tarde)` : ''}`;
}

function headline(goal, ev, unit) {
  if (goal.type === 'habit') return `${ev.habit.done} de ${ev.habit.times} ${ev.habit.period === 'month' ? 'este mes' : 'esta semana'} · racha de ${ev.habit.streak}`;
  if (goal.type === 'check') {
    const list = goal.milestones ?? [];
    return list.length ? `${list.filter((m) => m.done).length} de ${list.length} hitos` : 'Sin hitos';
  }
  return `${numberFmt.format(ev.current)} de ${amount(goal.targetValue, unit)}`;
}

const toggleHabit = (goal, today) =>
  guard(() =>
    patch('goals', goal.id, (g) => {
      const done = g.checkins.some((c) => c.date === today);
      return { ...g, checkins: done ? g.checkins.filter((c) => c.date !== today) : [...g.checkins, { date: today, value: 1, note: '' }] };
    }),
  );

function checkinDialog(goal, today) {
  const date = el('input', { type: 'date', value: today, max: today });
  const value = el('input', { inputmode: 'decimal', value: inputNumber(lastValue(goal)) });
  const note = el('input', {});
  formDialog({
    title: `Check-in: ${goal.title}`,
    body: el('div', { class: 'grid-form' }, field('Fecha', date), goal.type === 'number' && field(`Valor total${goal.unit ? ` (${goal.unit})` : ''}`, value, 'El acumulado, no el incremento'), field('Nota', note)),
    submit: async () => {
      const n = goal.type === 'number' ? parseNumber(value.value) : 1;
      if (!date.value || date.value > today) return ['La fecha no es válida.'];
      if (!Number.isFinite(n)) return ['Escribe un número.'];
      await patch('goals', goal.id, (g) => ({ ...g, checkins: [...g.checkins.filter((c) => g.type !== 'habit' || c.date !== date.value), { date: date.value, value: n, note: note.value.trim() }] }));
      return undefined;
    },
  });
}

function quickAction(goal, ev, today) {
  if (goal.status !== 'active') return null;
  if (goal.type === 'number') return button('Check-in', () => checkinDialog(goal, today), { kind: 'small' });
  if (goal.type === 'habit') return button(ev.habit.doneToday ? 'Deshacer hoy' : 'Hecho hoy', toggleHabit(goal, today), { kind: 'small' });
  if (goal.type === 'check') return button('Marcar hecho', guard(() => patch('goals', goal.id, { status: 'done' })), { kind: 'small' });
  return null;
}

function goalCard(goal, ev, ctx) {
  const { label, tone } = HEALTH[ev.state];
  const unit = unitOf(goal, ctx.state);
  return el(
    'article',
    { class: 'card' },
    el('div', { class: 'row' }, el('span', { class: 'grow muted small' }, goal.area || TYPES[goal.type]), pill(label, tone)),
    el('h2', {}, el('a', { href: `#/goals/${goal.id}`, style: { color: 'inherit', 'text-decoration': 'none' } }, goal.title)),
    progressBar(ev.progress, tone, { marker: ev.expected, label: `Progreso de ${goal.title}` }),
    el('div', {}, el('strong', {}, headline(goal, ev, unit)), el('p', { class: 'muted small' }, [daysText(ev), projectionText(goal, ev)].filter(Boolean).join(' · '))),
    el('div', { class: 'row' }, quickAction(goal, ev, ctx.today), goal.type === 'linked' && el('span', { class: 'muted small' }, `Automático: ${getMetric(goal.metric?.id)?.label ?? 'métrica desconocida'}`)),
  );
}

function goalForm(existing, ctx) {
  const { state, today } = ctx;
  const goal = existing ?? { id: newId('g'), title: '', description: '', area: '', type: 'number', direction: 'increase', unit: '', startValue: 0, targetValue: null, currentValue: null, metric: null, habit: null, startDate: today, dueDate: null, status: 'active', checkins: [], milestones: [] };

  const title = el('input', { value: goal.title, autofocus: true });
  const areas = [...new Set(state.goals.map((g) => g.area).filter(Boolean))];
  const area = el('input', { value: goal.area, list: 'goal-areas', placeholder: 'empleo, salud…' });
  const type = select(Object.entries(TYPES), goal.type, { disabled: Boolean(existing) });
  const direction = select(Object.entries(DIRECTIONS), goal.direction);
  const start = el('input', { type: 'date', value: goal.startDate });
  const due = el('input', { type: 'date', value: goal.dueDate ?? '' });
  const status = select(Object.entries(STATUSES), goal.status);
  const unit = el('input', { value: goal.unit ?? '', placeholder: 'libros, kg…' });
  const startValue = el('input', { inputmode: 'decimal', value: inputNumber(goal.startValue ?? 0) });
  const target = el('input', { inputmode: 'decimal', value: inputNumber(goal.targetValue) });
  const metric = select([['', 'Elige una…'], ...METRICS.map((m) => [m.id, m.label])], goal.metric?.id);
  const times = el('input', { type: 'number', min: 1, value: goal.habit?.timesPerPeriod ?? 3 });
  const period = select([['week', 'por semana'], ['month', 'por mes']], goal.habit?.period ?? 'week');
  const description = el('textarea', { value: goal.description ?? '' });
  const milestones = el('textarea', { value: (goal.milestones ?? []).map((m) => m.title).join('\n') });

  const paramOptions = {
    source: ['Fuente', Object.entries(SOURCES)],
    accountId: ['Cuenta', state['finance.accounts'].map((a) => [a.id, a.name])],
    categoryId: ['Categoría', state['finance.categories'].map((c) => [c.id, c.name])],
  };
  let params = {};
  const box = el('div', { class: 'grid-form' });
  const refresh = () => {
    const t = type.value;
    params = {};
    const fields = [];
    if (t === 'linked') {
      fields.push(field('Métrica', metric));
      for (const p of getMetric(metric.value)?.params ?? []) {
        const [label, options] = paramOptions[p];
        params[p] = select([['', 'Todas'], ...options], goal.metric?.params?.[p]);
        fields.push(field(label, params[p]));
      }
    }
    if (t === 'linked' || t === 'number') fields.push(field('Dirección', direction));
    if (t === 'number') fields.push(field('Valor inicial', startValue), field('Unidad', unit));
    if (t === 'linked' || t === 'number') fields.push(field('Valor objetivo', target, getMetric(metric.value)?.isMoney && t === 'linked' ? `En ${state.settings.baseCurrency}` : null));
    if (t === 'habit') fields.push(field('Veces', times), field('Frecuencia', period));
    mount(box, fields);
  };
  type.addEventListener('change', refresh);
  metric.addEventListener('change', refresh);
  refresh();

  formDialog({
    title: existing ? 'Editar objetivo' : 'Nuevo objetivo',
    wide: true,
    body: [
      el('div', { class: 'grid-form' }, field('Título', title), field('Área', area), field('Tipo', type), el('datalist', { id: 'goal-areas' }, areas.map((a) => el('option', { value: a })))),
      box,
      el('div', { class: 'grid-form' }, field('Inicio', start), field('Fecha límite', due, 'Opcional'), existing && field('Estado', status)),
      field('Hitos', milestones, 'Uno por línea'),
      field('Notas', description),
    ],
    submit: async () => {
      const t = type.value;
      const numeric = t === 'number' || t === 'linked';
      const old = new Map((goal.milestones ?? []).map((m) => [m.title, m]));
      const fields = {
        title: title.value.trim(),
        description: description.value.trim(),
        area: area.value.trim(),
        type: t,
        direction: numeric ? direction.value : 'increase',
        unit: t === 'linked' ? (getMetric(metric.value)?.unit ?? '') : unit.value.trim(),
        startValue: t === 'number' ? parseNumber(startValue.value || '0') : 0,
        targetValue: numeric ? parseNumber(target.value) : null,
        metric: t === 'linked' ? { id: metric.value, params: Object.fromEntries(Object.entries(params).filter(([, s]) => s.value).map(([k, s]) => [k, s.value])) } : null,
        habit: t === 'habit' ? { timesPerPeriod: Number(times.value), period: period.value } : null,
        startDate: start.value,
        dueDate: due.value || null,
        status: status.value,
        milestones: [...new Set(milestones.value.split('\n').map((s) => s.trim()).filter(Boolean))].map((m) => old.get(m) ?? { id: newId('m'), title: m, done: false }),
      };
      const errors = validateGoal(fields);
      if (errors.length) return errors;
      if (existing) await patch('goals', goal.id, (g) => ({ ...g, ...fields }));
      else await upsert('goals', { ...goal, ...fields });
      return undefined;
    },
    danger: existing && {
      label: 'Borrar',
      run: async () => {
        if (!(await confirmDialog('Borrar objetivo', `Se borrará "${goal.title}" con todos sus check-ins.`, { label: 'Borrar', danger: true }))) return false;
        await remove('goals', goal.id);
        navigate('#/goals');
        return true;
      },
    },
  });
}

function progressChart(goal, ctx, unit) {
  if (goal.type !== 'number' && goal.type !== 'linked') return null;
  const start = goal.direction === 'limit' ? 0 : (goal.startValue ?? 0);
  const points = goal.type === 'linked' ? goalMetricSeries(goal, ctx.state, ctx.now) : [{ date: goal.startDate, value: goal.startValue ?? 0 }, ...sortedCheckins(goal)];
  if (!points.length) return null;
  const x = (day) => diffDays(goal.startDate, day);
  const dayLabel = (n) => formatDay(new Date(Date.parse(`${goal.startDate}T12:00:00Z`) + n * 86_400_000).toISOString());
  const expectedLabel = goal.direction === 'limit' ? 'Máximo previsto' : 'Esperado';
  return el(
    'section',
    { class: 'card' },
    el('h2', {}, `Progreso${unit ? ` (${unit})` : ''}`),
    chart({
      label: `Progreso real frente al esperado de ${goal.title}`,
      height: 260,
      head: ['Fecha', 'Valor'],
      rows: points.map((p) => [formatDay(p.date), numberFmt.format(p.value)]),
      config: () => ({
        type: 'line',
        data: {
          datasets: [
            { label: 'Real', data: points.map((p) => ({ x: x(p.date), y: p.value })), borderColor: cssVar('--series-1'), backgroundColor: cssVar('--series-1'), borderWidth: 2, pointRadius: points.length > 20 ? 0 : 4, pointHoverRadius: 6 },
            ...(goal.dueDate ? [{ label: expectedLabel, data: [{ x: 0, y: start }, { x: x(goal.dueDate), y: goal.targetValue }], borderColor: cssVar('--text-2'), backgroundColor: cssVar('--text-2'), borderWidth: 2, borderDash: [5, 5], pointRadius: 0 }] : []),
          ],
        },
        options: {
          interaction: { mode: 'nearest', axis: 'x', intersect: false },
          scales: { x: { type: 'linear', min: 0, max: goal.dueDate ? Math.max(1, x(goal.dueDate)) : undefined, grid: { display: false }, ticks: { maxTicksLimit: 7, precision: 0, callback: dayLabel } }, y: { ticks: { maxTicksLimit: 6 } } },
          plugins: { legend: { labels: { boxHeight: 2 } }, tooltip: { callbacks: { title: ([item]) => dayLabel(item.parsed.x) } } },
        },
      }),
    }),
  );
}

function detail(goal, ctx) {
  const ev = evaluate(goal, ctx.state, ctx.now);
  const { label, tone } = HEALTH[ev.state];
  const unit = unitOf(goal, ctx.state);
  const checkins = (goal.checkins ?? []).map((c, i) => ({ ...c, i })).sort((a, b) => b.date.localeCompare(a.date) || b.i - a.i);
  return [
    el('p', {}, el('a', { href: '#/goals' }, '← Objetivos')),
    el('div', { class: 'page-head' }, el('h1', {}, goal.title), pill(label, tone), goal.type === 'habit' && button('Otro día', () => checkinDialog(goal, ctx.today)), quickAction(goal, ev, ctx.today), button('Editar', () => goalForm(goal, ctx))),
    el(
      'section',
      { class: 'card' },
      progressBar(ev.progress, tone, { marker: ev.expected }),
      el('strong', {}, headline(goal, ev, unit)),
      el('p', { class: 'muted' }, [daysText(ev), projectionText(goal, ev)].filter(Boolean).join(' · ')),
      goal.description && el('p', { class: 'pre' }, goal.description),
    ),
    progressChart(goal, ctx, unit),
    goal.milestones?.length > 0 &&
      el(
        'section',
        { class: 'card' },
        el('h2', {}, 'Hitos'),
        goal.milestones.map((m) => checkbox(m.title, m.done, { onchange: guard((e) => { const done = e.target.checked; return patch('goals', goal.id, (g) => ({ ...g, milestones: g.milestones.map((x) => (x.id === m.id ? { ...x, done } : x)) })); }) })),
      ),
    checkins.length > 0 &&
      el(
        'section',
        { class: 'card' },
        el('h2', {}, 'Historial de check-ins'),
        table(
          ['Fecha', goal.type === 'number' ? 'Valor' : 'Hecho', 'Nota', ''],
          checkins.map((c) =>
            el('tr', {}, el('td', {}, formatDay(c.date)), el('td', {}, goal.type === 'number' ? numberFmt.format(c.value) : '✓'), el('td', { class: 'wrap' }, c.note),
              el('td', { class: 'num' }, button('Borrar', guard(() => patch('goals', goal.id, (g) => { const i = g.checkins.findLastIndex((x) => x.date === c.date && x.value === c.value && x.note === c.note); return { ...g, checkins: g.checkins.filter((_, k) => k !== i) }; })), { kind: 'small ghost', 'aria-label': `Borrar check-in del ${formatDay(c.date)}` }))),
          ),
        ),
      ),
  ];
}

export function renderGoals(ctx) {
  const { state, rest, alerts, rerender } = ctx;
  if (rest[0]) {
    const goal = state.goals.find((g) => g.id === rest[0]);
    return goal ? detail(goal, ctx) : emptyState('Este objetivo no existe', 'Puede que lo hayas borrado.', el('a', { class: 'btn', href: '#/goals' }, 'Ver objetivos'));
  }
  const add = button('Nuevo objetivo', () => goalForm(null, ctx), { kind: 'primary' });
  const critical = alerts.list.filter((a) => a.severity === 'critical');
  const areas = [...new Set(state.goals.map((g) => g.area).filter(Boolean))].sort();
  if (!areas.includes(filters.area)) filters.area = '';
  const shown = state.goals
    .map((g) => [g, evaluate(g, state, ctx.now)])
    .filter(([g, ev]) => (!filters.area || g.area === filters.area) && (!filters.status || g.status === filters.status) && (!filters.risk || AT_RISK.has(ev.state)))
    .sort(([a, x], [b, y]) => AT_RISK.has(y.state) - AT_RISK.has(x.state) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
  const setFilter = (key, value) => {
    filters[key] = value;
    rerender();
  };
  return [
    critical.length > 0 && el('section', { class: 'card', 'aria-label': 'Alertas críticas' }, critical.map((a) => alertItem(a))),
    el('div', { class: 'page-head' }, el('h1', {}, 'Objetivos'), add),
    state.goals.length === 0
      ? emptyState('Todavía no hay objetivos', 'Crea uno manual o vincúlalo a una métrica de Empleo, Finanzas o GitHub para que avance solo.')
      : [
          el(
            'div',
            { class: 'row' },
            select([['', 'Todas las áreas'], ...areas.map((a) => [a, a])], filters.area, { id: 'goal-area', 'aria-label': 'Área', onchange: (e) => setFilter('area', e.target.value) }),
            select([['', 'Cualquier estado'], ...Object.entries(STATUSES)], filters.status, { id: 'goal-status', 'aria-label': 'Estado', onchange: (e) => setFilter('status', e.target.value) }),
            checkbox('Solo en riesgo', filters.risk, { id: 'goal-risk', onchange: (e) => setFilter('risk', e.target.checked) }),
          ),
          shown.length ? el('div', { class: 'cards' }, shown.map(([g, ev]) => goalCard(g, ev, ctx))) : emptyState('Ninguno coincide', 'Cambia los filtros para ver más objetivos.'),
        ],
  ];
}
