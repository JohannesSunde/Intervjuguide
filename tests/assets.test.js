import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const index = read('index.html');
const app = read('js/app.js');
const worker = read('sw.js');
const manifest = JSON.parse(read('manifest.webmanifest'));

function assertLocalFile(reference) {
  const normalized = reference.replace(/^\.\//, '').replace(/^\//, '');
  const file = path.join(root, normalized);
  assert.equal(fs.existsSync(file), true, `missing local file: ${reference}`);
  assert.equal(fs.statSync(file).size > 0, true, `empty local file: ${reference}`);
}

test('every app DOM ID exists in index.html', () => {
  const htmlIds = new Set([...index.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  const appIds = [...app.matchAll(/\$\('([^']+)'\)/g)].map((match) => match[1]);
  assert.equal(appIds.length > 50, true);
  for (const id of appIds) {
    assert.equal(htmlIds.has(id), true, `app.js references missing #${id}`);
  }
});

test('HTML, controller, manifest, and service-worker assets exist and are non-empty', () => {
  const references = new Set();
  for (const match of index.matchAll(/(?:src|href)="([^"]+)"/g)) {
    references.add(match[1]);
  }
  for (const match of app.matchAll(/makeImage\('([^']+)'/g)) {
    references.add(match[1]);
  }
  for (const icon of manifest.icons) {
    references.add(icon.src);
  }
  const shell = worker.match(/const SHELL = \[([\s\S]*?)\];/)[1];
  for (const match of shell.matchAll(/'(\.\/[^']+)'/g)) {
    references.add(match[1]);
  }
  for (const reference of references) {
    if (/^(?:https?:|#|mailto:)/.test(reference)) continue;
    assertLocalFile(reference);
  }
});

test('runtime files contain no temporary Figma asset URLs', () => {
  for (const file of ['index.html', 'js/app.js', 'css/styles.css', 'sw.js', 'manifest.webmanifest']) {
    assert.equal(read(file).includes('figma.com/api/mcp/asset'), false, `${file} contains a temporary Figma URL`);
  }
});

test('Pages CI runs tests and stages every runtime directory', () => {
  const workflow = read('.github/workflows/pages.yml');
  assert.match(workflow, /run: npm test/);
  assert.match(workflow, /cp -r css js icons assets _site\//);
});

test('manifest and registration satisfy the Android PWA install basics', () => {
  assert.equal(manifest.name, 'Intervjuguide');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './#/projects');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.icons.some((icon) => icon.sizes === '192x192'), true);
  assert.equal(manifest.icons.some((icon) => icon.sizes === '512x512'), true);
  assert.equal(manifest.icons.some((icon) => icon.purpose === 'maskable'), true);
  assert.match(app, /navigator\.serviceWorker\.register\('sw\.js'\)/);
});
