// Auto-categorización por reglas. Sin chrome.* ni DOM.

export const MATCHES = { contains: 'contiene', equals: 'es igual a', startsWith: 'empieza por', regex: 'expresión regular' };
export const FIELDS = { description: 'Descripción', merchant: 'Comercio' };

export function matches(rule, tx) {
  if (rule.accountId && rule.accountId !== tx.accountId) return false;
  // El rango se compara con el importe sin signo.
  const abs = Math.abs(tx.amountCents);
  if (rule.amountMinCents != null && abs < rule.amountMinCents) return false;
  if (rule.amountMaxCents != null && abs > rule.amountMaxCents) return false;

  const text = String(tx[rule.field] ?? '');
  if (rule.match === 'regex') {
    try {
      return new RegExp(rule.value, 'i').test(text);
    } catch {
      return false;
    }
  }
  const value = rule.value.trim().toLowerCase();
  if (!value) return false;
  const haystack = text.trim().toLowerCase();
  if (rule.match === 'equals') return haystack === value;
  if (rule.match === 'startsWith') return haystack.startsWith(value);
  return haystack.includes(value);
}

export const sortRules = (rules) => [...rules].sort((a, b) => a.priority - b.priority);

/** Aplica la primera regla que coincide. Nunca pisa una categoría puesta a mano. */
export function applyRules(tx, rules) {
  if (tx.categorySource === 'manual') return tx;
  const rule = sortRules(rules).find((r) => matches(r, tx));
  if (!rule) return tx;
  const { categoryId, merchant, excluded } = rule.set;
  return {
    ...tx,
    categoryId: categoryId ?? tx.categoryId,
    merchant: merchant || tx.merchant,
    excluded: excluded || tx.excluded,
    categorySource: categoryId ? 'rule' : tx.categorySource,
    ruleId: rule.id,
  };
}

export function validateRule(rule) {
  const errors = [];
  if (!rule.value.trim()) errors.push('Escribe el texto que hay que buscar.');
  if (rule.match === 'regex') {
    try {
      new RegExp(rule.value);
    } catch {
      errors.push('La expresión regular no es válida.');
    }
  }
  if (rule.amountMinCents != null && rule.amountMaxCents != null && rule.amountMinCents > rule.amountMaxCents) errors.push('El importe mínimo es mayor que el máximo.');
  if (!rule.set.categoryId && !rule.set.excluded && !rule.set.merchant) errors.push('Elige una categoría, un comercio o excluir el movimiento.');
  return errors;
}

export const nextPriority = (rules) => Math.max(0, ...rules.map((r) => r.priority)) + 10;
