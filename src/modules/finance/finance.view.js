import { budgetStatus, currencies, monthlySeries, spentByCategory, totals } from './budgets.logic.js';
import { normalizeMerchant } from './csv-import.logic.js';
import { renderImport } from './import.view.js';
import { applyRules, FIELDS, MATCHES, nextPriority, sortRules, validateRule } from './rules.logic.js';
import { remove, update, upsert } from '../../core/storage.js';
import { button, chart, checkbox, confirmDialog, cssVar, emptyState, field, formDialog, guard, progressBar, select, stat, subtabs, table, toast } from '../../core/ui.js';
import { addMonths, formatDay, formatMonth, formatShortMonth, monthOf, monthRange } from '../../core/utils/dates.js';
import { el, mount } from '../../core/utils/dom.js';
import { newId } from '../../core/utils/ids.js';
import { centsToInput, formatMoney, parseAmount } from '../../core/utils/money.js';

const KINDS = { expense: 'Gasto', income: 'Ingreso', transfer: 'Transferencia' };
const PAGE = 200;
const OTHER = '#8c8c8c';
const ui = { month: '', currency: '', tx: { month: '', account: '', category: '', text: '', limit: PAGE }, selected: new Set() };

const categoryOptions = (state) => state['finance.categories'].toSorted((a, b) => a.name.localeCompare(b.name, 'es')).map((c) => [c.id, c.name]);
const categoryName = (state, id) => state['finance.categories'].find((c) => c.id === id)?.name ?? 'Sin categoría';

// ---------- Formularios ----------
function accountForm(existing, ctx) {
  const name = el('input', { value: existing?.name ?? '', autofocus: true });
  const currency = el('input', { value: existing?.currency ?? ctx.state.settings.baseCurrency, maxlength: 3 });
  const type = select([['checking', 'Corriente'], ['savings', 'Ahorro'], ['card', 'Tarjeta'], ['cash', 'Efectivo']], existing?.type ?? 'checking');
  formDialog({
    title: existing ? 'Editar cuenta' : 'Nueva cuenta',
    body: el('div', { class: 'grid-form' }, field('Nombre', name), field('Moneda', currency, 'Código de 3 letras'), field('Tipo', type)),
    submit: async () => {
      const code = currency.value.trim().toUpperCase();
      if (!name.value.trim()) return ['Escribe el nombre.'];
      if (!/^[A-Z]{3}$/.test(code)) return ['La moneda es un código de 3 letras, como EUR.'];
      await upsert('finance.accounts', { ...(existing ?? { id: newId('a') }), name: name.value.trim(), currency: code, type: type.value });
      return undefined;
    },
    danger: existing && {
      label: 'Borrar',
      run: async () => {
        if (ctx.state['finance.transactions'].some((t) => t.accountId === existing.id)) {
          toast('Esta cuenta tiene movimientos. Bórralos antes o deshaz sus importaciones.', { tone: 'critical' });
          return false;
        }
        if (!(await confirmDialog('Borrar cuenta', `Se borrará "${existing.name}" y sus perfiles de banco.`, { label: 'Borrar', danger: true }))) return false;
        await update('finance.profiles', (list) => list.filter((p) => p.accountId !== existing.id));
        await remove('finance.accounts', existing.id);
        return true;
      },
    },
  });
}

function transactionForm(existing, ctx) {
  const { state } = ctx;
  if (!state['finance.accounts'].length) {
    accountForm(null, ctx);
    return;
  }
  const date = el('input', { type: 'date', value: existing?.date ?? ctx.today });
  const kind = select([['expense', 'Gasto'], ['income', 'Ingreso']], existing && existing.amountCents > 0 ? 'income' : 'expense');
  const amount = el('input', { inputmode: 'decimal', value: existing ? centsToInput(Math.abs(existing.amountCents)) : '', placeholder: '12,50', autofocus: true });
  const description = el('input', { value: existing?.description ?? '' });
  const account = select(state['finance.accounts'].map((a) => [a.id, a.name]), existing?.accountId ?? state['finance.accounts'][0].id, { disabled: Boolean(existing) });
  const category = select([['', existing ? 'Sin categoría' : 'Según las reglas'], ...categoryOptions(state)], existing?.categoryId);
  const notes = el('input', { value: existing?.notes ?? '' });
  const excluded = checkbox('Excluir de los totales', existing?.excluded);
  formDialog({
    title: existing ? 'Editar movimiento' : 'Nuevo movimiento',
    body: [el('div', { class: 'grid-form' }, field('Tipo', kind), field('Importe', amount), field('Fecha', date), field('Descripción', description), field('Categoría', category), field('Cuenta', account), field('Notas', notes)), excluded],
    submit: async () => {
      if (!date.value) return ['Indica la fecha.'];
      if (!description.value.trim()) return ['Escribe una descripción.'];
      const abs = Math.abs(parseAmount(amount.value));
      if (abs === 0) return ['El importe no puede ser 0.'];
      const text = description.value.trim();
      const base = existing ?? { id: newId('t'), accountId: account.value, currency: state['finance.accounts'].find((a) => a.id === account.value).currency, categorySource: null, ruleId: null, importId: null, tags: [] };
      const sameCategory = existing && (existing.categoryId ?? '') === category.value;
      let tx = {
        ...base, date: date.value, amountCents: kind.value === 'income' ? abs : -abs, description: text, merchant: existing?.description === text ? existing.merchant : normalizeMerchant(text),
        categoryId: category.value || null, categorySource: sameCategory ? existing.categorySource : category.value ? 'manual' : null, notes: notes.value.trim(), excluded: excluded.input.checked,
      };
      if (!existing) tx = applyRules(tx, state['finance.rules']);
      await upsert('finance.transactions', tx);
      return undefined;
    },
    danger: existing && {
      label: 'Borrar',
      run: async () => {
        if (!(await confirmDialog('Borrar movimiento', `Se borrará "${existing.description}".`, { label: 'Borrar', danger: true }))) return false;
        await remove('finance.transactions', existing.id);
        return true;
      },
    },
  });
}

/** `seed` rellena una regla nueva a partir de un movimiento. */
function ruleForm(existing, ctx, seed = null) {
  const { state } = ctx;
  const rule = existing ?? { id: newId('r'), priority: nextPriority(state['finance.rules']), field: seed ? 'merchant' : 'description', match: 'contains', value: seed?.merchant ?? '', amountMinCents: null, amountMaxCents: null, accountId: null, set: { categoryId: seed?.categoryId ?? null, merchant: null, excluded: false } };
  const f = {
    field: select(Object.entries(FIELDS), rule.field),
    match: select(Object.entries(MATCHES), rule.match),
    value: el('input', { value: rule.value, autofocus: true }),
    min: el('input', { inputmode: 'decimal', value: centsToInput(rule.amountMinCents) }),
    max: el('input', { inputmode: 'decimal', value: centsToInput(rule.amountMaxCents) }),
    account: select([['', 'Todas'], ...state['finance.accounts'].map((a) => [a.id, a.name])], rule.accountId),
    category: select([['', 'No cambiar'], ...categoryOptions(state)], rule.set.categoryId),
    merchant: el('input', { value: rule.set.merchant ?? '' }),
    excluded: checkbox('Excluir de los totales (transferencias internas)', rule.set.excluded),
  };
  formDialog({
    title: existing ? 'Editar regla' : 'Nueva regla',
    wide: true,
    body: [
      el('h3', {}, 'Si…'),
      el('div', { class: 'grid-form' }, field('Campo', f.field), field('Condición', f.match), field('Texto', f.value)),
      el('div', { class: 'grid-form' }, field('Importe mín.', f.min, 'Sin signo, opcional'), field('Importe máx.', f.max, 'Sin signo, opcional'), field('Cuenta', f.account)),
      el('h3', {}, 'Entonces…'),
      el('div', { class: 'grid-form' }, field('Categoría', f.category), field('Nombre del comercio', f.merchant, 'Opcional')),
      f.excluded,
      el('p', { class: 'muted small' }, 'Se aplica a los movimientos que importes o crees a partir de ahora.'),
    ],
    submit: async () => {
      const cents = (input) => (input.value.trim() ? Math.abs(parseAmount(input.value)) : null);
      const next = { ...rule, field: f.field.value, match: f.match.value, value: f.value.value, amountMinCents: cents(f.min), amountMaxCents: cents(f.max), accountId: f.account.value || null, set: { categoryId: f.category.value || null, merchant: f.merchant.value.trim() || null, excluded: f.excluded.input.checked } };
      const errors = validateRule(next);
      if (errors.length) return errors;
      await upsert('finance.rules', next);
      if (!existing) toast('Regla creada');
      return undefined;
    },
    danger: existing && { label: 'Borrar', run: async () => { await remove('finance.rules', rule.id); return true; } },
  });
}

function categoryForm(existing, ctx) {
  const name = el('input', { value: existing?.name ?? '', autofocus: true });
  const kind = select(Object.entries(KINDS), existing?.kind ?? 'expense');
  const color = el('input', { type: 'color', value: existing?.color ?? '#257de0' });
  formDialog({
    title: existing ? 'Editar categoría' : 'Nueva categoría',
    body: el('div', { class: 'grid-form' }, field('Nombre', name), field('Tipo', kind), field('Color', color)),
    submit: async () => {
      if (!name.value.trim()) return ['Escribe el nombre.'];
      await upsert('finance.categories', { ...(existing ?? { id: newId('c'), parentId: null }), name: name.value.trim(), kind: kind.value, color: color.value });
      return undefined;
    },
    danger: existing && {
      label: 'Borrar',
      run: async () => {
        const n = ctx.state['finance.transactions'].filter((t) => t.categoryId === existing.id).length;
        if (!(await confirmDialog('Borrar categoría', `${n} movimientos quedarán sin categoría y se borrarán su presupuesto y sus reglas.`, { label: 'Borrar', danger: true }))) return false;
        await update('finance.transactions', (list) => list.map((t) => (t.categoryId === existing.id ? { ...t, categoryId: null, categorySource: null, ruleId: null } : t)));
        await update('finance.rules', (list) => list.filter((r) => r.set.categoryId !== existing.id));
        await update('finance.budgets', (list) => list.filter((b) => b.categoryId !== existing.id));
        await remove('finance.categories', existing.id);
        return true;
      },
    },
  });
}

function budgetForm(existing, ctx) {
  const { state } = ctx;
  const used = new Set(state['finance.budgets'].map((b) => b.categoryId));
  const options = state['finance.categories'].filter((c) => c.kind === 'expense' && (existing ? c.id === existing.categoryId : !used.has(c.id))).map((c) => [c.id, c.name]);
  if (!options.length) {
    toast('Todas las categorías de gasto tienen ya presupuesto.');
    return;
  }
  const category = select(options, existing?.categoryId ?? options[0][0], { disabled: Boolean(existing) });
  const limit = el('input', { inputmode: 'decimal', value: centsToInput(existing?.monthlyLimitCents), autofocus: true });
  const save = (item) => update('finance.budgets', (list) => [...list.filter((b) => b.categoryId !== item.categoryId), item]);
  formDialog({
    title: existing ? 'Editar presupuesto' : 'Nuevo presupuesto',
    body: el('div', { class: 'grid-form' }, field('Categoría', category), field(`Límite mensual (${state.settings.baseCurrency})`, limit)),
    submit: async () => {
      const cents = parseAmount(limit.value);
      if (cents <= 0) return ['El límite debe ser mayor que 0.'];
      await save({ alertAt: [0.8, 1], ...existing, categoryId: category.value, monthlyLimitCents: cents, updatedAt: new Date().toISOString() });
      return undefined;
    },
    danger: existing && { label: 'Borrar', run: async () => { await update('finance.budgets', (list) => list.filter((b) => b.categoryId !== existing.categoryId)); return true; } },
  });
}

// ---------- Resumen ----------
function categoryCard(state, month, currency) {
  const rows = spentByCategory(state, monthRange(month), currency);
  const total = rows.reduce((n, r) => n + r.spent, 0);
  if (!rows.length) return el('section', { class: 'card' }, el('h2', {}, 'Gasto por categoría'), el('p', { class: 'muted' }, 'No hay gastos este mes.'));
  const colorOf = (id) => state['finance.categories'].find((c) => c.id === id)?.color ?? OTHER;
  // Más de 7 porciones no se distinguen: el resto se agrupa en el gráfico y sigue detallado en la tabla.
  const top = rows.length > 7 ? rows.slice(0, 6) : rows;
  const rest = rows.slice(top.length).reduce((n, r) => n + r.spent, 0);
  const slices = [...top.map((r) => ({ label: categoryName(state, r.categoryId), value: r.spent, color: colorOf(r.categoryId) })), ...(rest ? [{ label: 'Resto', value: rest, color: OTHER }] : [])];
  return el(
    'section',
    { class: 'card' },
    el('h2', {}, 'Gasto por categoría'),
    chart({
      label: 'Reparto del gasto por categoría',
      height: 200,
      config: () => ({
        type: 'doughnut',
        data: { labels: slices.map((s) => s.label), datasets: [{ data: slices.map((s) => s.value), backgroundColor: slices.map((s) => s.color), borderColor: cssVar('--surface'), borderWidth: 2 }] },
        options: { cutout: '62%', plugins: { legend: { display: false }, tooltip: { callbacks: { label: (i) => ` ${formatMoney(i.parsed, currency)} (${Math.round((i.parsed / total) * 100)} %)` } } } },
      }),
    }),
    table(
      ['Categoría', el('th', { class: 'num' }, 'Gasto'), el('th', { class: 'num' }, '%')],
      rows.map((r) => el('tr', {}, el('td', {}, el('span', { class: 'swatch', style: { background: colorOf(r.categoryId) } }), categoryName(state, r.categoryId)), el('td', { class: 'num' }, formatMoney(r.spent, currency)), el('td', { class: 'num' }, `${Math.round((r.spent / total) * 100)} %`))),
    ),
  );
}

function summary(ctx) {
  const { state, rerender } = ctx;
  const month = ui.month || monthOf(ctx.today);
  const all = currencies(state);
  const currency = all.includes(ui.currency) ? ui.currency : all[0];
  const t = totals(state, monthRange(month), { currency });
  const series = monthlySeries(state, month, currency);
  const go = (n) => () => { ui.month = addMonths(month, n); rerender(); };
  const budgets = budgetStatus(state, month).sort((a, b) => b.usage - a.usage);
  const tones = { ok: 'good', warn: 'warning', over: 'critical' };
  const dataset = (label, key, color) => ({ label, data: series.map((s) => s[key] / 100), backgroundColor: cssVar(color), borderRadius: 4, maxBarThickness: 22 });
  return [
    el('div', { class: 'row' }, button('←', go(-1), { id: 'prev-month', 'aria-label': 'Mes anterior' }), el('strong', { style: { 'min-width': '150px', 'text-align': 'center' } }, formatMonth(month)), button('→', go(1), { id: 'next-month', 'aria-label': 'Mes siguiente', disabled: month >= monthOf(ctx.today) }), all.length > 1 && select(all.map((c) => [c, c]), currency, { 'aria-label': 'Moneda', onchange: (e) => { ui.currency = e.target.value; rerender(); } })),
    el('div', { class: 'stats' }, stat('Ingresos', formatMoney(t.income, currency)), stat('Gastos', formatMoney(t.spent, currency)), stat('Ahorro', formatMoney(t.savings, currency)), stat('Tasa de ahorro', t.savingsRate == null ? '—' : `${Math.round(t.savingsRate * 100)} %`)),
    el(
      'div',
      { class: 'cols' },
      categoryCard(state, month, currency),
      el(
        'section',
        { class: 'card' },
        el('div', { class: 'row' }, el('h2', { class: 'grow' }, 'Presupuestos'), button('Añadir', () => budgetForm(null, ctx), { kind: 'small' })),
        budgets.length
          ? budgets.map((b) => el('div', { class: 'stack', style: { gap: '4px' } }, el('div', { class: 'row' }, el('span', { class: 'grow' }, categoryName(state, b.categoryId)), el('span', { class: 'num small' }, `${formatMoney(b.spent, state.settings.baseCurrency)} de ${formatMoney(b.monthlyLimitCents, state.settings.baseCurrency)}${b.level === 'over' ? ' · superado' : ''}`), button('Editar', () => budgetForm(state['finance.budgets'].find((x) => x.categoryId === b.categoryId), ctx), { kind: 'small ghost', 'aria-label': `Editar presupuesto de ${categoryName(state, b.categoryId)}` })), progressBar(b.usage, tones[b.level], { label: `Presupuesto de ${categoryName(state, b.categoryId)}` })))
          : el('p', { class: 'muted' }, 'Pon un límite mensual a una categoría y te avisaré al llegar al 80 %.'),
      ),
    ),
    el(
      'section',
      { class: 'card' },
      el('h2', {}, `Últimos 12 meses (${currency})`),
      chart({
        label: 'Ingresos y gastos de los últimos 12 meses',
        height: 240,
        head: ['Mes', 'Ingresos', 'Gastos', 'Ahorro'],
        rows: series.map((s) => [formatMonth(s.month), formatMoney(s.income, currency), formatMoney(s.spent, currency), formatMoney(s.savings, currency)]),
        config: () => ({
          type: 'bar',
          data: { labels: series.map((s) => formatShortMonth(s.month)), datasets: [dataset('Ingresos', 'income', '--series-1'), dataset('Gastos', 'spent', '--series-2')] },
          options: {
            interaction: { mode: 'index', intersect: false },
            scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { maxTicksLimit: 6, callback: (v) => v.toLocaleString('es-ES') } } },
            plugins: { legend: { align: 'end', labels: { boxWidth: 12, boxHeight: 12 } }, tooltip: { callbacks: { label: (i) => ` ${i.dataset.label}: ${formatMoney(Math.round(i.parsed.y * 100), currency)}` } } },
          },
        }),
      }),
    ),
  ];
}

// ---------- Movimientos ----------
const setCategory = (ids, categoryId) => {
  const set = new Set(ids);
  const now = new Date().toISOString();
  return update('finance.transactions', (list) => list.map((t) => (set.has(t.id) ? { ...t, categoryId: categoryId || null, categorySource: categoryId ? 'manual' : null, ruleId: null, updatedAt: now } : t)));
};

function transactions(ctx) {
  const { state, rest } = ctx;
  const f = ui.tx;
  if (rest[1] === 'uncategorized') {
    Object.assign(f, { month: '', account: '', category: 'none', text: '', limit: PAGE });
    history.replaceState(null, '', '#/finance/transactions');
  }
  const all = state['finance.transactions'];
  if (!all.length) return emptyState('Todavía no hay movimientos', 'Importa el CSV de tu banco o añade uno a mano.', el('a', { class: 'btn primary', href: '#/finance/import' }, 'Importar CSV'));
  const options = categoryOptions(state);
  const accounts = new Map(state['finance.accounts'].map((a) => [a.id, a.name]));
  const known = new Set(all.map((t) => t.id));
  for (const id of ui.selected) if (!known.has(id)) ui.selected.delete(id);

  const box = el('div', { class: 'stack' });
  const draw = () => {
    const q = f.text.trim().toLowerCase();
    const list = all
      .filter((t) => (!f.month || monthOf(t.date) === f.month) && (!f.account || t.accountId === f.account))
      .filter((t) => !f.category || (f.category === 'none' ? !t.categoryId && !t.excluded : t.categoryId === f.category))
      .filter((t) => !q || `${t.description} ${t.merchant} ${t.notes}`.toLowerCase().includes(q))
      .sort((a, b) => b.date.localeCompare(a.date));
    const shown = list.slice(0, f.limit);
    const bulk = el('div', { class: 'row card' });
    const drawBulk = () => {
      bulk.hidden = ui.selected.size === 0;
      if (bulk.hidden) return;
      const target = select([['', 'Sin categoría'], ...options], '', { 'aria-label': 'Categoría para la selección' });
      mount(
        bulk,
        el('strong', {}, `${ui.selected.size} seleccionados`),
        target,
        button('Asignar', guard(async () => { await setCategory(ui.selected, target.value); ui.selected.clear(); })),
        button('Borrar', guard(async () => {
          if (!(await confirmDialog('Borrar movimientos', `Se borrarán ${ui.selected.size} movimientos.`, { label: 'Borrar', danger: true }))) return;
          const ids = new Set(ui.selected);
          ui.selected.clear();
          await update('finance.transactions', (l) => l.filter((t) => !ids.has(t.id)));
        }), { kind: 'danger' }),
        button('Quitar selección', () => { ui.selected.clear(); draw(); }, { kind: 'ghost' }),
      );
    };
    const toggleAll = el('input', { type: 'checkbox', 'aria-label': 'Seleccionar los visibles', checked: shown.length > 0 && shown.every((t) => ui.selected.has(t.id)), onchange: (e) => { shown.forEach((t) => ui.selected[e.target.checked ? 'add' : 'delete'](t.id)); draw(); } });
    drawBulk();
    mount(
      box,
      bulk,
      el('p', { class: 'muted' }, `${list.length} movimientos`),
      shown.length > 0 &&
        table(
          [el('th', {}, toggleAll), 'Fecha', 'Descripción', 'Categoría', 'Cuenta', el('th', { class: 'num' }, 'Importe'), ''],
          shown.map((t) =>
            el(
              'tr',
              { class: t.excluded ? 'dim' : '' },
              el('td', {}, el('input', { type: 'checkbox', checked: ui.selected.has(t.id), 'aria-label': `Seleccionar ${t.description}`, onchange: (e) => { ui.selected[e.target.checked ? 'add' : 'delete'](t.id); drawBulk(); } })),
              el('td', {}, formatDay(t.date)),
              el('td', { class: 'wrap' }, t.description, t.excluded && el('span', { class: 'muted small' }, ' · excluido'), t.notes && el('p', { class: 'muted small' }, t.notes)),
              el('td', {}, select([['', 'Sin categoría'], ...options], t.categoryId, { 'aria-label': `Categoría de ${t.description}`, onchange: guard((e) => setCategory([t.id], e.target.value)) })),
              el('td', {}, accounts.get(t.accountId) ?? '—'),
              el('td', { class: `num ${t.amountCents > 0 ? 'pos' : ''}` }, formatMoney(t.amountCents, t.currency)),
              el('td', { class: 'num' }, button('Regla', () => ruleForm(null, ctx, t), { kind: 'small ghost', title: 'Crear regla desde este movimiento' }), button('Editar', () => transactionForm(t, ctx), { kind: 'small ghost' })),
            ),
          ),
        ),
      list.length > shown.length && button(`Mostrar más (${list.length - shown.length})`, () => { f.limit += PAGE; draw(); }),
    );
  };
  draw();
  const bind = (key) => ({ onchange: (e) => { f[key] = e.target.value; f.limit = PAGE; draw(); } });
  const months = [...new Set(all.map((t) => monthOf(t.date)))].sort().reverse();
  return [
    el(
      'div',
      { class: 'row' },
      el('input', { id: 'tx-search', type: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar', value: f.text, oninput: (e) => { f.text = e.target.value; e.target.defaultValue = f.text; f.limit = PAGE; draw(); } }),
      select([['', 'Todos los meses'], ...months.map((m) => [m, formatMonth(m)])], f.month, { 'aria-label': 'Mes', ...bind('month') }),
      select([['', 'Todas las cuentas'], ...accounts], f.account, { 'aria-label': 'Cuenta', ...bind('account') }),
      select([['', 'Todas las categorías'], ['none', 'Sin categoría'], ...options], f.category, { 'aria-label': 'Categoría', ...bind('category') }),
    ),
    box,
  ];
}

// ---------- Configuración ----------
function config(ctx) {
  const { state } = ctx;
  const rules = sortRules(state['finance.rules']);
  const section = (title, add, content) => el('section', { class: 'card' }, el('div', { class: 'row' }, el('h2', { class: 'grow' }, title), add), content);
  const edit = (fn, item, label) => el('td', { class: 'num' }, button('Editar', () => fn(item, ctx), { kind: 'small', 'aria-label': `Editar ${label}` }));
  const swap = (i, j) =>
    guard(() =>
      update('finance.rules', (list) => {
        const order = sortRules(list).map((r) => r.id);
        [order[i], order[j]] = [order[j], order[i]];
        return list.map((r) => ({ ...r, priority: (order.indexOf(r.id) + 1) * 10 }));
      }),
    );
  const effect = (r) => [r.set.categoryId && categoryName(state, r.set.categoryId), r.set.merchant && `comercio "${r.set.merchant}"`, r.set.excluded && 'excluir'].filter(Boolean).join(', ');
  return [
    section(
      'Cuentas',
      button('Añadir', () => accountForm(null, ctx), { kind: 'small' }),
      state['finance.accounts'].length ? table(['Nombre', 'Moneda', ''], state['finance.accounts'].map((a) => el('tr', {}, el('td', {}, a.name), el('td', {}, a.currency), edit(accountForm, a, a.name)))) : el('p', { class: 'muted' }, 'Crea al menos una para registrar movimientos.'),
    ),
    section(
      'Reglas',
      button('Añadir', () => ruleForm(null, ctx), { kind: 'small' }),
      rules.length
        ? table(['Orden', 'Si…', 'Entonces…', ''], rules.map((r, i) => el('tr', {}, el('td', {}, button('↑', swap(i, i - 1), { kind: 'small ghost', disabled: i === 0, 'aria-label': 'Subir' }), button('↓', swap(i, i + 1), { kind: 'small ghost', disabled: i === rules.length - 1, 'aria-label': 'Bajar' })), el('td', { class: 'wrap' }, `${FIELDS[r.field]} ${MATCHES[r.match]} "${r.value}"`), el('td', {}, effect(r)), edit(ruleForm, r, 'regla'))))
        : el('p', { class: 'muted' }, 'Gana la primera regla que coincide. Nunca cambian una categoría puesta a mano.'),
    ),
    section('Categorías', button('Añadir', () => categoryForm(null, ctx), { kind: 'small' }), table(['Nombre', 'Tipo', ''], state['finance.categories'].map((c) => el('tr', {}, el('td', {}, el('span', { class: 'swatch', style: { background: c.color } }), c.name), el('td', {}, KINDS[c.kind]), edit(categoryForm, c, c.name))))),
    section(
      'Perfiles de banco',
      null,
      state['finance.profiles'].length
        ? table(['Nombre', 'Cuenta', ''], state['finance.profiles'].map((p) => el('tr', {}, el('td', {}, p.name), el('td', {}, state['finance.accounts'].find((a) => a.id === p.accountId)?.name ?? '—'), el('td', { class: 'num' }, button('Borrar', guard(async () => { if (await confirmDialog('Borrar perfil', `La próxima vez tendrás que volver a mapear "${p.name}".`, { label: 'Borrar', danger: true })) await remove('finance.profiles', p.id); }), { kind: 'small danger' })))))
        : el('p', { class: 'muted' }, 'Se crean solos al importar el primer CSV de cada banco.'),
    ),
  ];
}

export function renderFinance(ctx) {
  const views = { summary, transactions, import: (c) => renderImport(c, () => accountForm(null, c)), config };
  const tab = Object.hasOwn(views, ctx.rest[0] ?? '') ? ctx.rest[0] : 'summary';
  return [
    el(
      'div',
      { class: 'page-head' },
      el('h1', {}, 'Finanzas'),
      subtabs([['#/finance', 'Resumen', 'summary'], ['#/finance/transactions', 'Movimientos', 'transactions'], ['#/finance/import', 'Importar', 'import'], ['#/finance/config', 'Configuración', 'config']], tab),
      button('Nuevo movimiento', () => transactionForm(null, ctx), { kind: 'primary' }),
    ),
    views[tab](ctx),
  ];
}
