import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import test from 'node:test';

const files = globSync('{src,app,popup}/**/*.{js,html}', { cwd: new URL('..', import.meta.url) }).map((f) => [f, readFileSync(new URL(`../${f.replaceAll('\\', '/')}`, import.meta.url), 'utf8')]);

test('ningún sumidero de HTML ni código dinámico en la UI', () => {
  assert.ok(files.length > 10);
  for (const [name, code] of files) assert.doesNotMatch(code, /\.(inner|outer)HTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, name);
});
test('la lógica pura no toca chrome.* ni el DOM', () => {
  for (const [name, code] of files.filter(([n]) => /\.logic\.js$|core.(alerts|metrics|backup|migrations)\.js$/.test(n))) assert.doesNotMatch(code, /\bchrome\.\w|\bdocument\.|\bwindow\./, name);
});
