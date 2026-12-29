// Everything to check before publishing to the VS Code Marketplace, in one command.
// Linux needs a display for the real VS Code tests: run `xvfb-run -a npm run preflight`.
const { execSync } = require('child_process');
const path = require('path');
const pkg = require('../package.json');

const root = path.join(__dirname, '..');
const minVersion = pkg.engines.vscode.replace(/^[\^~>=]+/, '');
const steps = [
  ['Publisher is a real Marketplace publisher', () => {
    if (!pkg.publisher || pkg.publisher === 'local') {
      throw new Error('package.json "publisher" is a placeholder. Create a publisher at https://marketplace.visualstudio.com/manage and put its ID here.');
    }
  }],
  ['Type check', 'npm run check'],
  ['Unit and manifest tests', 'npm test'],
  ['Files that will ship (vsce ls)', 'npx vsce ls --tree'],
  ['Marketplace manifest validation and secret scan (vsce package)', `npx vsce package -o ${pkg.name}-${pkg.version}.vsix`],
  ['Package matches the source', `npm run verify -- ${pkg.name}-${pkg.version}.vsix`],
  ['Real VS Code, latest stable', 'npm run test:integration'],
  [`Real VS Code, oldest supported (${minVersion})`, 'npm run test:integration', { VSCODE_TEST_VERSION: minVersion }],
];

const results = [];
for (const [name, step, env] of steps) {
  console.log(`\n=== ${name} ===`);
  try {
    if (typeof step === 'function') step();
    else execSync(step, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
    results.push(`  ✔ ${name}`);
  } catch (e) {
    results.push(`  ✖ ${name}${e.message && typeof step === 'function' ? `\n      ${e.message}` : ''}`);
    if (process.argv.includes('--bail')) break;
  }
}
console.log(`\nPreflight\n${results.join('\n')}`);
process.exitCode = results.some((r) => r.includes('✖')) ? 1 : 0;
