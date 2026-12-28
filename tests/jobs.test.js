import assert from 'node:assert/strict';
import test from 'node:test';
import { extractJob } from '../src/modules/jobs/capture.js';
import { canonicalizeUrl, changeStatus, findDuplicate, funnel, getAlerts, jobsToCsv, newJob, setAppliedAt } from '../src/modules/jobs/jobs.logic.js';
import { makeState } from './helpers.js';

test('URL canónica', () => {
  const li = 'https://www.linkedin.com/jobs/view/123';
  for (const u of ['https://www.linkedin.com/jobs/search/?currentJobId=123&trk=a', 'https://ie.linkedin.com/jobs/view/123/?refId=x', 'https://www.linkedin.com/jobs/view/platform-engineer-at-acme-123']) assert.equal(canonicalizeUrl(u), li);
  assert.equal(canonicalizeUrl('https://ie.indeed.com/viewjob?jk=abc&from=serp'), 'https://ie.indeed.com/viewjob?jk=abc');
  assert.equal(canonicalizeUrl('https://acme.com/jobs/1/?utm_source=x&team=2#apply'), 'https://acme.com/jobs/1/?team=2');
  assert.equal(canonicalizeUrl('javascript:alert(1)'), null);
  assert.equal(canonicalizeUrl('nada'), null);
  assert.equal(findDuplicate([{ id: 'j', canonicalUrl: li }], 'https://linkedin.com/jobs/view/123')?.id, 'j');
});

test('historial y fecha de aplicación', () => {
  const job = newJob({ company: 'A' }, { id: 'j', at: '2027-01-01T10:00:00Z', via: 'capture' });
  const applied = changeStatus(job, 'applied', '2027-01-02T10:00:00Z');
  assert.deepEqual(applied.history.map((h) => [h.status, h.via]), [['saved', 'capture'], ['applied', 'manual']]);
  assert.equal(changeStatus(applied, 'applied'), applied);
  assert.equal(changeStatus(applied, 'interview').appliedAt, '2027-01-02T10:00:00Z');
  const fixed = setAppliedAt(applied, '2026-12-20T10:00:00Z');
  assert.equal(fixed.history[1].at, '2026-12-20T10:00:00Z');
  assert.equal(newJob({ status: 'applied' }, { id: 'k' }).history.length, 1);
});

test('embudo', () => {
  const make = (...path) => path.reduce((j, s) => changeStatus(j, s), newJob({}, { id: 'j' }));
  const jobs = [make(), make('applied'), make('applied', 'rejected'), make('applied', 'interview', 'rejected'), make('applied', 'interview', 'offer'), make('interview', 'saved')];
  assert.deepEqual(funnel(jobs).map((s) => s.count), [6, 4, 3, 2, 1]);
});

test('alertas', async () => {
  const now = new Date('2027-01-20T12:00:00');
  const ids = async (job) => getAlerts(await makeState({ jobs: [job] }), now, (await makeState()).settings).map((a) => `${a.severity}:${a.id}`);
  const applied = (at) => newJob({ status: 'applied' }, { id: 'j', at });
  assert.deepEqual(await ids(applied('2027-01-12T10:00:00')), ['warning:jobs.followup.j']);
  assert.deepEqual(await ids(applied('2026-12-01T10:00:00')), ['info:jobs.ghosted.j']);
  assert.deepEqual(await ids(applied('2027-01-19T10:00:00')), []);
  assert.deepEqual(await ids({ ...applied('2027-01-19T10:00:00'), interviews: [{ at: '2027-01-21T09:00:00' }], nextAction: { text: 'x', dueAt: '2027-01-20' } }), ['warning:jobs.action.j.2027-01-20', 'critical:jobs.interview.j.2027-01-21T09:00:00']);
});

test('el CSV exportado neutraliza fórmulas', () => {
  assert.match(jobsToCsv([newJob({ company: '=HYPERLINK("x")' }, { id: 'j' })]), /"'=HYPERLINK\(""x""\)"/);
});

test('captura: JSON-LD dentro de @graph y fallback', () => {
  const run = (scripts, metas = {}) => {
    globalThis.location = { href: 'https://acme.com/job' };
    globalThis.document = {
      title: 'Título de página',
      body: { innerText: 'cuerpo' },
      querySelectorAll: () => scripts.map((textContent) => ({ textContent })),
      querySelector: (s) => (s.startsWith('meta') ? { content: metas[s.match(/"([^"]+)"/)[1]] } : null),
    };
    return extractJob();
  };
  const posting = { '@type': ['JobPosting'], title: ' Platform  Engineer ', hiringOrganization: { name: 'Acme' }, jobLocation: [{ address: { addressLocality: 'Dublin', addressCountry: 'IE' } }], jobLocationType: 'TELECOMMUTE', baseSalary: { currency: 'EUR', value: { minValue: 60000, maxValue: '75000', unitText: 'YEAR' } }, description: '<p>Hola</p>' };
  const job = run(['{roto', JSON.stringify({ '@graph': [{ '@type': 'WebPage' }, posting] })]);
  assert.equal(job.title, 'Platform Engineer');
  assert.equal(job.location, 'Dublin, IE');
  assert.equal(job.remote, 'remote');
  assert.deepEqual(job.salary, { min: 60000, max: 75000, currency: 'EUR', period: 'year' });
  const generic = run([], { 'og:title': 'Dev', 'og:site_name': 'Acme' });
  assert.deepEqual([generic.via, generic.title, generic.company], ['generic', 'Dev', 'Acme']);
});
