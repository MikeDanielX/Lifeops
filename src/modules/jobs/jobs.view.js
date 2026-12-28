import { appliedPerWeek, avgResponseDays, canonicalizeUrl, changeStatus, findDuplicate, funnel, hasResponse, jobsToCsv, newJob, PERIODS, REMOTE, responseBySource, setAppliedAt, SOURCES, sourceFromUrl, STATUSES, statusSince } from './jobs.logic.js';
import { navigate } from '../../core/router.js';
import { patch, remove, upsert } from '../../core/storage.js';
import { button, chart, confirmDialog, cssVar, downloadFile, emptyState, field, formDialog, guard, progressBar, select, stat, subtabs, table, toast } from '../../core/ui.js';
import { daysSince, formatDateTime, formatDay, toDay } from '../../core/utils/dates.js';
import { el, mount, safeUrl } from '../../core/utils/dom.js';
import { newId } from '../../core/utils/ids.js';

const VIA = { manual: 'manual', capture: 'captura', gmail: 'Gmail' };
const ui = { status: '', source: '', tag: '', text: '', sort: 'updatedAt', dir: -1 };
const pct = (n) => (n == null ? '—' : `${Math.round(n * 100)} %`);

export function formatSalary(s) {
  if (!s || (s.min == null && s.max == null)) return '—';
  const n = new Intl.NumberFormat('es-ES');
  const range = [...new Set([s.min, s.max].filter((v) => v != null))].map((v) => n.format(v)).join(' – ');
  return `${range} ${s.currency} / ${PERIODS[s.period] ?? s.period}`;
}

const wholeNumber = (text) => {
  const digits = text.replace(/[^\d]/g, '');
  return digits ? Number(digits) : null;
};

function jobForm(existing, ctx) {
  const job = existing ?? { company: '', role: '', url: '', source: 'otro', location: '', remote: 'unknown', salary: null, status: 'saved', interest: 3, tags: [], notes: '', nextAction: null, contacts: [], interviews: [], descriptionSnapshot: '' };
  const f = {
    company: el('input', { value: job.company, autofocus: true }),
    role: el('input', { value: job.role }),
    url: el('input', { type: 'url', value: job.url }),
    source: select(Object.entries(SOURCES), job.source),
    location: el('input', { value: job.location }),
    remote: select(Object.entries(REMOTE), job.remote),
    min: el('input', { inputmode: 'numeric', value: job.salary?.min ?? '' }),
    max: el('input', { inputmode: 'numeric', value: job.salary?.max ?? '' }),
    currency: el('input', { value: job.salary?.currency ?? ctx.state.settings.baseCurrency, maxlength: 3 }),
    period: select(Object.entries(PERIODS), job.salary?.period ?? 'year'),
    status: select(Object.entries(STATUSES), job.status),
    appliedAt: el('input', { type: 'date', value: job.appliedAt ? toDay(job.appliedAt) : '', max: ctx.today }),
    interest: select([1, 2, 3, 4, 5].map((n) => [String(n), `${n} de 5`]), String(job.interest)),
    tags: el('input', { value: job.tags.join(', '), placeholder: 'kubernetes, remoto' }),
    actionText: el('input', { value: job.nextAction?.text ?? '' }),
    actionDue: el('input', { type: 'date', value: job.nextAction?.dueAt ?? '' }),
    notes: el('textarea', { value: job.notes }),
    description: el('textarea', { value: job.descriptionSnapshot, maxlength: 20000 }),
  };
  f.url.addEventListener('change', () => {
    if (f.source.value === 'otro') f.source.value = sourceFromUrl(f.url.value);
  });
  formDialog({
    title: existing ? 'Editar candidatura' : 'Nueva candidatura',
    wide: true,
    body: [
      el('div', { class: 'grid-form' }, field('Empresa', f.company), field('Puesto', f.role), field('URL', f.url), field('Fuente', f.source), field('Ubicación', f.location), field('Modalidad', f.remote)),
      el('div', { class: 'grid-form' }, field('Salario mín.', f.min), field('Salario máx.', f.max), field('Moneda', f.currency), field('Periodo', f.period)),
      el('div', { class: 'grid-form' }, field('Estado', f.status), field('Fecha de aplicación', f.appliedAt, 'Vacía: hoy, al pasar a Aplicada'), field('Interés', f.interest), field('Tags', f.tags, 'Separados por comas')),
      el('div', { class: 'grid-form' }, field('Próxima acción', f.actionText), field('Para el', f.actionDue)),
      field('Notas', f.notes),
      field('Descripción de la oferta', f.description),
    ],
    submit: async () => {
      const errors = [];
      if (!f.company.value.trim()) errors.push('Escribe la empresa.');
      if (!f.role.value.trim()) errors.push('Escribe el puesto.');
      if (f.url.value.trim() && !canonicalizeUrl(f.url.value)) errors.push('La URL debe empezar por http:// o https://.');
      const duplicate = findDuplicate(ctx.state.jobs, f.url.value, existing?.id);
      if (duplicate) errors.push(`Ya tienes esta oferta guardada: ${duplicate.company} — ${duplicate.role}.`);
      const [min, max] = [wholeNumber(f.min.value), wholeNumber(f.max.value)];
      if (min != null && max != null && min > max) errors.push('El salario mínimo es mayor que el máximo.');
      if (f.actionText.value.trim() && !f.actionDue.value) errors.push('Pon fecha a la próxima acción.');
      if (errors.length) return errors;

      const fields = {
        company: f.company.value.trim(), role: f.role.value.trim(), url: f.url.value.trim(), canonicalUrl: canonicalizeUrl(f.url.value), source: f.source.value,
        location: f.location.value.trim(), remote: f.remote.value,
        salary: min == null && max == null ? null : { min, max, currency: f.currency.value.trim().toUpperCase() || 'EUR', period: f.period.value },
        interest: Number(f.interest.value), tags: [...new Set(f.tags.value.split(',').map((t) => t.trim()).filter(Boolean))], notes: f.notes.value.trim(), descriptionSnapshot: f.description.value.trim(),
        nextAction: f.actionDue.value ? { text: f.actionText.value.trim() || 'Acción pendiente', dueAt: f.actionDue.value } : null,
      };
      const finish = (j) => {
        const day = f.appliedAt.value;
        return j.appliedAt && day && day !== toDay(j.appliedAt) ? setAppliedAt(j, new Date(`${day}T12:00:00`).toISOString()) : j;
      };
      if (existing) await patch('jobs', job.id, (j) => finish(changeStatus({ ...j, ...fields }, f.status.value)));
      else await upsert('jobs', finish(newJob({ ...fields, status: f.status.value }, { id: newId('j') })));
      return undefined;
    },
    danger: existing && {
      label: 'Borrar',
      run: async () => {
        if (!(await confirmDialog('Borrar candidatura', `Se borrará ${job.company} — ${job.role} con su historial.`, { label: 'Borrar', danger: true }))) return false;
        await remove('jobs', job.id);
        navigate('#/jobs');
        return true;
      },
    },
  });
}

/** Mueve de estado con opción de deshacer. */
const move = guard(async (job, status) => {
  if (job.status === status) return;
  await patch('jobs', job.id, (j) => changeStatus(j, status));
  toast(`${job.company}: ${STATUSES[status]}`, { action: { label: 'Deshacer', run: guard(() => patch('jobs', job.id, (j) => ({ ...j, status: job.status, appliedAt: job.appliedAt, history: job.history }))) } });
});

function kanban(ctx, base) {
  const column = ([status, label]) => {
    const jobs = ctx.state.jobs.filter((j) => j.status === status).sort((a, b) => b.interest - a.interest || statusSince(b).localeCompare(statusSince(a)));
    const col = el(
      'section',
      {
        class: 'kanban-col',
        'aria-label': label,
        ondragover: (e) => {
          e.preventDefault();
          col.classList.add('over');
        },
        ondragleave: (e) => !col.contains(e.relatedTarget) && col.classList.remove('over'),
        ondrop: (e) => {
          e.preventDefault();
          col.classList.remove('over');
          const job = ctx.state.jobs.find((j) => j.id === e.dataTransfer.getData('text/plain'));
          if (job) move(job, status);
        },
      },
      el('h3', {}, label, el('span', { class: 'muted' }, jobs.length)),
      jobs.map((job) => {
        const days = daysSince(statusSince(job), ctx.now);
        const due = job.nextAction && job.nextAction.dueAt <= ctx.today;
        return el(
          'a',
          { class: 'job-card', href: `${base}/${job.id}`, draggable: true, ondragstart: (e) => { e.dataTransfer.setData('text/plain', job.id); e.dataTransfer.effectAllowed = 'move'; } },
          el('strong', {}, job.company),
          el('span', {}, job.role),
          el('span', { class: 'muted small' }, `${days === 0 ? 'Hoy' : `${days} d`} · interés ${job.interest}/5`),
          job.nextAction && el('span', { class: 'small' }, `${due ? '⏰' : '📌'} ${job.nextAction.text}`),
        );
      }),
    );
    return col;
  };
  return el('div', { class: 'kanban', dataset: { scroll: 'kanban' } }, Object.entries(STATUSES).map(column));
}

function tableView(ctx) {
  const { jobs } = ctx.state;
  const box = el('div', { class: 'stack' });
  const columns = [['company', 'Empresa'], ['role', 'Puesto'], ['status', 'Estado'], ['source', 'Fuente'], ['location', 'Ubicación'], ['appliedAt', 'Aplicada'], ['interest', 'Interés'], ['updatedAt', 'Actualizada']];
  const filtered = () => {
    const q = ui.text.trim().toLowerCase();
    const order = Object.keys(STATUSES);
    const key = (j) => (ui.sort === 'status' ? order.indexOf(j.status) : (j[ui.sort] ?? ''));
    return jobs
      .filter((j) => (!ui.status || j.status === ui.status) && (!ui.source || j.source === ui.source) && (!ui.tag || j.tags.includes(ui.tag)))
      .filter((j) => !q || [j.company, j.role, j.location, j.notes, ...j.tags].join(' ').toLowerCase().includes(q))
      .sort((a, b) => {
        const [x, y] = [key(a), key(b)];
        return ui.dir * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'es'));
      });
  };
  const draw = () => {
    const list = filtered();
    const head = columns.map(([id, label]) =>
      el('th', { 'aria-sort': ui.sort === id ? (ui.dir > 0 ? 'ascending' : 'descending') : null }, el('button', { type: 'button', onclick: () => { ui.dir = ui.sort === id ? -ui.dir : 1; ui.sort = id; draw(); } }, label, ui.sort === id ? (ui.dir > 0 ? ' ↑' : ' ↓') : '')),
    );
    mount(
      box,
      list.length
        ? table(head, list.map((j) => el('tr', {}, el('td', {}, el('a', { href: `#/jobs/table/${j.id}` }, j.company)), el('td', { class: 'wrap' }, j.role), el('td', {}, STATUSES[j.status]), el('td', {}, SOURCES[j.source]), el('td', {}, j.location), el('td', {}, formatDay(j.appliedAt)), el('td', {}, `${j.interest}/5`), el('td', {}, formatDay(j.updatedAt)))))
        : emptyState('Ninguna coincide', 'Cambia los filtros para ver más candidaturas.'),
    );
  };
  draw();
  const bind = (key) => ({ onchange: (e) => { ui[key] = e.target.value; draw(); } });
  const tags = [...new Set(jobs.flatMap((j) => j.tags))].sort();
  return [
    el(
      'div',
      { class: 'row' },
      el('input', { id: 'job-search', type: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar', value: ui.text, oninput: (e) => { ui.text = e.target.value; e.target.defaultValue = ui.text; draw(); } }),
      select([['', 'Cualquier estado'], ...Object.entries(STATUSES)], ui.status, { 'aria-label': 'Estado', ...bind('status') }),
      select([['', 'Todas las fuentes'], ...Object.entries(SOURCES)], ui.source, { 'aria-label': 'Fuente', ...bind('source') }),
      tags.length > 0 && select([['', 'Todos los tags'], ...tags.map((t) => [t, t])], ui.tag, { 'aria-label': 'Tag', ...bind('tag') }),
      el('span', { class: 'grow' }),
      button('Exportar CSV', () => downloadFile(`candidaturas-${ctx.today}.csv`, jobsToCsv(filtered()), 'text/csv')),
    ),
    box,
  ];
}

function metricsView(ctx) {
  const { jobs } = ctx.state;
  const stages = funnel(jobs);
  const applied = jobs.filter((j) => j.appliedAt);
  const avg = avgResponseDays(jobs);
  const weeks = appliedPerWeek(jobs, ctx.today);
  return [
    el('div', { class: 'stats' }, stat('Aplicadas', applied.length), stat('Tasa de respuesta', pct(applied.length ? applied.filter(hasResponse).length / applied.length : null)), stat('Primera respuesta', avg == null ? '—' : `${avg.toFixed(1).replace('.', ',')} días`, 'de media')),
    el(
      'div',
      { class: 'cols' },
      el('section', { class: 'card' }, el('h2', {}, 'Embudo'), stages.map((s) => el('div', { class: 'funnel-row' }, el('span', {}, s.label), progressBar(stages[0].count ? s.count / stages[0].count : 0, '', { label: s.label }), el('span', { class: 'num' }, s.count, s.pct != null && el('span', { class: 'muted' }, ` · ${pct(s.pct)}`)))), el('p', { class: 'muted small' }, 'El % es respecto a la etapa anterior.')),
      el('section', { class: 'card' }, el('h2', {}, 'Respuesta por fuente'), applied.length ? table(['Fuente', 'Aplicadas', 'Respuestas', 'Tasa'], responseBySource(jobs).map((r) => el('tr', {}, el('td', {}, SOURCES[r.source]), el('td', {}, r.applied), el('td', {}, r.responses), el('td', {}, pct(r.rate))))) : el('p', { class: 'muted' }, 'Aún no has aplicado a ninguna.')),
    ),
    el(
      'section',
      { class: 'card' },
      el('h2', {}, 'Candidaturas por semana'),
      chart({
        label: 'Candidaturas aplicadas por semana en las últimas 12 semanas',
        head: ['Semana del', 'Aplicadas'],
        rows: weeks.map((w) => [formatDay(w.week), w.count]),
        config: () => ({
          type: 'bar',
          data: { labels: weeks.map((w) => formatDay(w.week).replace(/ \d{4}$/, '')), datasets: [{ label: 'Aplicadas', data: weeks.map((w) => w.count), backgroundColor: cssVar('--series-1'), borderRadius: 4, maxBarThickness: 32 }] },
          options: { plugins: { legend: { display: false } }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, suggestedMax: 4, ticks: { precision: 0 } } } },
        }),
      }),
    ),
  ];
}

function interviewDialog(job) {
  const at = el('input', { type: 'datetime-local' });
  const type = el('input', { placeholder: 'técnica, RRHH…' });
  const who = el('input', {});
  const notes = el('textarea', {});
  formDialog({
    title: 'Añadir entrevista',
    body: [el('div', { class: 'grid-form' }, field('Fecha y hora', at), field('Tipo', type), field('Con', who)), field('Notas', notes)],
    submit: async () => {
      if (!at.value) return ['Indica la fecha y la hora.'];
      await patch('jobs', job.id, (j) => ({ ...j, interviews: [...j.interviews, { at: new Date(at.value).toISOString(), type: type.value.trim(), with: who.value.trim(), notes: notes.value.trim() }].sort((a, b) => a.at.localeCompare(b.at)) }));
      return undefined;
    },
  });
}

function contactDialog(job) {
  const f = { name: el('input', {}), role: el('input', {}), email: el('input', { type: 'email' }), linkedin: el('input', { type: 'url' }) };
  formDialog({
    title: 'Añadir contacto',
    body: el('div', { class: 'grid-form' }, field('Nombre', f.name), field('Rol', f.role), field('Email', f.email), field('LinkedIn', f.linkedin)),
    submit: async () => {
      if (!f.name.value.trim()) return ['Escribe el nombre.'];
      await patch('jobs', job.id, (j) => ({ ...j, contacts: [...j.contacts, Object.fromEntries(Object.entries(f).map(([k, n]) => [k, n.value.trim()]))] }));
      return undefined;
    },
  });
}

const dropFrom = (job, key, item) => guard(() => patch('jobs', job.id, (j) => { const i = j[key].findIndex((x) => JSON.stringify(x) === JSON.stringify(item)); return { ...j, [key]: j[key].filter((_, k) => k !== i) }; }));

function drawer(job, ctx, back) {
  const fact = (label, value) => value && [el('dt', {}, label), el('dd', {}, value)];
  return el(
    'aside',
    { class: 'drawer', 'aria-label': `${job.company} — ${job.role}`, dataset: { scroll: `job-${job.id}` } },
    el('div', { class: 'row' }, el('a', { class: 'btn ghost', href: back }, '✕ Cerrar'), el('span', { class: 'grow' }), button('Editar', () => jobForm(job, ctx))),
    el('div', {}, el('h1', {}, job.role), el('p', {}, job.company)),
    field('Estado', select(Object.entries(STATUSES), job.status, { id: 'job-status', onchange: (e) => move(job, e.target.value) })),
    el(
      'dl',
      { class: 'facts' },
      fact('Oferta', safeUrl(job.url) && el('a', { href: job.url, target: '_blank', rel: 'noopener noreferrer' }, 'Abrir')),
      fact('Fuente', SOURCES[job.source]),
      fact('Ubicación', [job.location, job.remote !== 'unknown' && REMOTE[job.remote]].filter(Boolean).join(' · ')),
      fact('Salario', job.salary && formatSalary(job.salary)),
      fact('Aplicada', job.appliedAt && formatDay(job.appliedAt)),
      fact('Interés', `${job.interest} de 5`),
      fact('Tags', job.tags.join(', ')),
    ),
    job.nextAction && el('section', {}, el('h2', {}, 'Próxima acción'), el('div', { class: 'row' }, el('span', { class: 'grow' }, `${job.nextAction.text} · ${formatDay(job.nextAction.dueAt)}`), button('Hecha', guard(() => patch('jobs', job.id, { nextAction: null })), { kind: 'small' }))),
    job.notes && el('section', {}, el('h2', {}, 'Notas'), el('p', { class: 'pre' }, job.notes)),
    el(
      'section',
      {},
      el('div', { class: 'row' }, el('h2', { class: 'grow' }, 'Entrevistas'), button('Añadir', () => interviewDialog(job), { kind: 'small' })),
      el('ul', { class: 'plain' }, job.interviews.map((i) => el('li', { class: 'row' }, el('span', { class: 'grow' }, [formatDateTime(i.at), i.type, i.with].filter(Boolean).join(' · '), i.notes && el('p', { class: 'muted small pre' }, i.notes)), button('Quitar', dropFrom(job, 'interviews', i), { kind: 'small ghost' })))),
    ),
    el(
      'section',
      {},
      el('div', { class: 'row' }, el('h2', { class: 'grow' }, 'Contactos'), button('Añadir', () => contactDialog(job), { kind: 'small' })),
      el('ul', { class: 'plain' }, job.contacts.map((c) => el('li', { class: 'row' }, el('span', { class: 'grow' }, [c.name, c.role, c.email].filter(Boolean).join(' · '), safeUrl(c.linkedin) && [' · ', el('a', { href: c.linkedin, target: '_blank', rel: 'noopener noreferrer' }, 'LinkedIn')]), button('Quitar', dropFrom(job, 'contacts', c), { kind: 'small ghost' })))),
    ),
    el('section', {}, el('h2', {}, 'Historial'), el('ul', { class: 'plain' }, job.history.toReversed().map((h) => el('li', {}, STATUSES[h.status], el('span', { class: 'muted small' }, ` · ${formatDateTime(h.at)} · ${VIA[h.via] ?? h.via}`))))),
    job.descriptionSnapshot && el('details', {}, el('summary', {}, 'Descripción guardada'), el('p', { class: 'pre small' }, job.descriptionSnapshot)),
  );
}

export function renderJobs(ctx) {
  const { state, rest } = ctx;
  const mode = ['table', 'metrics'].includes(rest[0]) ? rest[0] : 'board';
  const base = mode === 'board' ? '#/jobs' : `#/jobs/${mode}`;
  const id = mode === 'board' ? rest[0] : rest[1];
  const job = id && state.jobs.find((j) => j.id === id);
  return [
    el('div', { class: 'page-head' }, el('h1', {}, 'Empleo'), subtabs([['#/jobs', 'Tablero', 'board'], ['#/jobs/table', 'Tabla', 'table'], ['#/jobs/metrics', 'Métricas', 'metrics']], mode), button('Nueva candidatura', () => jobForm(null, ctx), { kind: 'primary' })),
    state.jobs.length === 0
      ? emptyState('Todavía no hay candidaturas', 'Añade una a mano o abre una oferta y pulsa el icono de LifeOps → "Guardar esta oferta".')
      : mode === 'table' ? tableView(ctx) : mode === 'metrics' ? metricsView(ctx) : kanban(ctx, base),
    id && !job && el('p', { class: 'muted' }, 'Esa candidatura ya no existe.'),
    job && drawer(job, ctx, base),
  ];
}
