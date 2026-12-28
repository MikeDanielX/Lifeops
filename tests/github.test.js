import assert from 'node:assert/strict';
import test from 'node:test';
import { nextPage, parseExpiration, syncGitHub } from '../src/modules/github/github.api.js';
import { getAlerts, repoState, streaks, weekComparison } from '../src/modules/github/github.logic.js';
import { makeState } from './helpers.js';

const now = new Date('2027-01-05T12:00:00Z');
const API = 'https://api.github.com';

function server({ status = {}, headers = {} } = {}) {
  const calls = [];
  const repo = (name) => ({ full_name: name, html_url: `https://github.com/${name}`, private: false, archived: false, pushed_at: '2027-01-04T10:00:00Z', default_branch: 'main', open_issues_count: 0 });
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const path = url.replace(API, '');
    const h = { etag: `"${path}"`, 'x-ratelimit-remaining': '4000', 'github-authentication-token-expiration': '2027-04-01 00:00:00 UTC', ...headers };
    const key = Object.keys(status).find((k) => path.startsWith(k));
    if (key) return new Response('{}', { status: status[key], headers: h });
    if (init.headers['If-None-Match'] === h.etag) return new Response(null, { status: 304, headers: h });
    let body = { items: [] };
    if (path === '/user') body = { login: 'yo' };
    else if (path.startsWith('/user/repos') && !path.includes('page=2')) {
      h.link = `<${url}&page=2>; rel="next", <${url}&page=2>; rel="last"`;
      body = [repo('yo/a')];
    } else if (path.startsWith('/user/repos')) body = [repo('yo/b')];
    else if (path.includes('/actions/runs')) body = { workflow_runs: [{ conclusion: 'failure', status: 'completed', html_url: 'https://github.com/x', created_at: '2027-01-04T10:05:00Z' }] };
    else if (path === '/graphql') body = { data: { viewer: { contributionsCollection: { contributionCalendar: { weeks: [{ contributionDays: [{ date: '2027-01-04', contributionCount: 5 }] }] } } } } };
    return Response.json(body, { headers: h });
  };
  return { fetchImpl, calls };
}

test('sincroniza con paginación y reutiliza la caché con 304', async () => {
  const first = await syncGitHub('t', {}, {}, { ...server(), now });
  assert.deepEqual(first.errors, []);
  assert.deepEqual(first.repos.map((r) => r.fullName), ['yo/a', 'yo/b']);
  assert.equal(first.repos[0].lastRun.conclusion, 'failure');
  assert.equal(first.tokenExpiresAt, '2027-04-01T00:00:00.000Z');
  assert.ok(!JSON.stringify(first).includes('Bearer'));
  const second = await syncGitHub('t', first, {}, { ...server(), now });
  assert.deepEqual(second.repos, first.repos);
  assert.deepEqual(second.contributions, [{ date: '2027-01-04', count: 5 }]);
});

test('401 marca el token y conserva los datos', async () => {
  const cache = { login: 'yo', repos: [{ fullName: 'yo/a' }] };
  const out = await syncGitHub('t', cache, {}, { ...server({ status: { '/user': 401 } }), now });
  assert.ok(out.tokenInvalid);
  assert.deepEqual(out.repos, cache.repos);
  const alerts = getAlerts(await makeState({ 'github.cache': out }), now, (await makeState()).settings);
  assert.ok(alerts.some((a) => a.severity === 'critical' && a.id.startsWith('github.token.invalid')));
});

test('un repo sin Actions no rompe el resto', async () => {
  const out = await syncGitHub('t', {}, {}, { ...server({ status: { '/repos/yo/a': 404 } }), now });
  assert.deepEqual(out.errors, []);
  assert.deepEqual(out.repos.map((r) => r.lastRun?.conclusion), [undefined, 'failure']);
});

test('pausa al quedar pocas peticiones y respeta la pausa', async () => {
  const reset = String(now.getTime() / 1000 + 600);
  const out = await syncGitHub('t', {}, {}, { ...server({ headers: { 'x-ratelimit-remaining': '50', 'x-ratelimit-reset': reset } }), now });
  assert.equal(out.pausedUntil, '2027-01-05T12:10:00.000Z');
  const again = server();
  assert.equal(await syncGitHub('t', out, {}, { ...again, now }), out);
  assert.equal(again.calls.length, 0);
});

test('cabeceras', () => {
  assert.equal(nextPage(`<${API}/x?page=2>; rel="next"`), `${API}/x?page=2`);
  assert.equal(nextPage('<https://evil.com/x>; rel="next"'), null);
  assert.equal(parseExpiration('2027-04-01 00:00:00 +0100'), '2027-03-31T23:00:00.000Z');
  assert.equal(parseExpiration(null), null);
});

test('rachas, semanas y estado del repo', () => {
  const c = ['2026-12-20', '2026-12-21', '2026-12-22', '2027-01-03', '2027-01-04'].map((date) => ({ date, count: 1 }));
  assert.deepEqual(streaks(c, '2027-01-05'), { current: 2, best: 3 });
  assert.deepEqual(streaks(c, '2027-01-07'), { current: 0, best: 3 });
  assert.deepEqual(weekComparison(c, '2027-01-05'), { current: 1, previous: 1 });
  assert.equal(repoState({ pushedAt: '2026-01-01T00:00:00Z' }, undefined, now), 'paused');
  assert.equal(repoState({ pushedAt: '2026-01-01T00:00:00Z' }, { state: 'active' }, now), 'active');
});
