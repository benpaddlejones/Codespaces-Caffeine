# Security

## What the extension can access

- It reads only the **modification times** of files in the agent log folders listed in the README, plus any folders you add to `codespaceKeepalive.extraPaths`. It never opens or reads their contents.
- It listens for file changes and terminal commands in your workspace, and records only *when* they happened.
- It makes no network requests and sends no telemetry.
- The only thing it writes is a heartbeat line to its own Keep-Alive terminal, whose shell discards the input (`cat >/dev/null`).

## Reporting a vulnerability

Please report security problems privately through [GitHub's private vulnerability reporting](https://github.com/benpaddlejones/Codespaces-Caffeine/security/advisories/new) rather than in a public issue.
