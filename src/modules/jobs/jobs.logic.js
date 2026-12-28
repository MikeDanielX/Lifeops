// Candidaturas: estados, URL canónica, embudo, métricas y alertas. Sin chrome.* ni DOM.
import { addDays, daysSince, diffDays, inRange, toDay, weekStart } from '../../core/utils/dates.js';

export const STATUSES = {
  saved: 'Guardada',
  applied: 'Aplicada',
  screening: 'Screening',
  interview: 'Entrevista',
  offer: 'Oferta',
  rejected: 'Rechazada',
  ghosted: 'Sin respuesta',
  withdrawn: 'Retirada',
};
export const SOURCES = { linkedin: 'LinkedIn', indeed: 'Indeed', empresa: 'Web de la empresa', referido: 'Referido', recruiter: 'Recruiter', otro: 'Otro' };
export const REMOTE = { unknown: 'Sin indicar', onsite: 'Presencial', hybrid: 'Híbrido', remote: 'Remoto' };
export const PERIODS = { year: 'año', month: 'mes', day: 'día', hour: 'hora' };

const RESPONSES = ['screening', 'interview', 'offer', 'rejected'];

/** Cambia el estado, apunta el historial y mantiene `appliedAt`. */
export function changeStatus(job, status, at = new Date().toISOString(), via = 'manual') {
  if (!(status in STATUSES)) throw new Error(`Estado desconocido: ${status}`);
  if (job.status === status) return job;
  let { appliedAt } = job;
  if (status === 'saved') appliedAt = null;
  else if (status !== 'withdrawn') appliedAt ??= at; // llegar a cualquier otro estado implica haber aplicado
  return { ...job, status, appliedAt, history: [...(job.history ?? []), { status, at, via }] };
}

export function newJob(fields, { id, at = new Date().toISOString(), via = 'manual' }) {
  const base = {
    id, company: '', role: '', url: '', canonicalUrl: null, source: 'otro', location: '', remote: 'unknown', salary: null,
    nextAction: null, interviews: [], contacts: [], interest: 3, tags: [], notes: '', descriptionSnapshot: '',
  };
  const status = fields.status ?? 'saved';
  const job = { ...base, ...fields, status: 'saved', appliedAt: null, history: [{ status: 'saved', at, via }] };
  job.canonicalUrl = canonicalizeUrl(job.url);
  // Nacer ya aplicada es un único evento, no dos.
  return status === 'saved' ? job : changeStatus({ ...job, history: [] }, status, at, via);
}

/** Corrige la fecha de aplicación, también en el historial. */
export function setAppliedAt(job, at) {
  const i = (job.history ?? []).findLastIndex((h) => h.status === 'applied');
  const history = i < 0 ? job.history : job.history.with(i, { ...job.history[i], at });
  return { ...job, appliedAt: at, history };
}

/** URL estable para deduplicar; null si no es una URL http(s). */
export function canonicalizeUrl(raw) {
  let url;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const host = url.hostname.toLowerCase();

  if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
    const id = url.searchParams.get('currentJobId') ?? url.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d+)\/?$/)?.[1];
    if (id && /^\d+$/.test(id)) return `https://www.linkedin.com/jobs/view/${id}`;
  }
  if (/(^|\.)indeed\.[a-z.]+$/.test(host)) {
    const jk = url.searchParams.get('jk') ?? url.searchParams.get('vjk');
    if (jk) return `https://${host}/viewjob?jk=${encodeURIComponent(jk)}`;
  }
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.*|trk|refId|trackingId)$/i.test(key)) url.searchParams.delete(key);
  }
  url.hash = '';
  return url.toString().replace(/\/$/, '');
}

export function sourceFromUrl(raw) {
  const canonical = canonicalizeUrl(raw);
  if (!canonical) return 'otro';
  const host = new URL(canonical).hostname;
  if (/(^|\.)linkedin\.com$/.test(host)) return 'linkedin';
  if (/(^|\.)indeed\./.test(host)) return 'indeed';
  return 'otro';
}

export function findDuplicate(jobs, url, exceptId = null) {
  const canonical = canonicalizeUrl(url);
  return canonical ? (jobs.find((j) => j.canonicalUrl === canonical && j.id !== exceptId) ?? null) : null;
}

/** Instante del último cambio de estado. */
export const statusSince = (job) => job.history?.at(-1)?.at ?? job.createdAt;

/** Historial de la candidatura vigente: lo anterior a volver a "guardada" no cuenta. */
function liveHistory(job) {
  const history = job.history ?? [];
  return history.slice(history.findLastIndex((h) => h.status === 'saved') + 1);
}
const reached = (job, statuses) => Boolean(job.appliedAt) && liveHistory(job).some((h) => statuses.includes(h.status));
export const hasResponse = (job) => reached(job, RESPONSES);

/** Embudo acumulado: cada etapa cuenta las candidaturas que llegaron al menos hasta ahí. */
export function funnel(jobs) {
  const applied = jobs.filter((j) => j.appliedAt);
  const stages = [
    ['Guardadas', jobs.length],
    ['Aplicadas', applied.length],
    ['Con respuesta', applied.filter(hasResponse).length],
    ['Entrevista', applied.filter((j) => reached(j, ['interview', 'offer'])).length],
    ['Oferta', applied.filter((j) => reached(j, ['offer'])).length],
  ];
  return stages.map(([label, count], i) => ({ label, count, pct: i === 0 ? null : stages[i - 1][1] ? count / stages[i - 1][1] : null }));
}

export function responseBySource(jobs) {
  const rows = new Map();
  for (const job of jobs.filter((j) => j.appliedAt)) {
    const row = rows.get(job.source) ?? { source: job.source, applied: 0, responses: 0 };
    row.applied++;
    if (hasResponse(job)) row.responses++;
    rows.set(job.source, row);
  }
  return [...rows.values()].map((r) => ({ ...r, rate: r.responses / r.applied })).sort((a, b) => b.applied - a.applied);
}

/** Días medios entre aplicar y la primera respuesta, o null. */
export function avgResponseDays(jobs) {
  const days = jobs.filter(hasResponse).map((j) => {
    const first = liveHistory(j).find((h) => RESPONSES.includes(h.status));
    return Math.max(0, diffDays(toDay(j.appliedAt), toDay(first.at)));
  });
  return days.length ? days.reduce((a, b) => a + b, 0) / days.length : null;
}

export function appliedPerWeek(jobs, today, weeks = 12) {
  const first = addDays(weekStart(today), -7 * (weeks - 1));
  const out = Array.from({ length: weeks }, (_, i) => ({ week: addDays(first, i * 7), count: 0 }));
  for (const job of jobs) {
    if (!job.appliedAt) continue;
    const slot = out[diffDays(first, weekStart(toDay(job.appliedAt))) / 7];
    if (slot) slot.count++;
  }
  return out;
}

/** CSV con protección frente a fórmulas de hoja de cálculo. */
export function jobsToCsv(jobs) {
  const cell = (value) => {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[";\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const head = ['Empresa', 'Puesto', 'Estado', 'Fuente', 'Ubicación', 'Modalidad', 'Salario mín.', 'Salario máx.', 'Moneda', 'Aplicada', 'Interés', 'Tags', 'URL', 'Notas'];
  const rows = jobs.map((j) => [
    j.company, j.role, STATUSES[j.status], SOURCES[j.source], j.location, REMOTE[j.remote], j.salary?.min, j.salary?.max, j.salary?.currency,
    j.appliedAt ? toDay(j.appliedAt) : '', j.interest, (j.tags ?? []).join(', '), j.url, j.notes,
  ]);
  return `\ufeff${[head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}`;
}

export const metrics = [
  {
    id: 'jobs.applied',
    label: 'Candidaturas aplicadas',
    unit: 'candidaturas',
    module: 'jobs',
    params: ['source'],
    compute: (state, range, params) =>
      state.jobs.filter((j) => j.appliedAt && inRange(toDay(j.appliedAt), range) && (!params.source || j.source === params.source)).length,
  },
];

export function getAlerts(state, now, settings) {
  const today = toDay(now);
  const { followUpDays, ghostedDays, savedStaleDays } = settings.jobs;
  const alerts = [];
  for (const job of state.jobs) {
    const name = `${job.company || 'Sin empresa'} — ${job.role || 'Sin puesto'}`;
    const add = (id, severity, title, detail, dueAt) => alerts.push({ id, module: 'jobs', severity, title: `${title}: ${name}`, detail, dueAt, link: `#/jobs/${job.id}` });
    const days = daysSince(statusSince(job), now);

    if (job.status === 'applied') {
      if (days >= ghostedDays) add(`jobs.ghosted.${job.id}`, 'info', '¿Sin respuesta?', `Aplicada hace ${days} días. Puedes pasarla a "Sin respuesta"`);
      else if (days >= followUpDays) add(`jobs.followup.${job.id}`, 'warning', 'Follow-up', `Aplicada hace ${days} días sin respuesta`);
    }
    if (job.status === 'saved' && days > savedStaleDays) add(`jobs.saved.${job.id}`, 'info', 'Guardada sin aplicar', `La guardaste hace ${days} días`);
    if (['rejected', 'ghosted', 'withdrawn'].includes(job.status)) continue;

    if (job.nextAction?.dueAt && job.nextAction.dueAt <= today) {
      const late = diffDays(job.nextAction.dueAt, today);
      add(`jobs.action.${job.id}.${job.nextAction.dueAt}`, 'warning', job.nextAction.text || 'Acción pendiente', late ? `Venció hace ${late} días` : 'Es para hoy', job.nextAction.dueAt);
    }
    for (const iv of job.interviews ?? []) {
      const ms = new Date(iv.at) - now;
      if (ms > 0 && ms <= 86_400_000) add(`jobs.interview.${job.id}.${iv.at}`, 'critical', 'Entrevista', `En ${ms < 3_600_000 ? 'menos de una hora' : `${Math.round(ms / 3_600_000)} h`}${iv.type ? ` · ${iv.type}` : ''}`, iv.at);
    }
  }
  return alerts;
}
