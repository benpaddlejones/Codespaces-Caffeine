# Changelog

All notable changes to Codespace Caffeine are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2026-12-21

### Changed

- First stable release.
- Added Google-style docstrings to all functions.

## [0.9.0] - 2026-12-20

First public version, close to 1.0.

### Added

- Keeps a GitHub Codespace awake by sending a heartbeat to a small Keep-Alive terminal every 4 minutes.
- **While an AI agent works** mode: stays awake while an agent is active and lets the codespace sleep 20 minutes after it goes quiet.
- Detects Claude Code, OpenAI Codex CLI, Gemini CLI, GitHub Copilot CLI, opencode and Continue from their session logs.
- Detects editor-based agents (such as Copilot agent mode, Cline and Roo) from file edits and terminal commands in the workspace.
- **Keep awake for a set time** mode with presets (30 minutes to 8 hours) or a custom time up to 24 hours, a countdown in the status bar, a reminder 5 minutes before the end, and Add 30 minutes / Add 1 hour.
- Commands: Keep Awake for…, Add 1 Hour, Choose Mode, Show Status.
- Settings: `heartbeatMinutes`, `quietMinutes`, `agents`, `extraPaths`, `watchWorkspace`.
- On repositories you don't own, stays off until you confirm, because an organisation may limit idle time.
- A Codespace Caffeine channel in the Output panel that logs each change of state.

[Unreleased]: https://github.com/benpaddlejones/Codespaces-Caffeine/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/benpaddlejones/Codespaces-Caffeine/compare/v0.9.0...v1.0.0
[0.9.0]: https://github.com/benpaddlejones/Codespaces-Caffeine/releases/tag/v0.9.0
