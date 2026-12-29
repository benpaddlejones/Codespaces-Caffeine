// Checks that package.json and the code agree, so a renamed setting or command cannot slip through.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const pkg = require('../package.json');
const { AGENTS } = require('../core');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'extension.js'), 'utf8');
const props = pkg.contributes.configuration.properties;

test('every setting the code reads is declared, and vice versa', () => {
  const read = new Set([...source.matchAll(/(?:get|setting)\('(\w+)'/g)].map((m) => `codespaceKeepalive.${m[1]}`));
  assert.deepEqual([...read].sort(), Object.keys(props).sort());
});

test('every command registered is declared, and vice versa', () => {
  const registered = [...source.matchAll(/registerCommand\('([\w.]+)'/g)].map((m) => m[1]);
  assert.deepEqual(registered.sort(), pkg.contributes.commands.map((c) => c.command).sort());
  assert.ok(registered.includes(source.match(/bar\.command = '([\w.]+)'/)[1]), 'status bar click works');
});

test('agents setting lists exactly the agents in core.js', () => {
  const ids = AGENTS.map((a) => a.id);
  assert.deepEqual(props['codespaceKeepalive.agents'].items.enum, ids);
  assert.deepEqual(props['codespaceKeepalive.agents'].default, ids);
  assert.equal(props['codespaceKeepalive.agents'].items.enumDescriptions.length, ids.length);
});

test('README documents every agent and setting', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  for (const a of AGENTS) assert.ok(readme.includes(a.name), `README mentions ${a.name}`);
  for (const k of Object.keys(props)) assert.ok(readme.includes(k), `README mentions ${k}`);
});

test('manifest basics', () => {
  assert.equal(pkg.main, './extension.js');
  assert.ok(fs.existsSync(path.join(root, pkg.main)));
  assert.deepEqual(pkg.extensionKind, ['workspace'], 'must run in the codespace, not the browser');
  assert.ok(pkg.activationEvents.includes('onStartupFinished'));
  assert.deepEqual(pkg.dependencies || {}, {}, 'no runtime dependencies to bundle');
});

test('the packaged extension leaves out dev files', () => {
  const ignore = fs.readFileSync(path.join(root, '.vscodeignore'), 'utf8');
  for (const p of ['test/**', 'test-integration/**', 'scripts/**', 'node_modules/**', '.vscode/**', '.github/**']) {
    assert.ok(ignore.split('\n').includes(p), `.vscodeignore has ${p}`);
  }
});

// ---- Marketplace readiness ----

const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('the CHANGELOG has an entry for the current version', () => {
  const changelog = read('CHANGELOG.md');
  assert.match(changelog, new RegExp(`^## \\[${pkg.version.replace(/\./g, '\\.')}\\] - \\d{4}-\\d{2}-\\d{2}$`, 'm'));
  assert.match(changelog, new RegExp(`^\\[${pkg.version.replace(/\./g, '\\.')}\\]: https://`, 'm'), 'version link');
});

test('the verify instructions clone the current version', () => {
  for (const doc of ['README.md', 'docs/VERIFY.md']) {
    assert.ok(read(doc).includes(`git clone --branch v${pkg.version} https://`), `${doc} clones v${pkg.version}`);
  }
});

test('the icon is a PNG of at least 128 by 128 pixels', () => {
  const png = fs.readFileSync(path.join(root, pkg.icon));
  assert.equal(png.toString('latin1', 1, 4), 'PNG');
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  assert.ok(width >= 128 && width === height, `icon is ${width}x${height}`);
});

test('marketplace fields are filled in', () => {
  for (const k of ['displayName', 'description', 'version', 'publisher', 'license', 'icon', 'repository', 'bugs', 'homepage', 'categories', 'keywords']) {
    assert.ok(pkg[k], `package.json has ${k}`);
  }
  assert.equal(pkg.private, undefined, 'private packages cannot be published');
  assert.ok(pkg.keywords.length <= 30, 'the Marketplace allows at most 30 keywords');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(pkg.license, 'MIT');
  assert.match(read('LICENSE'), /^MIT License[\s\S]*Permission is hereby granted/);
});

test('documents link only to files that exist', () => {
  for (const doc of ['README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/VERIFY.md']) {
    for (const [, target] of read(doc).matchAll(/\]\(([^)#\s]+)[^)]*\)/g)) {
      if (/^https?:/.test(target)) continue;
      assert.ok(fs.existsSync(path.join(root, path.dirname(doc), target)), `${doc} links to missing ${target}`);
    }
  }
});

test('the packaged README needs no images from the repository', () => {
  assert.doesNotMatch(read('README.md'), /!\[[^\]]*\]\((?!https:)/, 'relative images break on the Marketplace');
});
