// A fake VS Code API, so extension.js can be driven step by step under node --test.
const fs = require('fs'), os = require('os'), path = require('path');
const Module = require('module');

const MINUTE = 60_000;

/**
 * Creates a temporary home folder with a helper to write files into it.
 *
 * Returns:
 *   {home: string, write: (rel: string, ms?: number) => string}: The folder path, and a
 *     function that writes a file at `rel` with modification time `ms` (default now) and
 *     returns its full path.
 */
function makeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'caffeine-'));
  const write = (rel, ms = Date.now()) => {
    const f = path.join(home, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '{}');
    fs.utimesSync(f, ms / 1000, ms / 1000);
    return f;
  };
  return { home, write };
}

/**
 * Loads a fresh copy of extension.js against a fake VS Code and activates it.
 * The fake home folder starts empty, so real agent logs on this machine never leak in.
 *
 * Args:
 *   t (object): The node:test context, used to undo mocks afterwards.
 *   options (object): Optional setup.
 *   options.env (object): process.env values for this run.
 *   options.settings (object): codespaceKeepalive.* values.
 *   options.state (object): Saved workspace state to start from.
 *   options.now (number): The fake current time in ms.
 *   options.files (object): Files to write before activation, as `{ path: minutesAgo }`.
 *
 * Returns:
 *   Promise<object>: A handle holding the fake window state, handlers and helpers.
 */
async function start(t, { env = {}, settings = {}, state, now = Date.now(), files = {} } = {}) {
  const { home, write } = makeHome();
  // files: { 'relative/path': minutesAgo }, written before activation
  for (const [rel, ago] of Object.entries(files)) write(rel, now - ago * MINUTE);
  const saved = { ...process.env };
  for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'COPILOT_HOME', 'XDG_DATA_HOME']) delete process.env[k];
  Object.assign(process.env, { CODESPACES: 'true', GITHUB_USER: 'me', GITHUB_REPOSITORY: 'me/x', HOME: home }, env);
  t.after(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  const h = {
    home, write, now, settings: { ...settings }, store: state ? { state } : {},
    terms: [], messages: [], logLines: [], commands: {}, handlers: {}, pick: undefined, confirm: undefined, input: undefined, answer: undefined, picks: [],
    tick: undefined, interval: undefined, cleared: false,
  };
  /**
   * Makes a fake event registration that stores the handler under a name.
   *
   * Args:
   *   name (string): Key in `h.handlers`.
   *
   * Returns:
   *   Function: Registers a handler and returns a disposable.
   */
  const on = (name) => (f) => { h.handlers[name] = f; return { dispose() {} }; };
  const bar = { show() {}, dispose() {} };
  h.bar = bar;
  const vscode = {
    StatusBarAlignment: { Right: 2 }, ThemeIcon: class {},
    window: {
      createStatusBarItem: () => bar,
      createOutputChannel: () => ({ appendLine: (l) => h.logLines.push(l), show() {}, dispose() {} }),
      createTerminal: (o) => {
        const term = { o, sent: [], sendText(s) { this.sent.push(s); }, dispose() { this.gone = true; h.handlers.closeTerminal?.(this); } };
        h.terms.push(term);
        return term;
      },
      onDidCloseTerminal: on('closeTerminal'),
      onDidStartTerminalShellExecution: on('shellExec'),
      // h.pick chooses the first item whose label contains it; h.picks records each menu shown
      showQuickPick: async (items, o) => { h.picks.push({ items, o }); return items.find((i) => h.pick && i.label.includes(h.pick)); },
      showInputBox: async (o) => { h.inputBox = o; return h.input; },
      // modal = the org-repo confirmation (answered by h.confirm); others answered by h.answer
      showWarningMessage: (m, ...rest) => {
        const modal = rest[0] && rest[0].modal;
        h.messages.push([modal ? 'confirm' : 'warn', m]);
        return Promise.resolve(modal ? h.confirm : h.answer);
      },
      showInformationMessage: (m) => { h.messages.push(['info', m]); },
      showErrorMessage: (m) => { h.messages.push(['error', m]); },
    },
    commands: { registerCommand: (id, f) => { h.commands[id] = f; return { dispose() {} }; } },
    workspace: {
      getConfiguration: () => ({ get: (k) => h.settings[k] }),
      createFileSystemWatcher: () => ({
        onDidCreate: on('fileCreate'), onDidChange: on('fileChange'), onDidDelete: on('fileDelete'), dispose() {},
      }),
      onDidChangeTextDocument: on('docChange'),
      onDidChangeConfiguration: on('configChange'),
    },
  };

  const load = Module._load;
  Module._load = (n, ...r) => (n === 'vscode' ? vscode : load(n, ...r));
  t.after(() => { Module._load = load; });
  const file = require.resolve('../extension');
  delete require.cache[file];

  t.mock.method(global, 'setInterval', (f, ms) => { h.tick = f; h.interval = ms; return 1; });
  t.mock.method(global, 'clearInterval', () => { h.cleared = true; });
  t.mock.method(Date, 'now', () => h.now);

  h.context = {
    subscriptions: [],
    workspaceState: { get: (k) => h.store[k], update: async (k, v) => { h.store[k] = v; } },
  };
  h.api = await require(file).activate(h.context);
  h.advance = async (minutes) => { h.now += minutes * MINUTE; await h.tick(); };
  h.edit = (fsPath) => h.handlers.docChange({ document: { uri: { scheme: 'file', fsPath } }, contentChanges: [{}] });
  h.stop = () => h.context.subscriptions.forEach((s) => s.dispose());
  t.after(h.stop);
  return h;
}

module.exports = { start, makeHome, MINUTE };
