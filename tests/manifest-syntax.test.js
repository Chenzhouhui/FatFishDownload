'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

test('manifest.json is valid MV3 and all referenced files exist', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.background && manifest.background.service_worker);
  assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));

  assert.ok(manifest.action && manifest.action.default_popup);
  assert.ok(fs.existsSync(path.join(ROOT, manifest.action.default_popup)));

  const iconSets = [manifest.icons, manifest.action.default_icon];
  for (const set of iconSets) {
    for (const rel of Object.values(set)) {
      assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing icon: ${rel}`);
    }
  }

  for (const htmlFile of ['popup.html', 'offscreen.html']) {
    const html = fs.readFileSync(path.join(ROOT, htmlFile), 'utf8');
    const scripts = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(scripts.length > 0, `No scripts found in ${htmlFile}`);
    for (const s of scripts) {
      assert.ok(fs.existsSync(path.join(ROOT, s)), `Missing script ${s} referenced by ${htmlFile}`);
    }
  }
});

test('all extension JS files parse cleanly without syntax errors', () => {
  const jsFiles = fs.readdirSync(ROOT).filter((f) => f.endsWith('.js'));
  assert.ok(jsFiles.length >= 8);
  for (const file of jsFiles) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.doesNotThrow(() => new vm.Script(src, { filename: file }));
  }
});
