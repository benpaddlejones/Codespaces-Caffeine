# Codespace Caffeine

Keeps your GitHub Codespace awake while an AI coding agent is working, or for as long as you choose, then lets it sleep so you stop paying for it.

Codespaces stop after a period of inactivity (30 minutes by default). When an agent such as Claude Code, Copilot, Codex or Gemini works for a long time without you typing, the codespace can shut down mid-task. Codespace Caffeine sends a small heartbeat while work is happening and stops as soon as it isn't.

## Features

- **Follows your AI agents.** Stays awake while an agent is active and lets the codespace sleep 20 minutes after it goes quiet.
- **Keep-awake timer.** Choose 30 minutes to 8 hours, or a custom time up to 24 hours. A countdown in the status bar shows the time left (`☕ 1h 05m left`), and a reminder 5 minutes before the end lets you add an hour.
- **Hands back to Codespaces.** When the timer ends or agents go quiet, the normal Codespaces idle timeout takes over.
- **Careful with organisation repos.** On a repository you don't own, it stays off until you confirm.
- **Private, and you can check.** It only looks at *when* files changed, never what is in them, and makes no network requests. [Verify it yourself](#verify-it-yourself) with one command.

## Getting started

1. Install **Codespace Caffeine** from the Extensions view in your codespace.
2. Look for the coffee cup at the right of the status bar.
3. Click it to choose a mode.

The extension only runs inside a GitHub Codespace. Elsewhere it stays inactive.

## Modes

| Mode | What happens |
| --- | --- |
| **While an AI agent works** (default on your own repos) | Heartbeats run while any supported agent is active, and stop after 20 quiet minutes. |
| **Keep awake for a set time** | Stays awake regardless of agents until the timer ends. While it runs, the menu offers **Add 30 minutes**, **Add 1 hour** and **Stop the timer**. |
| **Off** | The normal Codespaces idle timeout applies. |

## Supported agents

| Agent | How it is detected |
| --- | --- |
| Claude Code | Session logs in `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR`) |
| OpenAI Codex CLI | Session logs in `~/.codex/sessions` (or `$CODEX_HOME`) |
| Gemini CLI | Chat logs in `~/.gemini/tmp` |
| GitHub Copilot CLI | Session logs in `~/.copilot/session-state` (or `$COPILOT_HOME`) |
| opencode | `~/.local/share/opencode/storage` |
| Continue | `~/.continue/sessions` |
| Copilot agent mode, Cline, Roo and other editor agents | File edits and terminal commands in the workspace |
| Anything else | Add its log folder to `codespaceKeepalive.extraPaths` |

## Commands

| Command | What it does |
| --- | --- |
| Codespace Caffeine: Keep Awake for… | Start a timer in one step |
| Codespace Caffeine: Add 1 Hour | Extend the timer, or start a 1-hour one |
| Codespace Caffeine: Choose Mode | The full menu (same as clicking the status bar) |
| Codespace Caffeine: Show Status | Lists each agent's last activity and the current state in the Output panel |

To bind a key, use `codespaceKeepalive.choose` with an argument of `"auto"`, `"off"` or a number of hours, or `codespaceKeepalive.addTime` with a number of minutes:

```json
{ "key": "ctrl+alt+k", "command": "codespaceKeepalive.addTime", "args": 60 }
```

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `codespaceKeepalive.heartbeatMinutes` | 4 | Minutes between heartbeats. Keep it below your idle timeout. |
| `codespaceKeepalive.quietMinutes` | 20 | Minutes without agent activity before it lets the codespace sleep. |
| `codespaceKeepalive.agents` | all | Which terminal agents' logs to watch. |
| `codespaceKeepalive.extraPaths` | none | Extra folders; any write under them counts as activity. `~` means your home folder. |
| `codespaceKeepalive.watchWorkspace` | on | Count workspace edits and terminal commands as activity. |

## How it works

While keeping the codespace awake, it sends a line to a small terminal named **Keep-Alive** every 4 minutes. GitHub counts terminal activity, which resets the idle timer. Closing that terminal turns keep-alive off.

## Limits

- Keep the codespace open in a browser tab or desktop VS Code, on a computer that stays awake. The extension stops when VS Code disconnects.
- It can't extend GitHub's maximum codespace lifetime or your usage quota. You are billed while the codespace runs.
- An agent waiting for your approval counts as quiet, so the codespace can sleep.
- A single command that runs silently for longer than `quietMinutes` can look quiet. Raise the setting if so.
- With `watchWorkspace` on, your own edits also count, and so does any process that keeps writing files in the workspace (such as a log file). Turn it off if the codespace never sleeps.

## Troubleshooting

Run **Codespace Caffeine: Show Status**. It lists each agent, the folder it watches and when it last saw activity. If an agent shows `never` while it is working, its logs are somewhere else: add that folder to `codespaceKeepalive.extraPaths`, and please [open an issue](https://github.com/benpaddlejones/Codespaces-Caffeine/issues) so it can be supported directly.

## Verify it yourself

Codespace Caffeine:

- makes no network requests and sends no telemetry
- never opens your files; it reads only their modification times
- has no runtime dependencies: just two readable source files, not minified
- starts one program, `/bin/sh`, for the heartbeat terminal

To check this, and that your installed copy matches the source:

```sh
git clone --branch v1.0.2 https://github.com/benpaddlejones/Codespaces-Caffeine
cd Codespaces-Caffeine
npm ci
npm run verify
```

See [how the checks work, what they can't show, and a quick check that needs no clone](https://github.com/benpaddlejones/Codespaces-Caffeine/blob/main/docs/VERIFY.md), or the [security policy](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and testing. Release notes are in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
