# Security

## What the extension can access

- It reads only the **modification times** of files in the agent log folders listed in the README, plus any folders you add to `codespaceKeepalive.extraPaths`. It never opens or reads their contents.
- It listens for file changes and terminal commands in your workspace, and records only *when* they happened.
- The extension itself makes no network requests and sends no telemetry. It has no runtime dependencies.
- It starts one program: `/bin/sh` with a fixed command, for the Keep-Alive terminal.
- It writes only heartbeat lines to that terminal, whose shell discards the input (`cat >/dev/null`), status messages to its Output channel, and its current mode to VS Code's workspace storage.

CI checks the network, file access and program claims on every push. You can [verify them yourself](https://github.com/benpaddlejones/Codespaces-Caffeine/blob/main/docs/VERIFY.md), along with your installed copy.

## Reporting a vulnerability

Please report security problems privately through [GitHub's private vulnerability reporting](https://github.com/benpaddlejones/Codespaces-Caffeine/security/advisories/new) rather than in a public issue.
