// Checks the security claims in SECURITY.md, in one command: `npm run verify`.
// To check a downloaded package instead of the installed copy: `npm run verify -- path/to/file.vsix`.
const { spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const pkg = require('../package.json');

const root = path.join(__dirname, '..');
const CODE = /\.([cm]?[jt]sx?|node|wasm|sh)$/;
const results = [];
const run = (cmd, args) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 1e8 });
const report = (mark, name, detail = '') => results.push(`  ${mark} ${name}${detail && `\n      ${detail.trim().replace(/\n/g, '\n      ')}`}`);

/**
 * Lists the installed copies of this extension in one VS Code extensions folder. After an
 * update, VS Code can keep the old version's folder for a while, marked in `.obsolete`. It is
 * no longer in use, so it is left out.
 *
 * Args:
 *   dir (string): The extensions folder.
 *
 * Returns:
 *   string[]: Full paths of the installed copies.
 */
function installed(dir) {
  if (!fs.existsSync(dir)) return [];
  let old = {};
  try { old = JSON.parse(fs.readFileSync(path.join(dir, '.obsolete'), 'utf8')); } catch { /* nothing waiting to be removed */ }
  return fs.readdirSync(dir).filter((f) => f.startsWith(`${pkg.publisher}.${pkg.name}-`) && !old[f]).map((f) => path.join(dir, f));
}

/**
 * Compares a packaged copy of the extension with the source in this checkout.
 *
 * Args:
 *   label (string): What is being compared, shown in the report.
 *   files (string[]): Every file in the copy.
 *   read (Function): Returns the contents of one of those files as a string.
 */
function compare(label, files, read) {
  const version = JSON.parse(read('package.json')).version;
  if (version !== pkg.version) {
    report('✖', label, `It is version ${version}, but this checkout is ${pkg.version}. Update the extension and check again.\nTo check ${version} itself (needs 1.0.1 or later), run: git checkout v${version}`);
    return;
  }
  const wrong = ['core.js', 'extension.js'].filter((f) => !files.includes(f) || read(f) !== fs.readFileSync(path.join(root, f), 'utf8'));
  const extra = files.filter((f) => CODE.test(f) && f !== 'core.js' && f !== 'extension.js');
  const bad = [...wrong.map((f) => `${f} differs from this source`), ...extra.map((f) => `${f} is not in this source`)];
  if (bad.length) bad.push(`If this checkout has changes made after the release, run: git checkout v${version}`);
  report(bad.length ? '✖' : '✔', label, bad.join('\n'));
}

const source = run(process.execPath, ['--test', 'test/no-network.test.js']);
report(source.status === 0 ? '✔' : '✖', 'Source: only approved modules, file calls and VS Code APIs', source.status === 0 ? '' : source.stdout);

if (process.platform !== 'linux' || run('strace', ['-V']).error) {
  report('–', 'Runtime trace: NOT RUN', 'Needs Linux and strace: sudo apt-get update && sudo apt-get install -y strace');
} else {
  const trace = run('sh', ['scripts/trace-network.sh']);
  report(trace.status === 0 ? '✔' : '✖', 'Runtime trace: no internet sockets opened', trace.status === 0 ? '' : trace.stdout + trace.stderr);
}

const vsix = process.argv[2] && path.resolve(process.env.INIT_CWD || '.', process.argv[2]);
if (vsix) {
  const list = run('unzip', ['-Z1', vsix]);
  if (list.status !== 0) report('✖', `Package ${vsix}`, list.error ? 'Needs unzip.' : list.stderr || 'Could not read it.');
  else {
    const files = list.stdout.split('\n').filter((f) => f.startsWith('extension/')).map((f) => f.slice('extension/'.length));
    compare(`Package ${vsix} matches this source`, files, (f) => run('unzip', ['-p', vsix, `extension/${f}`]).stdout);
  }
} else {
  const found = ['.vscode-remote', '.vscode-server', '.vscode'].flatMap((d) => installed(path.join(os.homedir(), d, 'extensions')));
  for (const dir of found) {
    const files = fs.readdirSync(dir, { recursive: true }).map((f) => String(f).split(path.sep).join('/'));
    compare(`Installed copy ${dir} matches this source`, files, (f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  if (!found.length) report('–', 'Installed copy: NOT CHECKED', 'The extension is not installed on this machine.');
}

console.log(`\nCodespace Caffeine ${pkg.version}\n${results.join('\n')}\n`);
process.exitCode = results.some((r) => r.startsWith('  ✖')) ? 1 : 0;
