// Cliente de GitHub de solo lectura: ETag, paginación, rate limit y caducidad del token.
import { addDays, toDay } from '../../core/utils/dates.js';
import { repoState } from './github.logic.js';

const API = 'https://api.github.com';
const MIN_REMAINING = 100;

export class AuthError extends Error {}
export class RateLimitError extends Error {
  constructor(until) {
    super('Límite de peticiones de GitHub alcanzado');
    this.until = until;
  }
}

export function nextPage(link) {
  const url = link?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
  return url?.startsWith(`${API}/`) ? url : null; // el token solo viaja a api.github.com
}

/** '2027-04-01 00:00:00 UTC' o '2027-04-01 00:00:00 +0100' → ISO. */
export function parseExpiration(header) {
  const m = header?.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) (UTC|[+-]\d{4})$/);
  if (!m) return null;
  const zone = m[3] === 'UTC' ? 'Z' : `${m[3].slice(0, 3)}:${m[3].slice(3)}`;
  const date = new Date(`${m[1]}T${m[2]}${zone}`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export class GitHubClient {
  constructor(token, { etags = {}, fetchImpl = (...args) => fetch(...args), now = () => new Date() } = {}) {
    this.token = token;
    this.old = etags; // { url: { etag, data, next } }: datos ya recortados, para reutilizarlos con un 304
    this.etags = {};
    this.fetch = fetchImpl;
    this.now = now;
    this.tokenExpiresAt = null;
    this.pausedUntil = null;
  }

  async request(url, init = {}) {
    if (this.pausedUntil) throw new RateLimitError(this.pausedUntil);
    const res = await this.fetch(url, {
      cache: 'no-store',
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...init.headers,
      },
    });
    this.tokenExpiresAt = parseExpiration(res.headers.get('github-authentication-token-expiration')) ?? this.tokenExpiresAt;
    const remaining = res.headers.get('x-ratelimit-remaining');
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
    const resource = res.headers.get('x-ratelimit-resource') ?? 'core';

    if (res.status === 401) throw new AuthError('GitHub rechaza el token (401)');
    const retryAfter = Number(res.headers.get('retry-after'));
    if ((res.status === 403 || res.status === 429) && (remaining === '0' || retryAfter)) {
      const until = new Date(retryAfter ? this.now().getTime() + retryAfter * 1000 : reset || this.now().getTime() + 60_000).toISOString();
      // La Search API tiene su propio límite: agotarlo no debe parar el resto.
      if (resource !== 'search') this.pausedUntil = until;
      throw new RateLimitError(until);
    }
    if (remaining !== null && Number(remaining) < MIN_REMAINING && resource === 'core' && reset) this.pausedUntil = new Date(reset).toISOString();
    if (!res.ok && res.status !== 304) {
      const error = new Error(`GitHub respondió ${res.status}`);
      error.status = res.status;
      throw error;
    }
    return res;
  }

  /** GET con caché por ETag. `map` recorta la respuesta antes de guardarla. */
  async get(path, map = (x) => x) {
    const url = path.startsWith('https:') ? path : API + path;
    const cached = this.old[url];
    const res = await this.request(url, cached?.etag ? { headers: { 'If-None-Match': cached.etag } } : {});
    if (res.status === 304) {
      this.etags[url] = cached;
      return cached;
    }
    const entry = { etag: res.headers.get('etag'), data: map(await res.json()), next: nextPage(res.headers.get('link')) };
    if (entry.etag) this.etags[url] = entry;
    return entry;
  }

  async getAll(path, map, maxPages = 10) {
    const out = [];
    let url = path;
    for (let page = 0; url && page < maxPages; page++) {
      const { data, next } = await this.get(url, map);
      out.push(...data);
      url = next;
    }
    return out;
  }

  async graphql(query, variables) {
    const res = await this.request(`${API}/graphql`, { method: 'POST', body: JSON.stringify({ query, variables }) });
    const json = await res.json();
    if (json.errors?.length) throw new Error(`GraphQL: ${json.errors[0].message}`);
    return json.data;
  }
}

const CONTRIBUTIONS = `query ($from: DateTime!, $to: DateTime!) {
  viewer {
    login
    contributionsCollection(from: $from, to: $to) {
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
    }
  }
}`;

const mapRepo = (r) => ({ fullName: r.full_name, url: r.html_url, private: r.private, archived: r.archived, pushedAt: r.pushed_at, defaultBranch: r.default_branch, openIssues: r.open_issues_count });
const mapIssue = (i) => ({ repo: i.repository_url.split('/').slice(-2).join('/'), number: i.number, title: i.title, createdAt: i.created_at, url: i.html_url });
const mapRun = (json) => {
  const run = json.workflow_runs?.[0];
  return run ? { conclusion: run.conclusion, status: run.status, url: run.html_url, at: run.run_started_at ?? run.created_at } : null;
};

/** Prueba un token. Devuelve { login, tokenExpiresAt }. */
export async function testToken(token, options) {
  const client = new GitHubClient(token, options);
  const { data } = await client.get('/user', (u) => ({ login: u.login }));
  return { login: data.login, tokenExpiresAt: client.tokenExpiresAt };
}

/**
 * Sincroniza todo y devuelve la nueva caché. Cada bloque falla por separado: lo
 * que no se pueda refrescar conserva el dato anterior. Solo un 401 lo detiene.
 */
export async function syncGitHub(token, cache, repoMeta, { fetchImpl, now = new Date() } = {}) {
  if (cache.pausedUntil && new Date(cache.pausedUntil) > now) return cache;
  const client = new GitHubClient(token, { etags: cache.etags, ...(fetchImpl && { fetchImpl }), now: () => now });
  const next = { ...cache, tokenInvalid: null, errors: [] };
  const step = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      if (e instanceof AuthError) throw e;
      next.errors.push(`${label}: ${e.message}`);
    }
  };

  try {
    await step('Usuario', async () => {
      next.login = (await client.get('/user', (u) => ({ login: u.login }))).data.login;
    });
    if (next.login) {
      await step('Repos', async () => {
        const lastRuns = new Map((cache.repos ?? []).map((r) => [r.fullName, r.lastRun]));
        const repos = await client.getAll('/user/repos?affiliation=owner&sort=pushed&per_page=100', (list) => list.map(mapRepo));
        next.repos = repos.map((r) => ({ ...r, lastRun: lastRuns.get(r.fullName) ?? null }));
      });
      const search = (q) => client.getAll(`/search/issues?q=${q}&per_page=100`, (json) => json.items.map(mapIssue), 3);
      await step('PRs', async () => {
        next.openPRs = await search(`is:open+is:pr+author:${encodeURIComponent(next.login)}`);
      });
      await step('Issues', async () => {
        next.openIssues = await search(`is:open+is:issue+assignee:${encodeURIComponent(next.login)}`);
      });
      await step('Contribuciones', async () => {
        const from = `${addDays(toDay(now), -364)}T00:00:00Z`;
        const data = await client.graphql(CONTRIBUTIONS, { from, to: now.toISOString() });
        next.contributions = data.viewer.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })));
      });
      await step('CI', async () => {
        const active = (next.repos ?? []).filter((r) => repoState(r, repoMeta[r.fullName], now) === 'active');
        const runs = new Map();
        for (const repo of active) {
          try {
            runs.set(repo.fullName, (await client.get(`/repos/${repo.fullName}/actions/runs?per_page=1`, mapRun)).data);
          } catch (e) {
            // Repo sin Actions o sin permiso: se queda sin dato de CI.
            if (e.status === 403 || e.status === 404) runs.set(repo.fullName, null);
            else throw e;
          } finally {
            next.repos = next.repos.map((r) => (runs.has(r.fullName) ? { ...r, lastRun: runs.get(r.fullName) } : r));
          }
        }
      });
    }
  } catch (e) {
    if (!(e instanceof AuthError)) throw e;
    return { ...cache, tokenInvalid: now.toISOString(), errors: [e.message] };
  }

  if (next.errors.length === 0) next.fetchedAt = now.toISOString();
  // Tras una pasada incompleta se conservan los ETag que no se han vuelto a consultar.
  next.etags = next.errors.length ? { ...cache.etags, ...client.etags } : client.etags;
  next.tokenExpiresAt = client.tokenExpiresAt ?? cache.tokenExpiresAt ?? null;
  next.pausedUntil = client.pausedUntil;
  return next;
}
