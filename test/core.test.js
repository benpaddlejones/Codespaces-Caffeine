const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const core = require('../core');
const { makeHome, MINUTE: M } = require('./harness');

test('shouldBeat', async (t) => {
  const now = 1e12, q = { quietMinutes: 20, now };
  await t.test('off never beats', () => assert.equal(core.shouldBeat({ mode: 'off', lastActivity: now, ...q }), false));
  await t.test('auto beats inside the quiet window', () => assert.equal(core.shouldBeat({ mode: 'auto', lastActivity: now - 19 * M, ...q }), true));
  await t.test('auto stops exactly at the quiet limit', () => assert.equal(core.shouldBeat({ mode: 'auto', lastActivity: now - 20 * M, ...q }), false));
  await t.test('auto with no activity ever', () => assert.equal(core.shouldBeat({ mode: 'auto', lastActivity: 0, ...q }), false));
  await t.test('timed until the end time', () => {
    assert.equal(core.shouldBeat({ mode: 'timed', until: now + 1, ...q }), true);
    assert.equal(core.shouldBeat({ mode: 'timed', until: now, ...q }), false);
  });
  await t.test('unknown mode is off', () => assert.equal(core.shouldBeat({ mode: 'bogus', lastActivity: now, ...q }), false));
});

test('ownsRepo', () => {
  assert.equal(core.ownsRepo({ GITHUB_REPOSITORY: 'Me/x', GITHUB_USER: 'me' }), true, 'case-insensitive');
  assert.equal(core.ownsRepo({ GITHUB_REPOSITORY: 'school/x', GITHUB_USER: 'me' }), false);
  assert.equal(core.ownsRepo({ GITHUB_REPOSITORY: 'me/x' }), false, 'no user');
  assert.equal(core.ownsRepo({}), false);
});

test('expandHome', () => {
  const env = { HOME: '/h' };
  assert.equal(core.expandHome('~', env), '/h');
  assert.equal(core.expandHome('~/logs', env), path.join('/h', 'logs'));
  assert.equal(core.expandHome('/abs/~x', env), '/abs/~x');
  assert.equal(core.expandHome('~other/x', env), '~other/x');
});

test('newestWrite', async () => {
  const { home, write } = makeHome();
  assert.equal(await core.newestWrite(path.join(home, 'missing'), ['.jsonl']), 0, 'missing folder');
  write('a/b/c/deep.jsonl', 5000e3);
  write('a/new.txt', 9000e3);
  assert.equal(await core.newestWrite(home, ['.jsonl']), 5000e3, 'finds nested, filters by extension');
  assert.equal(await core.newestWrite(home), 9000e3, 'no extension list matches every file');
});

test('every agent is found at its default and overridden location', async (t) => {
  const cases = [
    ['claude', 'Claude Code', '.claude/projects/-w-x/s.jsonl', 'CLAUDE_CONFIG_DIR', 'cfg', 'cfg/projects/p/s.jsonl'],
    ['codex', 'Codex CLI', '.codex/sessions/2026/12/20/rollout.jsonl', 'CODEX_HOME', 'cx', 'cx/sessions/r.jsonl'],
    ['gemini', 'Gemini CLI', '.gemini/tmp/abc123/chats/session.json', null],
    ['copilot', 'Copilot CLI', '.copilot/session-state/id/events.jsonl', 'COPILOT_HOME', 'cp', 'cp/session-state/e.jsonl'],
    ['opencode', 'opencode', '.local/share/opencode/storage/session/x.json', 'XDG_DATA_HOME', 'xdg', 'xdg/opencode/storage/m.json'],
    ['continue', 'Continue', '.continue/sessions/s.json', null],
  ];
  assert.deepEqual(cases.map((c) => c[0]), core.AGENTS.map((a) => a.id), 'every agent has a case here');
  for (const [id, name, rel, envVar, dir, overRel] of cases) {
    await t.test(id, async () => {
      const { home, write } = makeHome();
      write(rel, 7000e3);
      assert.deepEqual(await core.lastAgentActivity({ env: { HOME: home } }), { time: 7000e3, name });
      if (envVar) {
        write(overRel, 8000e3);
        const env = { HOME: home, [envVar]: path.join(home, dir) };
        assert.deepEqual(await core.lastAgentActivity({ env }), { time: 8000e3, name }, `${envVar} is honoured`);
      }
    });
  }
});

test('lastAgentActivity picks the newest and honours settings', async () => {
  const { home, write } = makeHome();
  write('.claude/projects/p/a.jsonl', 1000e3);
  write('.codex/sessions/r.jsonl', 3000e3);
  write('.gemini/tmp/x/chats/c.json', 2000e3);
  write('.codex/sessions/notes.txt', 9000e3); // wrong extension
  write('.copilot/logs/process.log', 9000e3); // Copilot's general log, not a session
  write('mytool/log.txt', 4000e3);
  const env = { HOME: home };
  assert.deepEqual(await core.lastAgentActivity({ env }), { time: 3000e3, name: 'Codex CLI' });
  assert.deepEqual(await core.lastAgentActivity({ env, enabled: ['claude', 'gemini'] }), { time: 2000e3, name: 'Gemini CLI' });
  assert.deepEqual(await core.lastAgentActivity({ env, enabled: [] }), { time: 0, name: '' }, 'all agents disabled');
  assert.deepEqual(await core.lastAgentActivity({ env, extraPaths: ['~/mytool', ''] }), { time: 4000e3, name: 'AI agent' });
  assert.deepEqual(await core.lastAgentActivity({ env: { HOME: path.join(home, 'none') } }), { time: 0, name: '' });
});

test('agentReport lists every source with its folders', async () => {
  const { home, write } = makeHome();
  write('.claude/projects/p/a.jsonl', 1000e3);
  const report = await core.agentReport({ env: { HOME: home }, extraPaths: ['/nowhere'] });
  assert.equal(report.length, core.AGENTS.length + 1);
  assert.deepEqual(report[0], { id: 'claude', name: 'Claude Code', dirs: [path.join(home, '.claude', 'projects')], time: 1000e3 });
  assert.deepEqual(report.at(-1), { id: 'extra', name: 'AI agent', dirs: ['/nowhere'], time: 0 });
});

test('parseDuration', () => {
  const ok = { '45': 45, '45m': 45, '45 min': 45, '2h': 120, '2 hours': 120, '1h30m': 90, '1h30': 90, '1.5h': 90, ' 1 h 30 m ': 90, '24h': 1440, '1': 1 };
  for (const [text, minutes] of Object.entries(ok)) assert.equal(core.parseDuration(text), minutes, text);
  for (const bad of ['', '0', '0m', '25h', '1441', 'abc', 'h', 'm', '-5', '1d', '1h-30m']) {
    assert.ok(Number.isNaN(core.parseDuration(bad)), `rejects ${JSON.stringify(bad)}`);
  }
});

test('formatLeft', () => {
  const cases = [[0, '<1m'], [30e3, '<1m'], [60e3, '1m'], [61e3, '2m'], [45 * M, '45m'], [60 * M, '1h'], [65 * M, '1h 05m'], [150 * M, '2h 30m'], [24 * 60 * M, '24h']];
  for (const [ms, text] of cases) assert.equal(core.formatLeft(ms), text, String(ms));
});
