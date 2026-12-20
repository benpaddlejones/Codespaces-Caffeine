# Contributing

## Set up

Open the repository in a GitHub Codespace. The dev container installs dependencies. Elsewhere, use Node 22 and run `npm install`.

| File | Purpose |
| --- | --- |
| `core.js` | Decisions with no VS Code dependency: agent log locations, timing, duration parsing |
| `extension.js` | VS Code wiring: status bar, commands, watchers, heartbeat terminal |
| `test/` | Unit tests (`node --test`) against a fake VS Code in `test/harness.js` |
| `test-integration/` | Tests that run inside a real VS Code |
| `scripts/preflight.js` | Every pre-publish check in one command |
| `images/icon.svg` | Icon source. `images/icon.png` is generated from it. |

## Try your changes

- `npm run install-local` packages the extension and installs it into this codespace. Reload the window afterwards.
- **Run Extension** (F5) opens an Extension Development Host. This needs desktop VS Code; in the browser, use `install-local`.
- **Show Status** and the Codespace Caffeine Output channel show what the extension sees.

## Tests

| Command | What it checks |
| --- | --- |
| `npm test` | Unit tests: every agent's log location, modes, timer, countdown, settings, organisation-repo confirmation, and that `package.json`, the README and the CHANGELOG match the code. |
| `npm run check` | Type checks against the VS Code API. |
| `xvfb-run -a npm run test:integration` | Runs the extension in a real VS Code under a fake codespace: activation, commands, settings, the real file watcher and a real heartbeat terminal. Needs `xvfb` on Linux (`sudo apt-get install xvfb`). |
| `npm run test:all` | All of the above (run it under `xvfb-run -a`). |
| `xvfb-run -a npm run preflight` | Everything to check before publishing: the above, plus `vsce ls`, `vsce package` (the Marketplace's own manifest checks and a secret scan) and the real VS Code tests on the oldest version `engines` claims. Fails while the publisher is the placeholder `local`. |

CI runs the tests on every push against the latest VS Code and the oldest supported one, and uploads the VSIX.

### Check against GitHub's real idle timer

Automated tests can't see GitHub's idle timer, so before a release check it by hand:

1. Set your idle timeout low at github.com/settings/codespaces (for example 5 minutes).
2. Run **Keep Awake for…**, choose a custom time of `15m`, and leave the tab alone. The codespace should still be running after 10 minutes, and stop about 5 minutes after the timer ends.
3. Start an agent, run **Show Status**, and check that its line updates.

## Adding an agent

1. Add an entry to `AGENTS` in `core.js` with its log folder and file extensions.
2. Add it to the `codespaceKeepalive.agents` enum in `package.json`.
3. Add a case to the "every agent is found" test in `test/core.test.js`.
4. Add a row to the README's agent table and a line to the CHANGELOG.

The manifest tests fail until steps 2 to 4 match step 1.

## Icon

After editing `images/icon.svg`, regenerate the PNG (the Marketplace does not accept SVG icons):

```sh
rsvg-convert -w 256 -h 256 images/icon.svg -o images/icon.png
```

## Release

1. Move the `Unreleased` notes in `CHANGELOG.md` under a new version heading, and add its link at the bottom.
2. Bump the version: `npm version patch` (or `minor`/`major`). This commits and tags.
3. Run `xvfb-run -a npm run preflight`, and the manual idle-timer check above.
4. Publish: `npx vsce publish` (needs a Marketplace publisher and a personal access token; see [Publishing Extensions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)).
5. Push the commit and tag, and create a GitHub release with the VSIX attached.
