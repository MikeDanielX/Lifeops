// Repos parados, rachas, métricas y alertas de GitHub. Sin chrome.* ni DOM.
import { addDays, daysSince, inRange, toDay, weekStart } from '../../core/utils/dates.js';

export const REPO_STATES = { active: 'Activo', paused: 'En pausa', archived: 'Archivado' };
const AUTO_PAUSE_DAYS = 90;

/** Estado manual o, si no hay, uno deducido: >90 días sin push se considera en pausa. */
export function repoState(repo, meta, now = new Date()) {
  if (meta?.state) return meta.state;
  if (repo.archived) return 'archived';
  return repo.pushedAt && daysSince(repo.pushedAt, now) <= AUTO_PAUSE_DAYS ? 'active' : 'paused';
}

export const isFailure = (run) => ['failure', 'timed_out', 'startup_failure'].includes(run?.conclusion);

/** Racha actual y mejor racha. Hoy sin contribuciones todavía no la rompe. */
export function streaks(contributions, today) {
  const active = new Set(contributions.filter((c) => c.count > 0).map((c) => c.date));
  let best = 0;
  let run = 0;
  let previous = null;
  for (const date of [...active].sort()) {
    run = previous && addDays(previous, 1) === date ? run + 1 : 1;
    best = Math.max(best, run);
    previous = date;
  }
  let current = 0;
  let day = active.has(today) ? today : addDays(today, -1);
  while (active.has(day)) {
    current++;
    day = addDays(day, -1);
  }
  return { current, best };
}

const sum = (contributions, range) => contributions.reduce((n, c) => (inRange(c.date, range) ? n + c.count : n), 0);

/** Esta semana frente a la anterior completa. */
export function weekComparison(contributions, today) {
  const start = weekStart(today);
  return { current: sum(contributions, { from: start, to: today }), previous: sum(contributions, { from: addDays(start, -7), to: addDays(start, -1) }) };
}

/** Columnas de semanas (lunes a domingo); los días futuros valen null. */
export function heatmap(contributions, today, weeks = 12) {
  const counts = new Map(contributions.map((c) => [c.date, c.count]));
  const first = addDays(weekStart(today), -7 * (weeks - 1));
  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const date = addDays(first, w * 7 + d);
      return { date, count: date > today ? null : (counts.get(date) ?? 0) };
    }),
  );
}

export const heatLevel = (count) => (count >= 10 ? 4 : count >= 6 ? 3 : count >= 3 ? 2 : count > 0 ? 1 : 0);

export const metrics = [
  {
    id: 'github.contributions',
    label: 'Contribuciones en GitHub',
    unit: 'contribuciones',
    module: 'github',
    params: [],
    compute: (state, range) => sum(state['github.cache'].contributions ?? [], range),
  },
  {
    id: 'github.activeDays',
    label: 'Días activos en GitHub',
    unit: 'días',
    module: 'github',
    params: [],
    compute: (state, range) => (state['github.cache'].contributions ?? []).filter((c) => c.count > 0 && inRange(c.date, range)).length,
  },
];

export function getAlerts(state, now, settings) {
  const cache = state['github.cache'];
  const metaByRepo = state['github.repoMeta'];
  const { staleRepoDays, oldPrDays, streakReminder } = settings.github;
  const alerts = [];
  const add = (id, severity, title, detail, dueAt) => alerts.push({ id, module: 'github', severity, title, detail, dueAt, link: '#/github' });

  if (cache.tokenInvalid) {
    add(`github.token.invalid.${cache.tokenInvalid}`, 'critical', 'Token de GitHub inválido', 'Genera otro y pégalo en Ajustes');
    alerts.at(-1).link = '#/settings';
  } else if (cache.tokenExpiresAt) {
    const left = -daysSince(cache.tokenExpiresAt, now);
    if (left <= 7) {
      add(`github.token.expires.${cache.tokenExpiresAt}`, 'warning', 'El token de GitHub caduca pronto', left > 0 ? `Quedan ${left} días` : 'Caduca hoy o ya ha caducado', cache.tokenExpiresAt);
      alerts.at(-1).link = '#/settings';
    }
  }

  for (const repo of cache.repos ?? []) {
    const meta = metaByRepo[repo.fullName];
    if (repoState(repo, meta, now) !== 'active') continue;
    if (isFailure(repo.lastRun)) add(`github.ci.${repo.fullName}.${repo.lastRun.at}`, 'critical', `CI roto: ${repo.fullName}`, 'El último run ha fallado');
    const idle = repo.pushedAt ? daysSince(repo.pushedAt, now) : null;
    if (idle !== null && idle > (meta?.staleDays ?? staleRepoDays)) {
      add(`github.stale.${repo.fullName}`, 'warning', `Repo parado: ${repo.fullName}`, `${idle} días sin push${meta?.nextStep ? ` · Siguiente paso: ${meta.nextStep}` : ''}`);
    }
  }
  for (const pr of cache.openPRs ?? []) {
    const age = daysSince(pr.createdAt, now);
    if (age > oldPrDays) add(`github.pr.${pr.repo}.${pr.number}`, 'info', `PR abierto hace ${age} días`, `${pr.repo}#${pr.number}: ${pr.title}`);
  }
  if (streakReminder && now.getHours() >= 20 && cache.contributions?.length) {
    const today = toDay(now);
    const { current } = streaks(cache.contributions, today);
    const doneToday = cache.contributions.some((c) => c.date === today && c.count > 0);
    if (current > 0 && !doneToday) add(`github.streak.${today}`, 'info', 'Tu racha está a punto de romperse', `Llevas ${current} días y hoy no hay contribuciones`);
  }
  return alerts;
}
