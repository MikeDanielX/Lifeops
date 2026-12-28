// Service worker: alarma de refresco, sincronización de GitHub y badge.
// No guarda estado en memoria: Chrome lo mata cuando está inactivo.
import { collectAlerts, pruneAlertState, visibleAlerts } from './core/alerts.js';
import { get, loadState, runMigrations, update } from './core/storage.js';
import { syncGitHub } from './modules/github/github.api.js';

const ALARM = 'refresh';

async function ensureAlarm() {
  const { settings } = await loadState();
  const period = Math.max(1, Number(settings.refreshMinutes) || 30);
  const current = await chrome.alarms.get(ALARM);
  if (current?.periodInMinutes !== period) await chrome.alarms.create(ALARM, { periodInMinutes: period, delayInMinutes: 1 });
}

async function recalcAlerts() {
  const state = await loadState();
  const now = new Date();
  const alerts = collectAlerts(state, now);
  const { counts } = visibleAlerts(alerts, state['alerts.state'], now);
  const n = counts.critical + counts.warning;
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
  if (n) {
    await chrome.action.setBadgeBackgroundColor({ color: counts.critical ? '#dc3c3d' : '#fbb315' });
    await chrome.action.setBadgeTextColor({ color: counts.critical ? '#ffffff' : '#191919' });
  }
  const ids = alerts.map((a) => a.id);
  await update('alerts.state', (st) => pruneAlertState(st, ids, now));
}

/** Sincroniza si hay token. El lock evita dos sincronizaciones a la vez. */
function refreshGitHub() {
  return navigator.locks.request('lifeops:github-sync', { ifAvailable: true }, async (lock) => {
    if (!lock) return { ok: false, error: 'Ya hay una sincronización en marcha.' };
    const { githubToken } = await get('secrets');
    if (!githubToken) return { ok: false, error: 'No hay token de GitHub.' };
    const next = await syncGitHub(githubToken, await get('github.cache'), await get('github.repoMeta'));
    // Si mientras tanto se cambió o borró el token, este resultado ya no vale.
    if ((await get('secrets')).githubToken !== githubToken) return { ok: false, error: 'El token ha cambiado. Vuelve a refrescar.' };
    await update('github.cache', () => next);
    if (next.pausedUntil && new Date(next.pausedUntil) > new Date()) {
      return { ok: false, error: `GitHub limita las peticiones hasta las ${new Date(next.pausedUntil).toLocaleTimeString('es-ES', { timeStyle: 'short' })}.` };
    }
    return next.errors?.length ? { ok: false, error: next.errors[0] } : { ok: true };
  });
}

async function start() {
  await runMigrations();
  await ensureAlarm();
  await recalcAlerts();
}

const logError = (e) => console.error('[LifeOps]', e);

chrome.runtime.onInstalled.addListener(() => start().catch(logError));
chrome.runtime.onStartup.addListener(() => start().catch(logError));

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM) return;
  await runMigrations();
  const { tokenInvalid } = await get('github.cache');
  if (!tokenInvalid) await refreshGitHub().catch(logError); // sin red: se reintenta en la siguiente alarma
  await recalcAlerts();
});

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.type !== 'github.sync') return false;
  refreshGitHub().then(reply, (e) => reply({ ok: false, error: e.message }));
  return true;
});

let timer;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.settings) ensureAlarm().catch(logError);
  clearTimeout(timer);
  timer = setTimeout(() => recalcAlerts().catch(logError), 300);
});
