// Asistente de importación de CSV en 4 pasos e historial de importaciones.
import { addTransactions, buildPreview, DATE_FORMATS, decode, detectProfile, guessDateFormat, normalizeRows, parseCsv, undoImport, validateProfile } from './csv-import.logic.js';
import { get, update, upsert } from '../../core/storage.js';
import { button, checkbox, confirmDialog, emptyState, field, guard, select, table, toast } from '../../core/ui.js';
import { formatDateTime, formatDay } from '../../core/utils/dates.js';
import { el, mount } from '../../core/utils/dom.js';
import { newId } from '../../core/utils/ids.js';
import { formatMoney } from '../../core/utils/money.js';

const PREVIEW_ROWS = 200;
// Vive fuera de la vista para sobrevivir a los repintados.
let wizard = null;

const STEPS = ['Archivo', 'Perfil de banco', 'Vista previa', 'Hecho'];
const steps = (current) => el('ol', { class: 'steps' }, STEPS.map((s, i) => el('li', { class: i === current ? 'active' : '', 'aria-current': i === current ? 'step' : null }, s)));

const parse = (profile) => parseCsv(wizard.text, profile, globalThis.Papa);

function guessColumns(header) {
  const find = (...patterns) => patterns.map((p) => header.find((h) => p.test(h))).find(Boolean) ?? '';
  return {
    date: find(/completed date/i, /^(f\.?\s*)?(fecha|date|datum)( (de )?operaci[oó]n)?$/i, /fecha|date/i),
    description: find(/descrip|concept|detalle|payee|merchant|comercio/i, /movimiento|details/i),
    amount: find(/^(importe|amount|cantidad|monto)/i, /importe|amount/i),
    fee: find(/^(fee|comisi[oó]n)$/i),
    currency: find(/^(currency|divisa|moneda)$/i),
    debit: find(/cargo|debit|debe|money out|paid out/i),
    credit: find(/abono|credit|haber|money in|paid in/i),
  };
}

function draftProfile(state) {
  const { header, rows } = parse({});
  const c = guessColumns(header);
  const samples = (name) => (name ? rows.slice(0, 50).map((r) => r[header.indexOf(name)] ?? '') : []);
  const split = !c.amount && Boolean(c.debit && c.credit);
  const amounts = samples(split ? c.debit : c.amount).concat(split ? samples(c.credit) : []);
  return {
    id: newId('bp'), name: wizard.fileName.replace(/\.\w+$/, ''), accountId: state['finance.accounts'][0]?.id ?? '', encoding: wizard.encoding, delimiter: 'auto', skipRows: 0, headerSignature: header,
    columns: { date: c.date, description: c.description, amount: split ? null : c.amount || null, fee: c.fee || null, currency: c.currency || null },
    amountMode: split ? 'debitCredit' : 'single', debitColumn: split ? c.debit : null, creditColumn: split ? c.credit : null,
    dateFormat: guessDateFormat(samples(c.date)) ?? '', decimalSeparator: amounts.some((a) => /,\d{1,2}\D*$/.test(a)) ? ',' : '.', invertSign: false, rowFilter: null,
  };
}

async function preview(ctx) {
  const { state } = ctx;
  const { profile } = wizard;
  const account = state['finance.accounts'].find((a) => a.id === profile.accountId);
  const { items, filtered } = normalizeRows(parse(profile), profile, account?.currency ?? state.settings.baseCurrency);
  const rows = await buildPreview(items, { accountId: profile.accountId, existingIds: (await get('finance.transactions')).map((t) => t.id), rules: state['finance.rules'] });
  Object.assign(wizard, { step: 2, rows, filtered, selected: new Set(rows.filter((r) => r.tx && !r.duplicate).map((r) => r.tx.id)) });
  ctx.rerender();
}

const loadFile = (ctx) =>
  guard(async (file) => {
    if (!file) return;
    const bytes = await file.arrayBuffer();
    const { text, encoding } = decode(bytes);
    if (!text.trim()) throw new Error('El archivo está vacío.');
    wizard = { step: 1, fileName: file.name, bytes, text, encoding };
    const profiles = ctx.state['finance.profiles'].filter((p) => ctx.state['finance.accounts'].some((a) => a.id === p.accountId));
    const known = detectProfile(text, profiles, globalThis.Papa);
    if (known) {
      wizard.profile = structuredClone(known);
      wizard.detected = true;
      await preview(ctx);
    } else {
      wizard.profile = draftProfile(ctx.state);
      ctx.rerender();
    }
  });

function stepFile(ctx) {
  const load = loadFile(ctx);
  const input = el('input', { type: 'file', accept: '.csv,.txt,text/csv', 'aria-label': 'Archivo CSV', onchange: (e) => load(e.target.files[0]) });
  const zone = el(
    'div',
    {
      class: 'drop',
      ondragover: (e) => { e.preventDefault(); zone.classList.add('over'); },
      ondragleave: () => zone.classList.remove('over'),
      ondrop: (e) => { e.preventDefault(); zone.classList.remove('over'); load(e.dataTransfer.files[0]); },
    },
    el('h2', {}, 'Suelta aquí el CSV del banco'),
    el('p', { class: 'muted' }, 'El archivo se procesa en tu navegador y no sale de él.'),
    input,
  );
  return zone;
}

function stepProfile(ctx) {
  const p = wizard.profile;
  const box = el('div', { class: 'stack' });
  const draw = () => {
    const { header, rows } = parse(p);
    const columns = (empty) => [['', empty], ...[...new Set(header)].filter(Boolean).map((h) => [h, h])];
    const valid = (name) => (header.includes(name) ? name : '');
    const col = (label, get_, set, empty = 'Elige…') => field(label, select(columns(empty), valid(get_()), { onchange: (e) => set(e.target.value || null) }));
    const inCols = (key) => [() => p.columns[key], (v) => { p.columns[key] = v; }];
    const errors = el('ul', { class: 'errors', role: 'alert', hidden: true });
    const filterValue = el('input', { value: p.rowFilter?.equals ?? '', onchange: (e) => { if (p.rowFilter) p.rowFilter.equals = e.target.value; } });
    mount(
      box,
      el(
        'section',
        { class: 'card' },
        el('h2', {}, 'Archivo'),
        el(
          'div',
          { class: 'grid-form' },
          field('Nombre del perfil', el('input', { value: p.name, onchange: (e) => { p.name = e.target.value.trim(); } })),
          field('Cuenta', select([['', 'Elige…'], ...ctx.state['finance.accounts'].map((a) => [a.id, a.name])], p.accountId, { onchange: (e) => { p.accountId = e.target.value; } })),
          field('Filas a saltar', el('input', { type: 'number', min: 0, value: p.skipRows, onchange: (e) => { p.skipRows = Math.max(0, Math.trunc(Number(e.target.value)) || 0); remap(); } }), 'Antes de la cabecera'),
          field('Separador', select([['auto', 'Automático'], [';', 'Punto y coma'], [',', 'Coma'], ['\t', 'Tabulador']], p.delimiter, { onchange: (e) => { p.delimiter = e.target.value; remap(); } })),
          field('Codificación', select([['utf-8', 'UTF-8'], ['windows-1252', 'Windows-1252 / Latin-1']], p.encoding, { onchange: (e) => { p.encoding = e.target.value; wizard.text = decode(wizard.bytes, p.encoding).text; remap(); } })),
        ),
        table(header.map((h) => el('th', {}, h || '—')), rows.slice(0, 4).map((r) => el('tr', {}, header.map((_, i) => el('td', {}, r[i] ?? ''))))),
      ),
      el(
        'section',
        { class: 'card' },
        el('h2', {}, 'Columnas'),
        el(
          'div',
          { class: 'grid-form' },
          col('Fecha', ...inCols('date')),
          field('Formato de fecha', select([['', 'Elige…'], ...[...new Set([...DATE_FORMATS, p.dateFormat])].filter(Boolean).map((f) => [f, f])], p.dateFormat, { onchange: (e) => { p.dateFormat = e.target.value; } })),
          col('Descripción', ...inCols('description')),
          field('Importe en', select([['single', 'Una columna'], ['debitCredit', 'Cargo y abono']], p.amountMode, { onchange: (e) => { p.amountMode = e.target.value; draw(); } })),
          p.amountMode === 'single'
            ? col('Importe', ...inCols('amount'))
            : [col('Cargo', () => p.debitColumn, (v) => { p.debitColumn = v; }), col('Abono', () => p.creditColumn, (v) => { p.creditColumn = v; })],
          field('Decimales con', select([[',', 'Coma (1.234,56)'], ['.', 'Punto (1,234.56)']], p.decimalSeparator, { onchange: (e) => { p.decimalSeparator = e.target.value; } })),
          col('Comisión', ...inCols('fee'), 'No hay'),
          col('Moneda', ...inCols('currency'), 'La de la cuenta'),
          col('Filtrar filas por', () => p.rowFilter?.column, (v) => { p.rowFilter = v ? { column: v, equals: filterValue.value } : null; draw(); }, 'Sin filtro'),
          p.rowFilter && field('Solo si es igual a', filterValue, 'Por ejemplo, COMPLETED'),
        ),
        checkbox('Invertir el signo (el banco pone los gastos en positivo)', p.invertSign, { onchange: (e) => { p.invertSign = e.target.checked; } }),
      ),
      errors,
      el(
        'div',
        { class: 'row' },
        button('Cancelar', () => { wizard = null; ctx.rerender(); }),
        button('Guardar perfil y continuar', guard(async () => {
          const problems = validateProfile(p, header);
          if (problems.length) {
            mount(errors, problems.map((e) => el('li', {}, e)));
            errors.hidden = false;
            return;
          }
          p.headerSignature = header;
          await upsert('finance.profiles', structuredClone(p));
          await preview(ctx);
        }), { kind: 'primary' }),
      ),
    );
  };
  // Al cambiar cómo se lee el archivo, se vuelven a proponer las columnas.
  const remap = () => {
    const { header, rows } = parse(p);
    const guess = guessColumns(header);
    for (const key of ['date', 'description', 'amount', 'fee', 'currency']) if (!header.includes(p.columns[key])) p.columns[key] = guess[key] || null;
    if (!p.columns.amount && guess.debit && guess.credit) Object.assign(p, { amountMode: 'debitCredit', debitColumn: guess.debit, creditColumn: guess.credit });
    p.dateFormat = guessDateFormat(rows.slice(0, 50).map((r) => r[header.indexOf(p.columns.date)] ?? '')) ?? p.dateFormat;
    draw();
  };
  draw();
  return box;
}

const confirmImport = (ctx) =>
  guard(async () => {
    const { rows, selected, profile, fileName } = wizard;
    const importId = newId('imp');
    const now = new Date().toISOString();
    const chosen = rows.filter((r) => r.tx && !r.duplicate && selected.has(r.tx.id)).map((r) => ({ ...r.tx, importId, createdAt: now, updatedAt: now }));
    let added = 0;
    await update('finance.transactions', (list) => {
      const next = addTransactions(list, chosen);
      added = next.length - list.length;
      return next;
    });
    await upsert('finance.imports', { id: importId, profileId: profile.id, fileName, at: now, rows: rows.length, added, duplicates: rows.filter((r) => r.duplicate).length });
    wizard = { step: 3, importId, added, pending: chosen.filter((t) => !t.categoryId && !t.excluded).length };
    ctx.rerender();
  });

function stepPreview(ctx) {
  const { rows, selected, filtered, profile } = wizard;
  const names = new Map(ctx.state['finance.categories'].map((c) => [c.id, c.name]));
  const count = (fn) => rows.filter(fn).length;
  const confirm = button('', confirmImport(ctx), { kind: 'primary' });
  const refresh = () => {
    confirm.textContent = `Importar ${selected.size} movimientos`;
    confirm.disabled = selected.size === 0;
  };
  refresh();
  // Los errores primero: son lo que hay que revisar.
  const ordered = [...rows].sort((a, b) => Boolean(b.error) - Boolean(a.error));
  const account = ctx.state['finance.accounts'].find((a) => a.id === profile.accountId)?.name;
  return el(
    'div',
    { class: 'stack' },
    el('p', {}, `${wizard.detected ? 'Perfil reconocido' : 'Perfil'}: `, el('strong', {}, profile.name), ` → ${account}. `, `${count((r) => r.tx && !r.duplicate)} nuevos, ${count((r) => r.duplicate)} duplicados, ${count((r) => r.error)} con errores${filtered ? `, ${filtered} descartados por el filtro` : ''}.`),
    table(
      ['', 'Fecha', 'Descripción', 'Categoría', el('th', { class: 'num' }, 'Importe'), 'Estado'],
      ordered.slice(0, PREVIEW_ROWS).map((r) =>
        r.error
          ? el('tr', { class: 'row-error' }, el('td', {}), el('td', {}, `Línea ${r.line}`), el('td', { class: 'wrap' }, r.description || r.raw.join(' · ')), el('td', {}), el('td', {}), el('td', {}, r.error))
          : el(
              'tr',
              { class: r.duplicate ? 'dim' : '' },
              el('td', {}, el('input', { type: 'checkbox', checked: selected.has(r.tx.id), disabled: r.duplicate, 'aria-label': `Importar ${r.tx.description}`, onchange: (e) => { selected[e.target.checked ? 'add' : 'delete'](r.tx.id); refresh(); } })),
              el('td', {}, formatDay(r.tx.date)),
              el('td', { class: 'wrap' }, r.tx.description),
              el('td', {}, r.tx.excluded ? 'Excluido' : (names.get(r.tx.categoryId) ?? '—')),
              el('td', { class: 'num' }, formatMoney(r.tx.amountCents, r.tx.currency)),
              el('td', {}, r.duplicate ? 'Duplicado' : 'Nuevo'),
            ),
      ),
    ),
    rows.length > PREVIEW_ROWS && el('p', { class: 'muted' }, `Se muestran ${PREVIEW_ROWS} de ${rows.length} filas. Se importan todas las marcadas.`),
    el('div', { class: 'row' }, button('Cancelar', () => { wizard = null; ctx.rerender(); }), button('Editar mapeo', () => { wizard.step = 1; ctx.rerender(); }), confirm),
  );
}

const undo = (ctx, record) =>
  guard(async () => {
    if (!(await confirmDialog('Deshacer importación', `Se borrarán los movimientos que añadió "${record.fileName}", aunque los hayas editado.`, { label: 'Deshacer', danger: true }))) return;
    await update('finance.transactions', (list) => undoImport(list, record.id));
    await update('finance.imports', (list) => list.filter((i) => i.id !== record.id));
    if (wizard?.importId === record.id) wizard = null;
    toast('Importación deshecha');
  });

export function renderImport(ctx, newAccount) {
  const { state } = ctx;
  if (!state['finance.accounts'].length) return emptyState('Primero crea una cuenta', 'Cada CSV se importa en una cuenta.', button('Crear cuenta', newAccount, { kind: 'primary' }));
  const step = wizard?.step ?? 0;
  const history = state['finance.imports'].toSorted((a, b) => b.at.localeCompare(a.at));
  const content = [
    () => stepFile(ctx),
    () => stepProfile(ctx),
    () => stepPreview(ctx),
    () =>
      emptyState(
        `${wizard.added} movimientos importados`,
        wizard.pending ? `${wizard.pending} se han quedado sin categoría.` : 'Todos tienen categoría.',
        wizard.pending > 0 && el('a', { class: 'btn primary', href: '#/finance/transactions/uncategorized' }, 'Categorizar'),
        button('Importar otro', () => { wizard = null; ctx.rerender(); }),
      ),
  ][step]();
  return [
    steps(step),
    content,
    history.length > 0 &&
      el(
        'section',
        { class: 'card' },
        el('h2', {}, 'Importaciones'),
        table(
          ['Archivo', 'Fecha', 'Filas', 'Añadidas', 'Duplicadas', ''],
          history.map((i) => el('tr', {}, el('td', { class: 'wrap' }, i.fileName), el('td', {}, formatDateTime(i.at)), el('td', {}, i.rows), el('td', {}, i.added), el('td', {}, i.duplicates), el('td', { class: 'num' }, button('Deshacer', undo(ctx, i), { kind: 'small' })))),
        ),
      ),
  ];
}
