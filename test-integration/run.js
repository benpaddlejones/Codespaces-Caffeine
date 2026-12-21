// Downloads a real VS Code, starts it with this extension under a fake codespace, and runs suite.js inside it.
// Linux needs a display: run with `xvfb-run -a npm run test:integration`.
const fs = require('fs'), os = require('os'), path = require('path');
const { runTests } = require('@vscode/test-electron');

/**
 * Downloads VS Code and runs the integration suite inside it under a fake codespace.
 *
 * Returns:
 *   Promise<void>: Resolves when the tests pass; rejects when they fail.
 */
async function main() {
  const root = path.resolve(__dirname, '..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'caffeine-it-'));
  const home = path.join(tmp, 'home'); // empty, so real agent logs on this machine never leak in
  const workspace = path.join(tmp, 'workspace');
  const claudeLog = path.join(home, '.claude', 'projects', 'p', 'session.jsonl');
  fs.mkdirSync(path.dirname(claudeLog), { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(claudeLog, '{}\n'); // Claude was active just now

  await runTests({
    version: process.env.VSCODE_TEST_VERSION || 'stable',
    extensionDevelopmentPath: root,
    extensionTestsPath: path.join(__dirname, 'suite.js'),
    launchArgs: [workspace, '--disable-extensions', '--disable-workspace-trust', '--user-data-dir', path.join(tmp, 'user')],
    extensionTestsEnv: {
      CODESPACES: 'true', GITHUB_USER: 'me', GITHUB_REPOSITORY: 'me/x',
      HOME: home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', COPILOT_HOME: '', XDG_DATA_HOME: '',
      CAFFEINE_TEST_HOME: home, CAFFEINE_TEST_WORKSPACE: workspace,
    },
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
