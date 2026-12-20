const test = require('node:test');
const assert = require('node:assert');
const { start } = require('./harness');

const CLAUDE = '.claude/projects/p/s.jsonl';

test('auto mode follows Claude Code activity', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 } });
  assert.equal(h.interval, 30_000, 'checks every 30 seconds');
  assert.equal(h.terms.length, 1);
  assert.equal(h.terms[0].sent.length, 1, 'beats at once');
  assert.match(h.terms[0].sent[0], /^heartbeat \d{4}-/);
  assert.match(h.bar.text, /Awake for Claude Code/);
  await h.advance(1); assert.equal(h.terms[0].sent.length, 1, 'not before the heartbeat interval');
  await h.advance(3); assert.equal(h.terms[0].sent.length, 2, 'beats every 4 minutes');
  await h.advance(17); assert.ok(h.terms[0].gone, 'stops 20 minutes after Claude went quiet');
  assert.match(h.bar.text, /waiting/);
  assert.equal(h.store.state, undefined, 'mode stays auto while waiting');
  h.write(CLAUDE, h.now); await h.tick();
  assert.equal(h.terms[1].sent.length, 1, 'resumes when Claude writes again');
});

test('heartbeat terminal is a quiet cat process', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 } });
  const o = h.terms[0].o;
  assert.equal(o.name, 'Keep-Alive');
  assert.equal(o.shellPath, '/bin/sh');
  assert.match(o.shellArgs.join(' '), /exec cat >\/dev\/null/);
  assert.equal(o.isTransient, true);
});

test('other agents are detected and named', async (t) => {
  const h = await start(t, { files: { '.codex/sessions/r.jsonl': 1, [CLAUDE]: 10 } });
  assert.match(h.bar.text, /Awake for Codex CLI/, 'newest agent wins');
  assert.equal(h.api.status().who, 'Codex CLI');
});

test('agents setting turns detection off per agent', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 }, settings: { agents: ['codex'] } });
  assert.equal(h.terms.length, 0);
  assert.match(h.bar.text, /waiting/);
});

test('extraPaths counts any file written there', async (t) => {
  const h = await start(t, { files: { 'aider/history.md': 0 }, settings: { extraPaths: ['~/aider'] } });
  assert.match(h.bar.text, /Awake for AI agent/);
});

test('workspace activity keeps it awake (editor agents)', async (t) => {
  const h = await start(t);
  assert.equal(h.terms.length, 0, 'nothing yet');
  h.edit('/w/src/app.js'); await h.tick();
  assert.match(h.bar.text, /Awake for workspace activity/, 'document edits count');
  await h.advance(21); assert.ok(h.terms[0].gone);
  h.handlers.fileCreate({ fsPath: '/w/new.txt' }); await h.tick();
  assert.equal(h.terms.length, 2, 'file creation counts');
  await h.advance(21);
  h.handlers.shellExec({ terminal: {} }); await h.tick();
  assert.equal(h.terms.length, 3, 'a command in another terminal counts');
});

test('workspace noise is ignored', async (t) => {
  const h = await start(t);
  h.edit('/w/.git/index');
  h.handlers.fileChange({ fsPath: '/w/node_modules/x/index.js' });
  h.handlers.fileDelete({ fsPath: '/w/.git' });
  h.handlers.docChange({ document: { uri: { scheme: 'output', fsPath: 'x' } }, contentChanges: [{}] });
  h.handlers.docChange({ document: { uri: { scheme: 'file', fsPath: '/w/a.js' } }, contentChanges: [] });
  await h.tick();
  assert.equal(h.terms.length, 0);
});

test('our own heartbeat commands do not count as activity', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 } });
  await h.advance(15);
  h.handlers.shellExec({ terminal: h.terms[0] });
  await h.advance(6);
  assert.ok(h.terms[0].gone, 'quiet 20 minutes after Claude, despite our own terminal');
});

test('watchWorkspace off ignores edits', async (t) => {
  const h = await start(t, { settings: { watchWorkspace: false } });
  h.edit('/w/a.js'); h.handlers.shellExec({ terminal: {} }); await h.tick();
  assert.equal(h.terms.length, 0);
});

test('quietMinutes and heartbeatMinutes settings', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 }, settings: { quietMinutes: 5, heartbeatMinutes: 2 } });
  await h.advance(2); assert.equal(h.terms[0].sent.length, 2, 'beats every 2 minutes');
  await h.advance(3); assert.ok(h.terms[0].gone, 'quiet after 5 minutes');
});

test('bad settings fall back to defaults', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 }, settings: { quietMinutes: 'x', heartbeatMinutes: 0, agents: 'claude' } });
  assert.match(h.bar.text, /Claude Code/, 'non-array agents means all');
  await h.advance(4); assert.equal(h.terms[0].sent.length, 2, 'heartbeat 4');
  await h.advance(15); assert.ok(!h.terms[0].gone, 'quiet 20');
});

test('changing a setting re-checks at once', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 } });
  h.settings.agents = [];
  await h.handlers.configChange({ affectsConfiguration: (s) => s === 'codespaceKeepalive' });
  assert.ok(h.terms[0].gone);
  h.settings.agents = undefined;
  await h.handlers.configChange({ affectsConfiguration: () => false });
  assert.equal(h.terms.length, 1, 'unrelated settings are ignored');
});

test('closing the terminal turns keep-alive off', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 } });
  h.terms[0].dispose(); await null; await null;
  assert.equal(h.store.state.mode, 'off');
  assert.match(h.bar.text, /off/);
  h.write(CLAUDE, h.now); await h.advance(5);
  assert.equal(h.terms.length, 1, 'stays off even with Claude active');
});

test('closing someone else\'s terminal changes nothing', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 } });
  await h.handlers.closeTerminal({});
  assert.equal(h.store.state, undefined);
});

test('timed mode from the menu', async (t) => {
  const h = await start(t);
  h.pick = 'for 2h'; await h.commands['codespaceKeepalive.choose']();
  assert.equal(h.store.state.mode, 'timed');
  assert.equal(h.store.state.until, h.now + 120 * 60_000);
  assert.equal(h.bar.text, '$(coffee) 2h left');
  await h.advance(119); assert.ok(!h.terms[0].gone);
  await h.advance(2); assert.ok(h.terms[0].gone, 'ends after 2 hours');
  assert.equal(h.store.state.mode, 'off');
});

test('choose with an argument skips the menu', async (t) => {
  const h = await start(t);
  const choose = h.commands['codespaceKeepalive.choose'];
  await choose(1); assert.equal(h.store.state.mode, 'timed');
  await choose('off'); assert.equal(h.store.state.mode, 'off'); assert.ok(h.terms[0].gone);
  await choose('auto'); assert.equal(h.store.state.mode, 'auto');
  await choose('nonsense'); assert.equal(h.messages.at(-1)[0], 'error');
  assert.equal(h.store.state.mode, 'auto', 'bad argument changes nothing');
});

test('dismissing the menu changes nothing', async (t) => {
  const h = await start(t);
  h.pick = undefined; await h.commands['codespaceKeepalive.choose']();
  assert.equal(h.store.state, undefined);
});

test('a stored mode survives reloads', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 }, state: { mode: 'off' } });
  assert.equal(h.terms.length, 0);
});

test('organisation repos start off and need confirmation', async (t) => {
  const h = await start(t, { env: { GITHUB_REPOSITORY: 'school/x' }, files: { [CLAUDE]: 0 } });
  assert.equal(h.terms.length, 0, 'off by default');
  assert.match(h.bar.text, /off/);
  const choose = h.commands['codespaceKeepalive.choose'];
  h.pick = 'AI agent'; h.confirm = undefined; await choose();
  assert.equal(h.messages.filter((m) => m[0] === 'confirm').length, 1);
  assert.equal(h.store.state, undefined, 'declined');
  await choose('auto'); assert.equal(h.store.state, undefined, 'argument still asks');
  h.confirm = 'Keep awake'; await choose();
  assert.equal(h.store.state.mode, 'auto');
  assert.equal(h.terms.length, 1);
  await choose('off'); assert.equal(h.messages.filter((m) => m[0] === 'confirm').length, 3, 'turning off never asks');
});

test('outside a codespace it does nothing', async (t) => {
  const h = await start(t, { env: { CODESPACES: '' }, files: { [CLAUDE]: 0 } });
  assert.equal(h.tick, undefined, 'no timer');
  assert.equal(h.terms.length, 0);
  await h.commands['codespaceKeepalive.choose']('auto');
  assert.equal(h.messages[0][0], 'info');
  assert.equal(h.store.state, undefined);
  assert.ok(h.commands['codespaceKeepalive.showStatus'], 'status still available');
});

test('a choice made during a scan is not lost', async (t) => {
  const h = await start(t);
  const slow = h.tick(); // scan in progress
  const chosen = h.commands['codespaceKeepalive.choose'](1);
  await Promise.all([slow, chosen]);
  assert.equal(h.terms.length, 1, 'beats without waiting for the next tick');
});

test('show status lists agents and state', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 3 } });
  await h.commands['codespaceKeepalive.showStatus']();
  const out = h.logLines.join('\n');
  assert.match(out, /Running in a codespace: yes/);
  assert.match(out, /Mode: auto, keeping awake: yes/);
  assert.match(out, /Claude Code: 3 min ago/);
  assert.match(out, /Gemini CLI: never/);
  assert.match(out, /Workspace activity \(watched\): never/);
});

test('the log records changes but not every check', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 } });
  await h.advance(4); await h.advance(4);
  const lines = h.logLines.filter((l) => /Mode auto/.test(l));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /awake for Claude Code/);
});

test('disposing stops the timer and closes the terminal', async (t) => {
  const h = await start(t, { files: { [CLAUDE]: 0 } });
  h.stop();
  assert.ok(h.cleared);
  assert.ok(h.terms[0].gone);
  assert.equal(h.store.state, undefined, 'shutting down is not the same as turning off');
  await h.tick(); assert.equal(h.terms.length, 1, 'no checks after disposal');
});

// ---- Keep-awake timer ----

const M = 60_000;
const leftText = (h) => h.bar.text.replace('$(coffee) ', '');

test('timer counts down in the status bar', async (t) => {
  const h = await start(t);
  await h.commands['codespaceKeepalive.choose'](1);
  assert.equal(leftText(h), '1h left');
  await h.advance(0.5); assert.equal(leftText(h), '1h left', 'rounds up');
  await h.advance(4.5); assert.equal(leftText(h), '55m left');
  await h.advance(54.5); assert.equal(leftText(h), '<1m left');
  assert.match(h.bar.tooltip, /normal Codespaces idle timeout/);
});

test('when the timer ends, the normal idle timeout takes over', async (t) => {
  const h = await start(t);
  await h.commands['codespaceKeepalive.choose'](1);
  await h.advance(61);
  assert.ok(h.terms[0].gone, 'heartbeats stop');
  assert.equal(h.store.state.mode, 'off');
  assert.equal(h.bar.text, '$(coffee) Caffeine off');
  assert.ok(h.messages.some((m) => m[0] === 'info' && /normal idle timeout/.test(m[1])), 'tells you');
  h.write('.claude/projects/p/s.jsonl', h.now); await h.advance(5);
  assert.equal(h.terms.length, 1, 'agents do not restart it: it stays off');
});

test('warns 5 minutes before the end, once, and can add an hour', async (t) => {
  const h = await start(t);
  await h.commands['codespaceKeepalive.choose'](1);
  const warns = () => h.messages.filter((m) => m[0] === 'warn');
  await h.advance(54); assert.equal(warns().length, 0);
  h.answer = 'Add 1 hour';
  await h.advance(1); assert.equal(warns().length, 1);
  assert.match(warns()[0][1], /Keep-awake ends at/);
  await null; await null; await null;
  assert.equal(leftText(h), '1h 05m left', 'extended by the button');
  await h.advance(0.5); assert.equal(warns().length, 1, 'no repeat');
  await h.advance(60); assert.equal(warns().length, 2, 'warns again for the new end time');
});

test('ignoring the warning lets it end', async (t) => {
  const h = await start(t);
  await h.commands['codespaceKeepalive.choose'](0.25); // 15 minutes
  h.answer = 'Let it sleep';
  await h.advance(10); await h.advance(6);
  assert.equal(h.store.state.mode, 'off');
});

test('menu offers presets and a custom time', async (t) => {
  const h = await start(t);
  const choose = h.commands['codespaceKeepalive.choose'];
  h.pick = 'NOTHING'; await choose();
  const labels = h.picks[0].items.map((i) => i.label).filter(Boolean);
  for (const want of ['30m', '1h', '2h', '4h', '8h', 'custom time', 'AI agent', 'Off']) {
    assert.ok(labels.some((l) => l.includes(want)), `menu has ${want}`);
  }
  h.pick = 'custom time'; h.input = '1h30';
  await choose();
  assert.equal(h.store.state.until, h.now + 90 * M);
  assert.equal(h.inputBox.validateInput('abc'), h.inputBox.validateInput('25h'), 'rejects bad input');
  assert.ok(h.inputBox.validateInput('abc'));
  assert.equal(h.inputBox.validateInput('45m'), undefined);
});

test('cancelling the custom time changes nothing', async (t) => {
  const h = await start(t);
  h.pick = 'custom time'; h.input = undefined;
  await h.commands['codespaceKeepalive.choose']();
  assert.equal(h.store.state, undefined);
});

test('while a timer runs, the menu offers add time and stop', async (t) => {
  const h = await start(t);
  const choose = h.commands['codespaceKeepalive.choose'];
  await choose(1);
  h.pick = 'Add 1 hour'; await choose();
  assert.match(h.picks.at(-1).o.placeHolder, /1h left/);
  assert.equal(leftText(h), '2h left');
  h.pick = 'Add 30 minutes'; await choose();
  assert.equal(leftText(h), '2h 30m left');
  h.pick = 'Stop the timer'; await choose();
  assert.equal(h.store.state.mode, 'off');
  assert.ok(h.terms[0].gone);
});

test('Keep Awake for… command is a one-step timer', async (t) => {
  const h = await start(t);
  h.pick = 'for 30m'; await h.commands['codespaceKeepalive.keepAwake']();
  assert.equal(leftText(h), '30m left');
  assert.equal(h.picks[0].items.length, 6, 'only timer choices');
  h.pick = 'Custom'; h.input = '3h'; await h.commands['codespaceKeepalive.keepAwake']();
  assert.equal(leftText(h), '3h left');
});

test('Add 1 Hour command starts or extends, capped at 24 hours', async (t) => {
  const h = await start(t);
  const add = h.commands['codespaceKeepalive.addTime'];
  await add(); assert.equal(leftText(h), '1h left', 'starts a timer');
  await add(); assert.equal(leftText(h), '2h left', 'extends it');
  await add(90); assert.equal(leftText(h), '3h 30m left', 'takes minutes');
  await add(10_000); assert.equal(leftText(h), '24h left', 'capped');
  await add(-5); assert.equal(leftText(h), '24h left', 'ignores nonsense');
});

test('timer limits on the command argument', async (t) => {
  const h = await start(t);
  await h.commands['codespaceKeepalive.choose'](25);
  assert.equal(h.messages.at(-1)[0], 'error');
  assert.equal(h.store.state, undefined);
});

test('on an organisation repo, adding time to a confirmed timer does not ask again', async (t) => {
  const h = await start(t, { env: { GITHUB_REPOSITORY: 'school/x' } });
  h.confirm = 'Keep awake';
  await h.commands['codespaceKeepalive.choose'](1);
  await h.commands['codespaceKeepalive.addTime']();
  assert.equal(h.messages.filter((m) => m[0] === 'confirm').length, 1);
  assert.equal(leftText(h), '2h left');
});

test('a timer survives a reload', async (t) => {
  const now = Date.now();
  const h = await start(t, { now, state: { mode: 'timed', until: now + 40 * M } });
  assert.equal(leftText(h), '40m left');
  assert.equal(h.terms.length, 1);
});
