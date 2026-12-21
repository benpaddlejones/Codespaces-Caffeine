// Runs inside a real VS Code. Exercises the extension through the real API: activation,
// commands, settings, the file watcher and a real terminal process.
const assert = require('assert');
const fs = require('fs'), path = require('path');
const vscode = require('vscode');

const pkg = require('../package.json');
const ID = `${pkg.publisher}.${pkg.name}`;
const home = process.env.CAFFEINE_TEST_HOME;
const workspace = process.env.CAFFEINE_TEST_WORKSPACE;
/**
 * Waits for a while.
 *
 * Args:
 *   ms (number): Milliseconds to wait.
 *
 * Returns:
 *   Promise<void>: Resolves after the delay.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * Lists the open Keep-Alive terminals.
 *
 * Returns:
 *   vscode.Terminal[]: Terminals named 'Keep-Alive'.
 */
const keepAliveTerminals = () => vscode.window.terminals.filter((t) => t.name === 'Keep-Alive');

/**
 * Polls until a test function returns something truthy.
 *
 * Args:
 *   what (string): Description used in the timeout error.
 *   test (Function): Function returning a value or promise; truthy means done.
 *   ms (number): Longest time to wait in milliseconds.
 *
 * Returns:
 *   Promise<any>: The truthy value.
 *
 * Raises:
 *   Error: If the time runs out.
 */
async function waitFor(what, test, ms = 10_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`);
    await sleep(100);
  }
}

const results = [];
/**
 * Runs one named step and records its result; rethrows on failure.
 *
 * Args:
 *   name (string): Step description.
 *   fn (Function): Async function containing the assertions.
 *
 * Returns:
 *   Promise<void>: Resolves if the step passed.
 */
async function step(name, fn) {
  try {
    await fn();
    results.push(`  ✔ ${name}`);
  } catch (e) {
    results.push(`  ✖ ${name}\n    ${e.message}`);
    throw e;
  }
}

/**
 * Runs every step of the suite against the real VS Code API.
 *
 * Returns:
 *   Promise<void>: Resolves if all steps pass.
 */
async function run() {
  const config = vscode.workspace.getConfiguration('codespaceKeepalive');
  /**
   * Updates a global codespaceKeepalive setting.
   *
   * Args:
   *   key (string): Setting name.
   *   value (any): New value.
   *
   * Returns:
   *   Thenable<void>: Resolves when saved.
   */
  const set = (key, value) => config.update(key, value, vscode.ConfigurationTarget.Global);
  let api;
  try {
    await step('activates on startup and returns its API', async () => {
      const ext = vscode.extensions.getExtension(ID);
      assert.ok(ext, `${ID} is installed`);
      api = await waitFor('activation', async () => (ext.isActive ? ext.exports : (await ext.activate(), ext.exports)));
      assert.equal(typeof api.status, 'function');
    });

    await step('registers its commands', async () => {
      const all = await vscode.commands.getCommands(true);
      const ids = require('../package.json').contributes.commands.map((c) => c.command);
      for (const c of ids) assert.ok(all.includes(c), c);
    });

    await step('declares settings with the documented defaults', () => {
      assert.equal(config.get('heartbeatMinutes'), 4);
      assert.equal(config.get('quietMinutes'), 20);
      assert.equal(config.get('watchWorkspace'), true);
      assert.deepEqual(config.get('extraPaths'), []);
      assert.equal(config.get('agents').length, 6);
    });

    await step('sees Claude Code activity and opens a live Keep-Alive terminal', async () => {
      await api.check();
      assert.equal(api.status().who, 'Claude Code');
      assert.ok(api.status().active);
      const [term] = await waitFor('Keep-Alive terminal', () => keepAliveTerminals().length && keepAliveTerminals());
      const pid = await waitFor('terminal process', () => term.processId);
      assert.ok(pid > 0, 'heartbeat shell is running');
      assert.match(api.status().text, /Awake for Claude Code/);
    });

    await step('the agents setting turns Claude off and closes the terminal', async () => {
      await set('agents', []);
      await waitFor('terminal to close', () => keepAliveTerminals().length === 0);
      assert.equal(api.status().active, false);
      assert.equal(api.status().mode, 'auto', 'still auto, just waiting');
    });

    await step('a file written in the workspace counts as activity (real file watcher)', async () => {
      await sleep(1000); // let the watcher start
      fs.writeFileSync(path.join(workspace, 'agent-output.txt'), 'hello');
      await waitFor('workspace activity', async () => { await api.check(); return api.status().active; });
      assert.equal(api.status().who, 'workspace activity');
      await waitFor('Keep-Alive terminal', () => keepAliveTerminals().length === 1);
    });

    await step('extraPaths detects an unlisted agent', async () => {
      await set('watchWorkspace', false);
      await waitFor('terminal to close', () => keepAliveTerminals().length === 0);
      const dir = path.join(home, 'my-agent');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'log.txt'), 'x');
      await set('extraPaths', ['~/my-agent']);
      await waitFor('extra path activity', () => api.status().who === 'AI agent' && api.status().active);
    });

    await step('closing the terminal yourself turns keep-alive off', async () => {
      const [term] = await waitFor('Keep-Alive terminal', () => keepAliveTerminals().length && keepAliveTerminals());
      term.dispose();
      await waitFor('mode off', () => api.status().mode === 'off');
      assert.match(api.status().text, /off/);
    });

    await step('choosing a timed mode keeps it awake regardless of agents', async () => {
      await set('extraPaths', []);
      await vscode.commands.executeCommand('codespaceKeepalive.choose', 1);
      assert.equal(api.status().mode, 'timed');
      assert.equal(api.status().text, '$(coffee) 1h left', 'countdown in the status bar');
      await waitFor('Keep-Alive terminal', () => keepAliveTerminals().length === 1);
    });

    await step('Add 1 Hour extends the countdown', async () => {
      await vscode.commands.executeCommand('codespaceKeepalive.addTime');
      assert.equal(api.status().text, '$(coffee) 2h left');
    });

    await step('choosing off closes the terminal', async () => {
      await vscode.commands.executeCommand('codespaceKeepalive.choose', 'off');
      await waitFor('terminal to close', () => keepAliveTerminals().length === 0);
    });

    await step('show status runs', async () => {
      await vscode.commands.executeCommand('codespaceKeepalive.showStatus');
    });
  } finally {
    console.log(`\nCodespace Caffeine integration tests\n${results.join('\n')}\n`);
    for (const k of ['agents', 'watchWorkspace', 'extraPaths']) await set(k, undefined);
  }
}

module.exports = { run };
