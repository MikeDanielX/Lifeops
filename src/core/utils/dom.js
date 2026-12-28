// Única vía para construir UI. Los textos entran siempre como nodos de texto:
// aquí no se usa innerHTML.

const PROPS = new Set(['value', 'checked', 'selected', 'disabled', 'hidden', 'open', 'draggable', 'multiple', 'required', 'readOnly']);

/** Devuelve la URL solo si es http(s) o un hash interno; si no, null. */
export function safeUrl(url) {
  if (typeof url !== 'string') return null;
  if (url.startsWith('#')) return url;
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol) ? url : null;
  } catch {
    return null;
  }
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  const deferred = {};
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value == null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'style') for (const [p, v] of Object.entries(value)) node.style.setProperty(p, v);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'href') {
      const url = safeUrl(value);
      if (url) node.setAttribute('href', url);
    } else if (PROPS.has(key)) deferred[key] = value;
    else if (value !== false) node.setAttribute(key, value === true ? '' : value);
  }
  append(node, children);
  // `value` en un <select> solo funciona cuando ya existen sus opciones.
  Object.assign(node, deferred);
  return node;
}

function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false || child === true) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function mount(container, ...children) {
  container.replaceChildren();
  append(container, children);
}

/** HTML ajeno → texto plano. DOMParser crea un documento inerte: no ejecuta nada. */
export function htmlToText(html) {
  const parse = (source) => {
    const spaced = source.replace(/<(br|\/p|\/li|\/div|\/h[1-6]|\/ul|\/ol)\b[^>]*>/gi, '\n$&');
    const doc = new DOMParser().parseFromString(spaced, 'text/html');
    doc.querySelectorAll('script, style').forEach((n) => n.remove());
    return doc.body.textContent;
  };
  let text = parse(html);
  if (/<\/?(p|br|li|ul|div|strong|b|h[1-6])\b/i.test(text)) text = parse(text); // venía escapado dos veces
  return text.replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
