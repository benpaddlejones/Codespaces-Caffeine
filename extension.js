const vscode = require('vscode');
const {
  MINUTE, MAX_MINUTES, agentReport, lastAgentActivity, shouldBeat, ownsRepo, parseDuration, formatLeft,
} = require('./core');

const CHECK_EVERY = 30_000;
const STATE = 'state';
const TERMINAL_NAME = 'Keep-Alive';
const WARN_BEFORE = 5 * 60_000;
/**
 * Formats a timestamp as a local clock time.
 *
 * Args:
 *   ms (number): Time in milliseconds since the epoch.
 *
 * Returns:
 *   string: Hours and minutes in the user's locale.
 */
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Activates the extension: creates the status bar item, commands and watchers.
 *
 * Args:
 *   context (vscode.ExtensionContext): The extension context.
 *
 * Returns:
 *   Promise<{status: Function, check: Function}>: A small API used by tests.
 */
async function activate(context) {
  const inCodespace = process.env.CODESPACES === 'true';
  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  bar.command = 'codespaceKeepalive.choose';
  const log = vscode.window.createOutputChannel('Codespace Caffeine');
  /**
   * Writes a timestamped line to the output channel.
   *
   * Args:
   *   msg (string): The message.
   */
  const say = (msg) => log.appendLine(`[${new Date().toLocaleTimeString()}] ${msg}`);

  let terminal;
  let lastBeat = 0;
  let checking = false;
  let checkAgain = false;
  let disposed = false;
  // Editor-based agents (Copilot agent mode, Cline, Roo…) leave no log we can read,
  // so edits and commands in this workspace count as activity too.
  let workspaceActivity = 0;
  let warnedFor = 0; // the timer end we already warned about
  let last = { mode: '', active: false, who: '', lastActivity: 0 }; // as of the last check

  /**
   * Reads the saved mode. Starts in 'auto' only on your own repos; elsewhere an
   * organisation may set an idle limit.
   *
   * Returns:
   *   {mode: string, until?: number}: The current state.
   */
  const getState = () =>
    context.workspaceState.get(STATE) || { mode: ownsRepo() ? 'auto' : 'off' };
  /**
   * Gets the extension's settings.
   *
   * Returns:
   *   vscode.WorkspaceConfiguration: The `codespaceKeepalive` configuration.
   */
  const config = () => vscode.workspace.getConfiguration('codespaceKeepalive');
  /**
   * Builds the agent options from settings.
   *
   * Returns:
   *   {enabled: string[] | undefined, extraPaths: string[]}: Options for core.js.
   */
  const agentOptions = () => {
    const enabled = config().get('agents');
    return { enabled: Array.isArray(enabled) ? enabled : undefined, extraPaths: config().get('extraPaths') || [] };
  };
  /**
   * Reads a numeric setting, never below 1.
   *
   * Args:
   *   name (string): Setting name.
   *   fallback (number): Value used when the setting is missing or not a number.
   *
   * Returns:
   *   number: The setting value.
   */
  const setting = (name, fallback) => Math.max(1, Number(config().get(name)) || fallback);
  /**
   * Tells whether workspace edits and commands count as activity.
   *
   * Returns:
   *   boolean: False only when the `watchWorkspace` setting is false.
   */
  const watchWorkspace = () => config().get('watchWorkspace') !== false;
  /** Records workspace activity at the current time, if watching is enabled. */
  const noteWorkspaceActivity = () => { if (watchWorkspace()) workspaceActivity = Date.now(); };

  /** Disposes the heartbeat terminal, if open, and resets the heartbeat clock. */
  function closeTerminal() {
    const old = terminal;
    terminal = undefined;
    lastBeat = 0;
    if (old) old.dispose();
  }

  /**
   * Sends one heartbeat, opening the Keep-Alive terminal first if needed.
   *
   * Args:
   *   now (number): The current time in ms.
   */
  function beat(now) {
    if (!terminal) {
      // A real terminal running `cat`: each line sent is terminal input, and its echo is
      // terminal output. Codespaces documents both as activity.
      say('Opening the Keep-Alive terminal.');
      terminal = vscode.window.createTerminal({
        name: TERMINAL_NAME,
        shellPath: '/bin/sh',
        shellArgs: ['-c', 'echo "Keep-alive running. Close this terminal to turn it off."; exec cat >/dev/null'],
        iconPath: new vscode.ThemeIcon('pulse'),
        isTransient: true,
      });
    }
    terminal.sendText(`heartbeat ${new Date(now).toISOString()}`);
    lastBeat = now;
  }

  /**
   * Updates the status bar text and tooltip.
   *
   * Args:
   *   state (object): The current state (`mode`, and `until` when timed).
   *   active (boolean): Whether the codespace is being kept awake.
   *   who (string | undefined): What caused the activity, shown in auto mode.
   */
  function render(state, active, who) {
    if (state.mode === 'timed' && active) {
      bar.text = `$(coffee) ${formatLeft(state.until - Date.now())} left`;
      bar.tooltip = `Keeping this codespace awake until ${clock(state.until)}. After that, the normal Codespaces idle timeout applies. Click to add time or stop.`;
    } else if (state.mode === 'off') {
      bar.text = '$(coffee) Caffeine off';
      bar.tooltip = 'This codespace will sleep after its normal idle timeout. Click to keep it awake.';
    } else if (!active) {
      bar.text = '$(watch) Caffeine waiting';
      bar.tooltip = 'No AI agent is working, so the codespace can sleep. Heartbeats restart when one does. Click to change.';
    } else {
      bar.text = `$(pulse) Awake for ${who}`;
      bar.tooltip = `Activity from ${who}, so this codespace is being kept awake. Click to change.`;
    }
    bar.show();
  }

  /**
   * Warns once, shortly before a timer ends, with a one-click way to add time.
   *
   * Args:
   *   state (object): The current state.
   *   now (number): The current time in ms.
   */
  function warnBeforeEnd(state, now) {
    if (state.mode !== 'timed' || warnedFor === state.until || state.until - now > WARN_BEFORE) return;
    warnedFor = state.until;
    vscode.window.showWarningMessage(
      `Keep-awake ends at ${clock(state.until)}. The codespace will then sleep after its normal idle timeout.`,
      'Add 1 hour', 'Let it sleep',
    ).then((answer) => { if (answer === 'Add 1 hour') return addTime(60); }, console.error);
  }

  /**
   * Runs one check: scans for activity, updates state, sends a heartbeat if due and
   * refreshes the status bar. Overlapping calls are merged into one follow-up check.
   *
   * Returns:
   *   Promise<void>: Resolves when the check, and any queued re-check, finishes.
   */
  async function check() {
    if (disposed) return;
    if (checking) { checkAgain = true; return; } // a scan is running: re-check when it ends
    checking = true;
    try {
      let agent = { time: 0, name: '' };
      if (getState().mode === 'auto') agent = await lastAgentActivity(agentOptions());
      if (disposed) return;
      const fromWorkspace = watchWorkspace() && workspaceActivity > agent.time;
      const lastActivity = fromWorkspace ? workspaceActivity : agent.time;
      const who = fromWorkspace ? 'workspace activity' : agent.name;
      let state = getState(); // re-read: the mode may have changed during the scan
      const now = Date.now();
      if (state.mode === 'timed' && now >= state.until) {
        state = { mode: 'off' };
        await context.workspaceState.update(STATE, state);
        say('Keep-awake timer finished.');
        vscode.window.showInformationMessage('Keep-awake finished. The codespace will now sleep after its normal idle timeout.');
      }
      const active = shouldBeat({
        ...state, lastActivity, now, quietMinutes: setting('quietMinutes', 20),
      });
      if (!active) closeTerminal();
      else if (now - lastBeat >= setting('heartbeatMinutes', 4) * MINUTE) beat(now);
      if (state.mode !== last.mode || active !== last.active || (active && who !== last.who)) {
        say(`Mode ${state.mode}: ${active ? `awake${state.mode === 'auto' ? ` for ${who}` : ''}` : 'not keeping awake'}.`);
      }
      last = { mode: state.mode, active, who, lastActivity };
      render(state, active, who);
      warnBeforeEnd(state, now);
    } finally {
      checking = false;
    }
    if (checkAgain) { checkAgain = false; await check(); }
  }

  const TIMER_PRESETS = [30, 60, 120, 240, 480];
  /**
   * Builds a quick pick item for a timer length.
   *
   * Args:
   *   minutes (number): Timer length in minutes.
   *
   * Returns:
   *   {label: string, mode: string, minutes: number}: The menu item.
   */
  const timerItem = (minutes) => ({ label: `$(coffee) Keep awake for ${formatLeft(minutes * MINUTE)}`, mode: 'timed', minutes });

  /**
   * Asks for a custom duration such as 45m, 1h30m or 2h.
   *
   * Returns:
   *   Promise<number | undefined>: Minutes, or undefined if cancelled or invalid.
   */
  async function askDuration() {
    const text = await vscode.window.showInputBox({
      title: 'Keep this codespace awake for how long?',
      prompt: 'For example 45m, 1h30m or 3h (at most 24h). A plain number means minutes.',
      validateInput: (v) => (parseDuration(v) > 0 ? undefined : 'Enter a time such as 45m, 1h30m or 3h, up to 24h.'),
    });
    const minutes = parseDuration(text || '');
    return minutes > 0 ? minutes : undefined;
  }

  /**
   * Shows a menu, or takes the choice directly. The org-repo confirmation always shows.
   *
   * Args:
   *   arg (string | number | undefined): 'auto', 'off', or a number of hours (handy for
   *     keybindings and tests). Shows the menu when omitted.
   *
   * Returns:
   *   Promise<void>: Resolves once the choice has been applied or dismissed.
   */
  async function choose(arg) {
    if (!inCodespace) {
      vscode.window.showInformationMessage('Keep-Alive only runs inside a GitHub Codespace.');
      return;
    }
    if (arg !== undefined) {
      const n = Number(arg);
      if (arg === 'auto' || arg === 'off') return apply({ mode: arg });
      if (n > 0 && n <= 24) return apply({ mode: 'timed', minutes: Math.round(n * 60) });
      vscode.window.showErrorMessage(`Codespace Caffeine: unknown mode ${JSON.stringify(arg)}.`);
      return;
    }
    const state = getState();
    const timing = state.mode === 'timed' && state.until > Date.now();
    const items = [
      ...(timing ? [
        { label: '$(add) Add 30 minutes', add: 30 },
        { label: '$(add) Add 1 hour', add: 60 },
        { label: '$(debug-stop) Stop the timer', description: 'Sleeps after the normal idle timeout', mode: 'off' },
        { label: '', kind: vscode.QuickPickItemKind?.Separator },
      ] : []),
      ...TIMER_PRESETS.map(timerItem),
      { label: '$(edit) Keep awake for a custom time…', custom: true },
      { label: '', kind: vscode.QuickPickItemKind?.Separator },
      { label: '$(pulse) While an AI agent works', description: 'Sleeps normally once agents go quiet', mode: 'auto' },
      ...(timing ? [] : [{ label: '$(circle-slash) Off', description: 'Normal Codespaces idle timeout', mode: 'off' }]),
    ];
    const placeHolder = timing
      ? `Awake until ${clock(state.until)} (${formatLeft(state.until - Date.now())} left). You are billed while it runs.`
      : 'Keep this codespace awake? You are billed for the time it runs.';
    const pick = await vscode.window.showQuickPick(items, { placeHolder });
    if (!pick) return;
    if (pick.add) return addTime(pick.add);
    if (pick.custom) {
      const minutes = await askDuration();
      if (minutes) await apply({ mode: 'timed', minutes });
      return;
    }
    await apply(pick);
  }

  /**
   * Opens the timer choices straight away: the quick way to keep it awake.
   *
   * Returns:
   *   Promise<void>: Resolves once a timer is started or the menu is dismissed.
   */
  async function keepAwake() {
    if (!inCodespace) return choose();
    /** @type {any} */
    const pick = await vscode.window.showQuickPick(
      [...TIMER_PRESETS.map(timerItem), { label: '$(edit) Custom time…', custom: true }],
      { placeHolder: 'Keep this codespace awake for…  Afterwards the normal idle timeout applies.' },
    );
    if (!pick) return;
    const minutes = pick.custom ? await askDuration() : pick.minutes;
    if (minutes) await apply({ mode: 'timed', minutes });
  }

  /**
   * Adds time to a running timer, or starts one.
   *
   * Args:
   *   minutes (number): Minutes to add. Defaults to 60; non-positive values are ignored.
   *
   * Returns:
   *   Promise<void>: Resolves once the state is saved and checked.
   */
  async function addTime(minutes = 60) {
    const m = Number(minutes);
    if (!(m > 0)) return;
    const state = getState();
    if (state.mode === 'timed' && state.until > Date.now()) {
      const until = Math.min(state.until + m * MINUTE, Date.now() + MAX_MINUTES * MINUTE);
      await context.workspaceState.update(STATE, { mode: 'timed', until });
      say(`Added ${formatLeft(m * MINUTE)}; awake until ${clock(until)}.`);
      await check();
    } else {
      await apply({ mode: 'timed', minutes: m });
    }
  }

  /**
   * Saves a new mode, asking for confirmation first on repos you do not own.
   *
   * Args:
   *   pick (object): The chosen item, with `mode` and optionally `minutes`.
   *
   * Returns:
   *   Promise<void>: Resolves once applied, or immediately if declined.
   */
  async function apply(pick) {
    if (!inCodespace) return;
    if (pick.mode !== 'off' && !ownsRepo()) {
      const ok = await vscode.window.showWarningMessage(
        'This repository is not under your own account.',
        { modal: true, detail: 'Its organisation may limit idle time and pay for this codespace. Only continue if you are allowed to keep it running.' },
        'Keep awake',
      );
      if (ok !== 'Keep awake') return;
    }
    const state = { mode: pick.mode };
    if (pick.minutes) state.until = Date.now() + Math.min(pick.minutes, MAX_MINUTES) * MINUTE;
    await context.workspaceState.update(STATE, state);
    lastBeat = 0;
    say(`Mode set to ${pick.mode}${pick.minutes ? ` for ${formatLeft(pick.minutes * MINUTE)}` : ''}.`);
    await check();
  }

  /**
   * Writes the current status and each agent's last activity to the output channel.
   *
   * Returns:
   *   Promise<void>: Resolves once the report is shown.
   */
  async function showStatus() {
    /**
     * Formats how long ago a time was.
     *
     * Args:
     *   t (number): Time in ms, or 0 for never.
     *
     * Returns:
     *   string: For example '5 min ago', or 'never'.
     */
    const ago = (t) => (t ? `${Math.round((Date.now() - t) / MINUTE)} min ago` : 'never');
    const lines = [
      `Running in a codespace: ${inCodespace ? 'yes' : 'no'}`,
      `Repository owned by you: ${ownsRepo() ? 'yes' : 'no'}`,
      `Mode: ${getState().mode}, keeping awake: ${last.active ? 'yes' : 'no'}`,
      ...(getState().mode === 'timed' ? [`Timer ends: ${clock(getState().until)}`] : []),
      `Heartbeat terminal open: ${terminal ? 'yes' : 'no'}`,
      `Workspace activity (${watchWorkspace() ? 'watched' : 'not watched'}): ${ago(workspaceActivity)}`,
      ...(await agentReport(agentOptions())).map((a) => `${a.name}: ${ago(a.time)}  [${a.dirs.join(', ')}]`),
    ];
    log.appendLine('--- Status ---');
    lines.forEach((l) => log.appendLine(l));
    log.show(true);
  }

  const api = { status: () => ({ ...last, ...getState(), terminal, text: bar.text }), check };

  context.subscriptions.push(
    bar, log,
    vscode.commands.registerCommand('codespaceKeepalive.choose', choose),
    vscode.commands.registerCommand('codespaceKeepalive.showStatus', showStatus),
    vscode.commands.registerCommand('codespaceKeepalive.keepAwake', keepAwake),
    vscode.commands.registerCommand('codespaceKeepalive.addTime', addTime),
  );
  if (!inCodespace) { say('Not in a GitHub Codespace, so keep-alive is inactive.'); return api; }

  const timer = setInterval(() => check().catch(console.error), CHECK_EVERY);
  const ignored = /[\\/](\.git|node_modules)([\\/]|$)/;
  /**
   * Counts a file event as workspace activity, unless it is in .git or node_modules.
   *
   * Args:
   *   uri (vscode.Uri): The file that changed.
   */
  const onFile = (uri) => { if (!ignored.test(uri.fsPath)) noteWorkspaceActivity(); };
  const files = vscode.workspace.createFileSystemWatcher('**/*');
  context.subscriptions.push(
    files, files.onDidCreate(onFile), files.onDidChange(onFile), files.onDidDelete(onFile),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.scheme === 'file' && e.contentChanges.length) onFile(e.document.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('codespaceKeepalive')) return check().catch(console.error);
    }),
  );
  // Commands run by an agent in a VS Code terminal (VS Code 1.93+).
  const win = /** @type {any} */ (vscode.window); // not in the 1.85 typings
  if (win.onDidStartTerminalShellExecution) {
    context.subscriptions.push(win.onDidStartTerminalShellExecution((e) => {
      if (e.terminal !== terminal) noteWorkspaceActivity();
    }));
  }
  context.subscriptions.push(
    vscode.window.onDidCloseTerminal(async (closed) => {
      if (closed !== terminal) return; // we closed it ourselves, or it is not ours
      terminal = undefined;
      lastBeat = 0;
      await context.workspaceState.update(STATE, { mode: 'off' });
      say('Keep-Alive terminal closed by you, so keep-alive is off.');
      last = { ...last, mode: 'off', active: false };
      render({ mode: 'off' }, false);
    }),
    { dispose() { disposed = true; clearInterval(timer); closeTerminal(); } },
  );
  await check();
  return api;
}

/** Called when the extension is deactivated. Cleanup is handled by context.subscriptions. */
function deactivate() {}

module.exports = { activate, deactivate };
