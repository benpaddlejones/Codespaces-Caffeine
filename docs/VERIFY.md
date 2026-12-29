# Verify what the extension does

Codespace Caffeine makes specific claims about what it does and doesn't do. This page shows how to check them yourself.

## Quick check: is my installed copy the code on GitHub?

Run this in a terminal in your codespace. You don't need to clone anything.

```sh
cd "$(ls -d ~/.vscode-remote/extensions/benpaddlejones.codespace-caffeine-* | sort -V | tail -1)" &&
for f in core.js extension.js; do
  curl -fsSL "https://raw.githubusercontent.com/benpaddlejones/Codespaces-Caffeine/v${PWD##*-}/$f" | cmp - "$f" && echo "$f matches GitHub"
done
```

You should see `matches GitHub` for both files. They are the only code in the extension. They are not minified or bundled, so you can read exactly what runs: [`core.js`](../core.js) and [`extension.js`](../extension.js).

## Full check: `npm run verify`

You need Node 22. Clone the version you have installed (1.0.1 or later), then run:

```sh
git clone --branch v1.0.2 https://github.com/benpaddlejones/Codespaces-Caffeine
cd Codespaces-Caffeine
npm ci
npm run verify
```

| Line | What it means |
| --- | --- |
| **Source** | The two source files use only approved modules, file calls and VS Code APIs. |
| **Runtime trace** | The unit tests ran under `strace`, which records the system calls a program makes, and no internet socket was opened. Needs Linux and `strace` (`sudo apt-get update && sudo apt-get install -y strace`). |
| **Installed copy** | The extension installed on this machine has the same code as this source, and no extra code files. |

`✔` means the check passed and `✖` means it failed. `–` means it could not run, and the line says why.

After an update, VS Code can keep the old version's folder for a while, even after you reload the window. The `verify` script in 1.0.1 checks that folder too, so you may see `✖` for the older version next to `✔` for the one you are using. The old copy is no longer in use if it is listed in `~/.vscode-remote/extensions/.obsolete`. Restarting the codespace should remove it.

To check a downloaded package instead of the installed copy:

```sh
npm run verify -- path/to/file.vsix
```

## Who built it

CI signs each VSIX it builds on a push with a GitHub attestation, which ties the file to the commit and workflow that built it. With the [GitHub CLI](https://cli.github.com), signed in (`gh auth login`):

```sh
gh attestation verify path/to/file.vsix -R benpaddlejones/Codespaces-Caffeine
```

This works only for the exact file CI built, from version 1.0.1 on. A copy packaged on someone's own computer will not verify; use `npm run verify -- path/to/file.vsix` for that.

## Which check backs which claim

| Claim | Checked by |
| --- | --- |
| Makes no network requests | Source check and runtime trace |
| Never opens or reads file contents | Source check: the only file calls allowed are `readdir` (list a folder) and `stat` (read a file's details, such as its modification time) |
| Starts one program, `/bin/sh`, with a fixed command | Source check |
| Contains only the expected files, with no runtime dependencies | Source check, against an exact list |
| Your copy is the published source | Quick check or `npm run verify` |
| Records only *when* edits and commands happen | Reading the code: see `onFile` and `noteWorkspaceActivity` in [`extension.js`](../extension.js) |

CI runs the source check and the runtime trace on every push and pull request, and compares the package it builds with the source.

## How the checks work

**Source check** ([`test/no-network.test.js`](../test/no-network.test.js), also part of `npm test`). It parses the two files and compares what they use against allowlists. It fails if:

- a module other than `vscode`, `fs`, `os`, `path` or `./core` is loaded, a module is given a different name, or a module name is built at run time
- a file is opened, read or written
- a global that is not listed is used, such as `fetch`, `WebSocket`, `eval` or `globalThis`
- a VS Code API that is not listed is used, such as `env.openExternal` or `window.createWebviewPanel`
- the package would contain any file that is not on the list, or a runtime dependency is added
- the heartbeat terminal's fixed command, or the line sent to it, changes

One test feeds the checker examples of code that breaks these rules and confirms that it rejects each one.

**Runtime trace** ([`scripts/trace-network.sh`](../scripts/trace-network.sh)). It first makes a deliberate request to this machine, to prove that the trace would notice one. Then it runs the unit tests and fails if any internet socket (`AF_INET` or `AF_INET6`) is opened.

## What these checks do not show

- **VS Code itself uses the network.** It sends terminal output, including heartbeats, between the codespace and your browser or desktop. The claims are about this extension's own code.
- **VS Code's edit events include the changed text.** The extension uses only the file's path and whether anything changed. No automatic check covers this, so read `onFile` and the code that calls it.
- **The trace uses a fake VS Code** (`test/harness.js`). Real VS Code makes its own requests, and extensions share a process, so its traffic can't be cleanly attributed to one extension. The heartbeat terminal is not started in the trace; its fixed command is covered by the source check.
- **The source check is not a sandbox.** It catches accidental or visible changes. Deliberately disguised code could get past it, so review of changes still matters.
- **`npm audit` may list problems in development tools.** None of them ship with the extension. `npm audit --omit=dev` covers what does.

## Changing an allowlist

If the source check fails after a change, first ask whether the new module, global or API can reach the network, open files or run other code. If it can't, add it to the matching list in `test/no-network.test.js` and explain why in the pull request. If it can, the README and SECURITY.md would no longer be true, so discuss it in an issue first.
