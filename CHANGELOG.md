# Changelog

All notable changes to Codespace Caffeine are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.2] - 2026-12-29

The extension itself works exactly as in 1.0.0.

### Fixed

- `npm run verify` and the quick check in `docs/VERIFY.md` no longer fail just after an update, while VS Code still has the old version's folder.

## [1.0.1] - 2026-12-29

The extension itself works exactly as in 1.0.0. This release makes its security claims easy to check.

### Added

- `npm run verify` checks the security claims in one command, and that your installed copy or a downloaded VSIX matches the source. `docs/VERIFY.md` explains how it works and what it can't show.
- CI checks on every push that the extension makes no network requests, never opens files, starts only its heartbeat terminal and ships only the expected files.
- CI signs the VSIX with a GitHub attestation.

### Fixed

- SECURITY.md now lists everything the extension writes, including Output channel messages and the saved mode.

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

[Unreleased]: https://github.com/benpaddlejones/Codespaces-Caffeine/compare/v1.0.2...HEAD
[1.0.2]: https://github.com/benpaddlejones/Codespaces-Caffeine/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/benpaddlejones/Codespaces-Caffeine/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/benpaddlejones/Codespaces-Caffeine/compare/v0.9.0...v1.0.0
[0.9.0]: https://github.com/benpaddlejones/Codespaces-Caffeine/releases/tag/v0.9.0
