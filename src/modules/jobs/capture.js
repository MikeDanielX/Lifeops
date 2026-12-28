/**
 * Se inyecta en la pestaña con chrome.scripting.executeScript, así que debe ser
 * autocontenida: no puede usar nada de fuera de la función. Solo lee el DOM.
 */
export function extractJob() {
  const clean = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
  const first = (v) => (Array.isArray(v) ? v[0] : v);
  const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
  const isPosting = (o) => list(o?.['@type']).includes('JobPosting');

  function findPosting(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 6) return null;
    if (isPosting(node)) return node;
    for (const child of Array.isArray(node) ? node : [node['@graph'], node.mainEntity, node.itemListElement, node.item]) {
      const found = findPosting(child, depth + 1);
      if (found) return found;
    }
    return null;
  }

  function place(posting) {
    return list(posting.jobLocation)
      .map((loc) => {
        if (typeof loc === 'string') return clean(loc);
        const a = loc?.address;
        if (typeof a === 'string') return clean(a);
        const country = typeof a?.addressCountry === 'string' ? a.addressCountry : a?.addressCountry?.name;
        return [a?.addressLocality, a?.addressRegion, country].map(clean).filter(Boolean).join(', ');
      })
      .filter(Boolean)
      .slice(0, 3)
      .join(' / ');
  }

  function salary(posting) {
    const base = first(posting.baseSalary);
    if (!base) return null;
    const value = typeof base === 'object' ? (base.value ?? base) : base;
    const num = (v) => {
      const n = Number(v);
      return v != null && v !== '' && Number.isFinite(n) && n > 0 ? n : null;
    };
    const single = typeof value === 'object' ? num(value.value) : num(value);
    const min = num(value?.minValue) ?? single;
    const max = num(value?.maxValue) ?? single;
    if (min == null && max == null) return null;
    const unit = clean(value?.unitText ?? base.unitText).toLowerCase();
    return { min, max, currency: clean(base.currency ?? value?.currency) || 'EUR', period: ['year', 'month', 'day', 'hour'].includes(unit) ? unit : 'year' };
  }

  const url = location.href;

  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    let posting = null;
    try {
      posting = findPosting(JSON.parse(script.textContent));
    } catch {
      continue; // JSON-LD roto: se prueba el siguiente
    }
    if (!posting) continue;
    const org = first(posting.hiringOrganization);
    const title = clean(posting.title ?? posting.name);
    const company = clean(typeof org === 'string' ? org : org?.name);
    if (!title || !company) continue;
    return {
      via: 'json-ld',
      title,
      company,
      location: place(posting),
      remote: list(posting.jobLocationType).includes('TELECOMMUTE') ? 'remote' : 'unknown',
      salary: salary(posting),
      url,
      description: typeof posting.description === 'string' ? posting.description.slice(0, 200_000) : '',
      descriptionIsHtml: true,
    };
  }

  const meta = (name) => clean(document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.content);
  const main = document.querySelector('main, article, [role="main"]') ?? document.body;
  return {
    via: 'generic',
    title: meta('og:title') || clean(document.querySelector('h1')?.innerText) || clean(document.title),
    company: meta('og:site_name'),
    location: '',
    remote: 'unknown',
    salary: null,
    url,
    description: (main?.innerText ?? meta('og:description')).slice(0, 200_000),
    descriptionIsHtml: false,
  };
}

export const MAX_DESCRIPTION = 20_000;
