import { heatLevel, heatmap, isFailure, REPO_STATES, repoState, streaks, weekComparison } from './github.logic.js';
import { update } from '../../core/storage.js';
import { button, emptyState, field, formDialog, guard, pill, select, stat, table, toast } from '../../core/ui.js';
import { daysSince, formatDateTime, formatDay } from '../../core/utils/dates.js';
import { el } from '../../core/utils/dom.js';

const ui = { filter: 'active', syncing: false };

/** Pide al service worker que sincronice. Devuelve { ok, error }. */
export const requestSync = () => chrome.runtime.sendMessage({ type: 'github.sync' });

const setMeta = (repo, change) => update('github.repoMeta', (all) => ({ ...all, [repo]: { state: null, nextStep: '', staleDays: null, ...all[repo], ...change } }));

function ciCell(run) {
  if (!run) return el('span', { class: 'muted' }, '—');
  const [label, tone] = isFailure(run) ? ['Roto', 'critical'] : run.conclusion === 'success' ? ['OK', 'good'] : [run.conclusion ?? 'En curso', 'neutral'];
  return el('a', { href: run.url, target: '_blank', rel: 'noopener noreferrer', style: { 'text-decoration': 'none' } }, pill(label, tone));
}

function thresholdForm(repo, meta, fallback) {
  const days = el('input', { type: 'number', min: 1, value: meta?.staleDays ?? '', placeholder: String(fallback) });
  formDialog({
    title: repo.fullName,
    body: field('Avisar tras estos días sin push', days, `Vacío: ${fallback}, el valor de Ajustes`),
    submit: async () => {
      const n = days.value ? Number(days.value) : null;
      if (n !== null && (!Number.isInteger(n) || n < 1)) return ['Escribe un número entero mayor que 0.'];
      await setMeta(repo.fullName, { staleDays: n });
      return undefined;
    },
  });
}

function repoTable(ctx, cache) {
  const { state, now } = ctx;
  const meta = state['github.repoMeta'];
  const withState = (cache.repos ?? []).map((r) => ({ ...r, state: repoState(r, meta[r.fullName], now) }));
  const repos = withState.filter((r) => !ui.filter || r.state === ui.filter);
  const prs = Map.groupBy(cache.openPRs ?? [], (p) => p.repo);
  return el(
    'section',
    { class: 'card' },
    el('div', { class: 'row' }, el('h2', { class: 'grow' }, 'Repos'), select([['active', 'Activos'], ['paused', 'En pausa'], ['archived', 'Archivados'], ['', 'Todos']], ui.filter, { id: 'repo-filter', 'aria-label': 'Filtrar repos', onchange: (e) => { ui.filter = e.target.value; ctx.rerender(); } })),
    repos.length
      ? table(
          ['Repo', 'Estado', 'Último push', 'Sin actividad', 'CI', 'Issues y PRs', 'Tus PRs', 'Siguiente paso'],
          repos.map((r) => {
            const m = meta[r.fullName];
            const limit = m?.staleDays ?? state.settings.github.staleRepoDays;
            const idle = r.pushedAt ? daysSince(r.pushedAt, now) : null;
            const stale = r.state === 'active' && idle !== null && idle > limit;
            return el(
              'tr',
              {},
              el('td', {}, el('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, r.fullName), r.private && el('span', { class: 'muted small' }, ' · privado')),
              el('td', {}, select(Object.entries(REPO_STATES), r.state, { 'aria-label': `Estado de ${r.fullName}`, onchange: guard((e) => setMeta(r.fullName, { state: e.target.value })) })),
              el('td', {}, formatDay(r.pushedAt)),
              el('td', {}, el('button', { type: 'button', class: 'btn small ghost', title: 'Cambiar umbral', onclick: () => thresholdForm(r, m, state.settings.github.staleRepoDays) }, idle === null ? '—' : stale ? pill(`${idle} días`, 'warning') : `${idle} días`)),
              el('td', {}, ciCell(r.lastRun)),
              el('td', {}, r.openIssues),
              el('td', {}, prs.get(r.fullName)?.length ?? 0),
              el('td', {}, el('input', { value: m?.nextStep ?? '', placeholder: '¿Qué toca ahora?', 'aria-label': `Siguiente paso de ${r.fullName}`, onchange: guard((e) => { e.target.defaultValue = e.target.value; return setMeta(r.fullName, { nextStep: e.target.value.trim() }); }) })),
            );
          }),
        )
      : el('p', { class: 'muted' }, 'Ningún repo con ese filtro.'),
  );
}

function issueList(title, items, now) {
  return el(
    'section',
    { class: 'card' },
    el('h2', {}, `${title} (${items.length})`),
    items.length
      ? el('ul', { class: 'plain' }, items.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt)).map((i) => el('li', {}, el('a', { href: i.url, target: '_blank', rel: 'noopener noreferrer' }, i.title), el('p', { class: 'muted small' }, `${i.repo}#${i.number} · hace ${daysSince(i.createdAt, now)} días`))))
      : el('p', { class: 'muted' }, 'Nada abierto.'),
  );
}

export function renderGitHub(ctx) {
  const { state, today, now } = ctx;
  const cache = state['github.cache'];
  const refresh = button(ui.syncing ? 'Refrescando…' : 'Refrescar ahora', guard(async () => {
    ui.syncing = true;
    ctx.rerender();
    try {
      const result = await requestSync();
      toast(result?.ok ? 'GitHub actualizado' : (result?.error ?? 'No se pudo refrescar'), { tone: result?.ok ? 'neutral' : 'critical' });
    } finally {
      ui.syncing = false;
      if (location.hash.startsWith('#/github')) document.getElementById('github-refresh')?.replaceChildren('Refrescar ahora');
      document.getElementById('github-refresh')?.removeAttribute('disabled');
    }
  }), { id: 'github-refresh', disabled: ui.syncing });
  const head = el('div', { class: 'page-head' }, el('h1', {}, 'GitHub'), cache.fetchedAt && el('span', { class: 'muted small' }, `Actualizado: ${formatDateTime(cache.fetchedAt)}`), refresh);
  const problem = cache.tokenInvalid
    ? el('section', { class: 'card', role: 'alert' }, pill('Token inválido', 'critical'), el('p', {}, 'GitHub ha rechazado el token (401), así que no se actualiza nada. ', el('a', { href: '#/settings' }, 'Pega uno nuevo en Ajustes'), '.'))
    : cache.errors?.length > 0 && el('section', { class: 'card', role: 'alert' }, pill('Actualización incompleta', 'warning'), el('p', {}, cache.errors.join(' · ')));
  if (!cache.repos) return [head, problem || emptyState('Conecta tu GitHub', 'Necesitas un token fine-grained de solo lectura. Se guarda en este navegador y solo se usa contra api.github.com.', el('a', { class: 'btn primary', href: '#/settings' }, 'Añadir token'))];

  const contributions = cache.contributions ?? [];
  const streak = streaks(contributions, today);
  const week = weekComparison(contributions, today);
  return [
    head,
    problem,
    el('div', { class: 'stats' }, stat('Racha actual', `${streak.current} días`), stat('Mejor racha', `${streak.best} días`, 'último año'), stat('Esta semana', week.current, `${week.previous} la semana anterior`)),
    el(
      'section',
      { class: 'card' },
      el('h2', {}, 'Contribuciones de las últimas 12 semanas'),
      el(
        'div',
        { class: 'heatmap', role: 'img', 'aria-label': `Contribuciones diarias: ${week.current} esta semana` },
        heatmap(contributions, today).map((days) => el('div', {}, days.map((d) => el('span', { class: `heat l${heatLevel(d.count ?? 0)}${d.count === null ? ' future' : ''}`, title: `${formatDay(d.date)}: ${d.count ?? 0}` })))),
      ),
      el('p', { class: 'row muted small' }, 'Menos', el('span', { class: 'heatmap' }, [0, 1, 2, 3, 4].map((l) => el('span', { class: `heat l${l}` }))), 'Más'),
    ),
    repoTable(ctx, cache),
    el('div', { class: 'cols' }, issueList('Tus PRs abiertos', cache.openPRs ?? [], now), issueList('Issues asignados', cache.openIssues ?? [], now)),
  ];
}
