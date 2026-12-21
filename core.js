// Decision logic, kept free of the VS Code API so it can be tested directly.
const fs = require('fs');
const os = require('os');
const path = require('path');

const MINUTE = 60_000;
const MAX_MINUTES = 24 * 60; // longest keep-awake timer

/**
 * Gets the home directory.
 *
 * Args:
 *   env (NodeJS.ProcessEnv): Environment variables; HOME takes precedence.
 *
 * Returns:
 *   string: The home directory path.
 */
const home = (env) => env.HOME || os.homedir();

/**
 * Terminal AI agents and where they write their session logs. Each write to a matching
 * file counts as the agent working. Editor-based agents (Copilot agent mode, Cline, Roo…)
 * have no stable log path, so the extension also watches workspace edits and commands.
 */
const AGENTS = [
  {
    id: 'claude', name: 'Claude Code', ext: ['.jsonl'],
    dirs: (env) => [path.join(env.CLAUDE_CONFIG_DIR || path.join(home(env), '.claude'), 'projects')],
  },
  {
    id: 'codex', name: 'Codex CLI', ext: ['.jsonl'],
    dirs: (env) => [path.join(env.CODEX_HOME || path.join(home(env), '.codex'), 'sessions')],
  },
  {
    id: 'gemini', name: 'Gemini CLI', ext: ['.json', '.jsonl'],
    dirs: (env) => [path.join(home(env), '.gemini', 'tmp')],
  },
  {
    id: 'copilot', name: 'Copilot CLI', ext: ['.jsonl'],
    dirs: (env) => [path.join(env.COPILOT_HOME || path.join(home(env), '.copilot'), 'session-state')],
  },
  {
    id: 'opencode', name: 'opencode', ext: ['.json'],
    dirs: (env) => [path.join(env.XDG_DATA_HOME || path.join(home(env), '.local', 'share'), 'opencode', 'storage')],
  },
  {
    id: 'continue', name: 'Continue', ext: ['.json'],
    dirs: (env) => [path.join(home(env), '.continue', 'sessions')],
  },
];

/**
 * Expands a leading `~` to the home directory.
 *
 * Args:
 *   p (string): A path, possibly starting with `~` or `~/`.
 *   env (NodeJS.ProcessEnv): Environment variables used to find the home directory.
 *
 * Returns:
 *   string: The path with the home directory substituted, or `p` unchanged.
 */
function expandHome(p, env = process.env) {
  return p === '~' || p.startsWith('~/') ? path.join(home(env), p.slice(1)) : p;
}

/**
 * Finds the newest modification time of a matching file under a directory, recursively.
 *
 * Args:
 *   dir (string): Directory to scan. A missing or unreadable directory counts as empty.
 *   ext (string[] | undefined): File name suffixes to match. Any file matches when omitted.
 *
 * Returns:
 *   Promise<number>: Newest modification time in milliseconds, or 0 if none found.
 */
async function newestWrite(dir, ext) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let newest = 0;
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      newest = Math.max(newest, await newestWrite(full, ext));
    } else if (!ext || ext.some((e) => entry.name.endsWith(e))) {
      try {
        newest = Math.max(newest, (await fs.promises.stat(full)).mtimeMs);
      } catch { /* deleted while scanning */ }
    }
  }
  return newest;
}

/**
 * @typedef {{ enabled?: string[], extraPaths?: string[], env?: NodeJS.ProcessEnv }} AgentOptions
 * @typedef {{ id: string, name: string, dirs: string[], ext?: string[] }} Source
 */

/**
 * Reports the last write time of each enabled agent and extra path.
 *
 * Args:
 *   options (AgentOptions): Which agents are enabled (all when omitted), extra
 *     folders to watch, and the environment to resolve paths against.
 *
 * Returns:
 *   Promise<{id: string, name: string, dirs: string[], time: number}[]>: One entry per
 *     source, with `time` 0 when nothing was found.
 */
async function agentReport(/** @type {AgentOptions} */ { enabled, extraPaths = [], env = process.env } = {}) {
  /** @type {Source[]} */
  const sources = [
    ...AGENTS.filter((a) => !enabled || enabled.includes(a.id))
      .map((a) => ({ id: a.id, name: a.name, dirs: a.dirs(env), ext: a.ext })),
    ...extraPaths.filter(Boolean).map((p) => ({ id: 'extra', name: 'AI agent', dirs: [expandHome(p, env)] })),
  ];
  return Promise.all(sources.map(async ({ id, name, dirs, ext }) => {
    const times = await Promise.all(dirs.map((d) => newestWrite(d, ext)));
    return { id, name, dirs, time: Math.max(0, ...times) };
  }));
}

/**
 * Finds the most recent activity across the enabled agents and extra paths.
 *
 * Args:
 *   options (AgentOptions): Same options as `agentReport`.
 *
 * Returns:
 *   Promise<{time: number, name: string}>: Time of the latest write and the agent that
 *     made it; `{ time: 0, name: '' }` when there is none.
 */
async function lastAgentActivity(options) {
  let best = { time: 0, name: '' };
  for (const r of await agentReport(options)) if (r.time > best.time) best = { time: r.time, name: r.name };
  return best;
}

/**
 * Parses a duration typed by a person, such as '45', '45m', '2h', '1h30m', '1h30',
 * '1.5h' or '90 min'. A plain number means minutes.
 *
 * Args:
 *   text (string): The text to parse.
 *
 * Returns:
 *   number: Whole minutes, or NaN if unrecognised or outside 1 minute to 24 hours.
 */
function parseDuration(text) {
  const t = String(text).trim().toLowerCase().replace(/\s+/g, '');
  const m = /^(?:(\d+(?:\.\d+)?)h(?:ours?|rs?)?)?(?:(\d+(?:\.\d+)?)m(?:in(?:ute)?s?)?)?$/.exec(t);
  const hm = /^(\d+)h(\d+)$/.exec(t); // 1h30
  let minutes;
  if (/^\d+(\.\d+)?$/.test(t)) minutes = Number(t);
  else if (hm) minutes = Number(hm[1]) * 60 + Number(hm[2]);
  else if (m && (m[1] || m[2])) minutes = Number(m[1] || 0) * 60 + Number(m[2] || 0);
  else return NaN;
  minutes = Math.round(minutes);
  return minutes >= 1 && minutes <= MAX_MINUTES ? minutes : NaN;
}

/**
 * Formats time left for the status bar, such as '1h 05m', '45m' or '<1m'.
 * Rounds up so it never shows 0m early.
 *
 * Args:
 *   ms (number): Time left in milliseconds.
 *
 * Returns:
 *   string: The formatted time.
 */
function formatLeft(ms) {
  if (ms < MINUTE) return '<1m';
  const total = Math.ceil(ms / MINUTE);
  const h = Math.floor(total / 60), m = total % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h`;
}

/**
 * Decides whether heartbeats should be sent now.
 *
 * Args:
 *   state (object): The inputs.
 *   state.mode (string): 'off', 'auto' or 'timed'.
 *   state.until (number): End of the timer in ms; used in 'timed' mode.
 *   state.lastActivity (number): Time of the last agent or workspace activity in ms.
 *   state.quietMinutes (number): Minutes of silence after which 'auto' mode stops.
 *   state.now (number): The current time in ms.
 *
 * Returns:
 *   boolean: True if the codespace should be kept awake.
 */
function shouldBeat({ mode, until = 0, lastActivity = 0, quietMinutes, now }) {
  if (mode === 'timed') return now < until;
  if (mode === 'auto') return lastActivity > 0 && now - lastActivity < quietMinutes * MINUTE;
  return false;
}

/**
 * Checks whether the repo belongs to the person using the codespace, not an
 * organisation or someone else.
 *
 * Args:
 *   env (NodeJS.ProcessEnv): Environment holding GITHUB_REPOSITORY and GITHUB_USER.
 *
 * Returns:
 *   boolean: True if the repository owner matches the user (case-insensitive).
 */
function ownsRepo(env = process.env) {
  const owner = (env.GITHUB_REPOSITORY || '').split('/')[0].toLowerCase();
  return owner !== '' && owner === (env.GITHUB_USER || '').toLowerCase();
}

module.exports = {
  MINUTE, MAX_MINUTES, parseDuration, formatLeft, AGENTS, newestWrite, agentReport, lastAgentActivity, shouldBeat, ownsRepo, expandHome,
};
