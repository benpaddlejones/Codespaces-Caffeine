# Plan: make the security claims easy to check

> **Status:** steps 1 to 5 are done and are in version 1.0.1. This is kept as a record; [VERIFY.md](VERIFY.md) is the current guide.

**Goal:** a developer who has never met you can confirm what Codespace Caffeine does and doesn't do, with one command, in a couple of minutes.

**Starting point:** `caffeine-no-network.zip`, applied to `main` at `873b8ab`. The extension's own code (`core.js`, `extension.js`) does not change anywhere in this plan.

## What developers will get

| They want to | They run | Needs |
| --- | --- | --- |
| Check that the installed copy is the code on GitHub | A short paste-in command (step 5) | A codespace. No clone. |
| Check everything | `npm run verify` | A clone and `npm ci` |
| Check a downloaded package | `npm run verify -- file.vsix` | A clone and `npm ci` |
| Check who built a release | `gh attestation verify file.vsix -R benpaddlejones/Codespaces-Caffeine` | The GitHub CLI |

`npm run verify` prints this:

```text
Codespace Caffeine 1.0.1
  ✔ Source: only approved modules, file calls and VS Code APIs
  ✔ Runtime trace: no internet sockets opened
  ✔ Installed copy ~/.vscode-remote/extensions/benpaddlejones.codespace-caffeine-1.0.1 matches this source
```

A check that can't run says `NOT RUN` or `NOT CHECKED`. It never shows as a pass.

## Which check backs which claim

| Claim | Backed by | After this plan |
| --- | --- | --- |
| Makes no network requests | Source check and runtime trace | Checked on every push |
| Never opens or reads file contents | Source check: only `readdir` and `stat` are allowed | Checked on every push (**the zip does not check this**) |
| Starts one program, `/bin/sh`, with a fixed command | Source check | Checked on every push |
| Ships only the listed files, with no runtime dependencies | Exact package file list | Checked on every push |
| The installed copy is the published source | `npm run verify` | Anyone can check |
| Records only *when* edits and commands happen | Reading `onFile` and `noteWorkspaceActivity` in `extension.js` | By reading only. Say so in the guide. |

## What testing the zip showed

I applied the zip to a scratch copy. All 74 tests, the type check and the trace pass. These problems need fixing first:

1. **The source check is easy to get past.** It recognises VS Code calls only when the variable is named `vscode`. `const { env } = require('vscode'); env.openExternal(url)` passes, and so does `['constructor']`, which can run code from a string.
2. **File reading is not checked.** `fs.readFileSync('/etc/passwd')` passes, although SECURITY.md promises that contents are never read.
3. **The guide breaks its own test.** It says to unzip the package into `vsix/`. After that, `npm test` fails.
4. **Stray files would be published.** `caffeine-no-network.zip` is in the repo root, and `vsce` would include it in the package. No test notices.
5. **There is no `v1.0.0` tag on GitHub**, only `v0.9.0`. The guide says to check out the matching tag, and the CHANGELOG links to it.

Steps 2 and 3 were built and tested in that scratch copy. Steps 4 to 6 have not been run, except where noted.

---

## Step 1: Prepare and apply the zip

```sh
git switch -c verify-claims
mv caffeine-no-network.zip ..
unzip -o ../caffeine-no-network.zip
npm ci && npm test && npm run check
```

`unzip -o` overwrites seven tracked files. They matched `main` apart from the intended edits when this was written, so check `git diff` if `main` has moved.

**Done when:** all 74 tests pass, and `git diff --stat` shows no change to `core.js` or `extension.js`.

## Step 2: Close the gaps in the source check

This fixes problems 1, 2 and 4. It:

- requires modules to keep their own name (`const fs = require('fs')`)
- allows only `fs.promises.readdir` and `fs.promises.stat`
- rejects `constructor` in any form, and `obj[name]` lookups that could hide a name
- replaces the "nothing else ships" test with the exact list of packaged files
- adds 11 new examples that the checker must reject

Save this as `checker.patch`, run `git apply checker.patch`, then delete it:

```diff
--- a/test/no-network.test.js
+++ b/test/no-network.test.js
@@ -25,6 +25,10 @@
   'workspace.onDidChangeConfiguration', 'workspace.onDidChangeTextDocument',
 ];
 
+// The only file system calls: list a folder, and read a file's details (its modification time).
+// readFile, open and every write call are absent, which backs "never opens or reads their contents".
+const FS = ['promises.readdir', 'promises.stat'];
+
 /**
  * Lists everything in a source file that is not on the allowlists above.
  *
@@ -61,6 +65,9 @@
           const arg = ts.isCallExpression(p) && p.expression === node && p.arguments[0];
           if (!arg || !ts.isStringLiteral(arg)) found.push('require that is not a plain string');
           else if (!MODULES.includes(arg.text)) found.push(`module ${arg.text}`);
+          // The checks below go by name, so a module must keep its own: const fs = require('fs').
+          else if (arg.text !== './core' && !(ts.isVariableDeclaration(p.parent)
+            && ts.isIdentifier(p.parent.name) && p.parent.name.text === arg.text)) found.push(`renamed module ${arg.text}`);
         }
         if (node.text === 'process' && !local
           && !(ts.isPropertyAccessExpression(p) && p.name.text === 'env')) found.push('process other than process.env');
@@ -77,6 +84,11 @@
             && ts.isVariableDeclaration(at.parent.parent) && at.parent.parent.name.getText() === 'win';
           if (!alias && !VSCODE.includes(api)) found.push(`vscode.${api}`);
         }
+        if (node.text === 'fs' && !(ts.isVariableDeclaration(p) && p.name === node)) {
+          const api = ts.isPropertyAccessExpression(p) && ts.isPropertyAccessExpression(p.parent)
+            ? `${p.name.text}.${p.parent.name.text}` : '(other use)';
+          if (!FS.includes(api)) found.push(`fs.${api}`);
+        }
         if (node.text === 'win' && !(ts.isVariableDeclaration(p) && p.name === node)
           && !(ts.isPropertyAccessExpression(p) && p.name.text === 'onDidStartTerminalShellExecution')) {
           found.push('unexpected use of the win alias');
@@ -84,7 +96,10 @@
       }
     }
     // Reaching Function through .constructor would allow running code from a string.
-    if (ts.isPropertyAccessExpression(node) && node.name.text === 'constructor') found.push('.constructor');
+    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === 'constructor') found.push('constructor');
+    // obj[name] can hide any of the names above, so only fixed numbers are allowed, as in list[0].
+    if (ts.isElementAccessExpression(node) && !ts.isNumericLiteral(node.argumentExpression)) found.push('obj[name]');
+    if (ts.isComputedPropertyName(node)) found.push('computed property name');
     ts.forEachChild(node, visit);
   };
   visit(file);
@@ -97,11 +112,11 @@
   });
 }
 
-test('nothing else ships: no other source files and no runtime dependencies', () => {
-  const dev = ['test', 'test-integration', 'scripts', 'node_modules'];
-  const code = fs.readdirSync(root, { recursive: true }).map(String)
-    .filter((f) => /\.(c|m)?[jt]sx?$|\.(node|wasm|sh)$/.test(f) && !dev.includes(f.split(path.sep)[0]) && !f.startsWith('.'));
-  assert.deepEqual(code.sort(), SHIPPED);
+test('the package holds exactly these files, and no runtime dependencies', async () => {
+  const { listFiles } = require('@vscode/vsce');
+  assert.deepEqual((await listFiles({ cwd: root })).sort(), [
+    'CHANGELOG.md', 'LICENSE', 'README.md', 'SECURITY.md', 'core.js', 'extension.js', 'images/icon.png', 'package.json',
+  ]);
   for (const k of ['dependencies', 'optionalDependencies', 'bundledDependencies', 'extensionDependencies', 'extensionPack']) {
     assert.equal(Object.keys(pkg[k] || {}).length, 0, `package.json has no ${k}`);
   }
@@ -127,5 +142,11 @@
     "const vscode = require('vscode'); const { env } = vscode;",
     "const vscode = require('vscode'); vscode.window['createWebviewPanel']()",
     "const vscode = require('vscode'); const win = (vscode.window); win.createWebviewPanel()",
+    "const vs = require('vscode'); vs.env.openExternal(1)", "const { env } = require('vscode'); env.openExternal(1)",
+    "require('vscode').env.openExternal(1)", "const { promises } = require('fs'); promises.readFile('/x')",
+    "const fs = require('fs'); fs.readFileSync('/x')", "const fs = require('fs'); fs.promises.writeFile('/x', 'y')",
+    "const fs = require('fs'); const { readFile } = fs.promises;",
+    "(() => {})['constructor']('return fetch')()", "const { constructor: F } = () => {}; F('return fetch')()",
+    "const k = 'constr' + 'uctor'; (() => {})[k]('return fetch')()", "const { ['constr' + 'uctor']: F } = () => {};",
   ]) assert.notDeepEqual(problems(bad), [], bad);
 });
```

**Done when:** `npm test` passes, and creating an empty `stray.zip` in the repo root makes it fail. Remove `stray.zip` afterwards.

## Step 3: Add `npm run verify`

Add to `scripts` in `package.json`, after `trace:network`:

```json
"verify": "node scripts/verify.js",
```

Create `scripts/verify.js`:

```js
// Checks the security claims in SECURITY.md, in one command: `npm run verify`.
// To check a downloaded package instead of the installed copy: `npm run verify -- path/to/file.vsix`.
const { spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const pkg = require('../package.json');

const root = path.join(__dirname, '..');
const CODE = /\.([cm]?[jt]sx?|node|wasm|sh)$/;
const results = [];
const run = (cmd, args) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 1e8 });
const report = (mark, name, detail = '') => results.push(`  ${mark} ${name}${detail && `\n      ${detail.trim().replace(/\n/g, '\n      ')}`}`);

/**
 * Compares a packaged copy of the extension with the source in this checkout.
 *
 * Args:
 *   label (string): What is being compared, shown in the report.
 *   files (string[]): Every file in the copy.
 *   read (Function): Returns the contents of one of those files as a string.
 */
function compare(label, files, read) {
  const version = JSON.parse(read('package.json')).version;
  if (version !== pkg.version) {
    report('✖', label, `It is version ${version}, but this checkout is ${pkg.version}. Run: git checkout v${version}`);
    return;
  }
  const wrong = ['core.js', 'extension.js'].filter((f) => !files.includes(f) || read(f) !== fs.readFileSync(path.join(root, f), 'utf8'));
  const extra = files.filter((f) => CODE.test(f) && f !== 'core.js' && f !== 'extension.js');
  const bad = [...wrong.map((f) => `${f} differs from this source`), ...extra.map((f) => `${f} is not in this source`)];
  report(bad.length ? '✖' : '✔', label, bad.join('\n'));
}

const source = run(process.execPath, ['--test', 'test/no-network.test.js']);
report(source.status === 0 ? '✔' : '✖', 'Source: only approved modules, file calls and VS Code APIs', source.status === 0 ? '' : source.stdout);

if (process.platform !== 'linux' || run('strace', ['-V']).error) {
  report('–', 'Runtime trace: NOT RUN', 'Needs Linux and strace: sudo apt-get update && sudo apt-get install -y strace');
} else {
  const trace = run('sh', ['scripts/trace-network.sh']);
  report(trace.status === 0 ? '✔' : '✖', 'Runtime trace: no internet sockets opened', trace.status === 0 ? '' : trace.stdout + trace.stderr);
}

const vsix = process.argv[2] && path.resolve(process.env.INIT_CWD || '.', process.argv[2]);
if (vsix) {
  const list = run('unzip', ['-Z1', vsix]);
  if (list.status !== 0) report('✖', `Package ${vsix}`, list.error ? 'Needs unzip.' : list.stderr || 'Could not read it.');
  else {
    const files = list.stdout.split('\n').filter((f) => f.startsWith('extension/')).map((f) => f.slice('extension/'.length));
    compare(`Package ${vsix} matches this source`, files, (f) => run('unzip', ['-p', vsix, `extension/${f}`]).stdout);
  }
} else {
  const name = `${pkg.publisher}.${pkg.name}-`;
  const found = ['.vscode-remote', '.vscode-server', '.vscode'].map((d) => path.join(os.homedir(), d, 'extensions'))
    .filter((d) => fs.existsSync(d)).flatMap((d) => fs.readdirSync(d).filter((f) => f.startsWith(name)).map((f) => path.join(d, f)));
  for (const dir of found) {
    const files = fs.readdirSync(dir, { recursive: true }).map((f) => String(f).split(path.sep).join('/'));
    compare(`Installed copy ${dir} matches this source`, files, (f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  if (!found.length) report('–', 'Installed copy: NOT CHECKED', 'The extension is not installed on this machine.');
}

console.log(`\nCodespace Caffeine ${pkg.version}\n${results.join('\n')}\n`);
process.exitCode = results.some((r) => r.startsWith('  ✖')) ? 1 : 0;
```

**Done when** it behaves like this (each case was tested on the prototype):

| Case | Result |
| --- | --- |
| Installed copy or VSIX matches | ✔, exit 0 |
| `core.js` changed, or an extra `.js` file added | ✖ naming the file, exit 1 |
| Different version installed | ✖ with the `git checkout` command to run, exit 1 |
| Not installed, or no `strace` | `NOT CHECKED` or `NOT RUN`, with what to do, exit 0 |

## Step 4: Run the same checks in CI

Keep the zip's `trace:network` step in `.github/workflows/ci.yml`. It fails if `strace` is missing, whereas `verify` only reports that. Add these after the "Package" step and before the upload:

```yaml
      - name: Verify the package, as the guide tells users to
        if: matrix.vscode == 'stable'
        run: npm run verify -- codespace-caffeine.vsix
      - name: Check that verify notices a changed package
        if: matrix.vscode == 'stable'
        run: |
          T=$(mktemp -d)
          mkdir "$T/extension"
          echo '// changed' > "$T/extension/core.js"
          cp codespace-caffeine.vsix "$T/changed.vsix"
          (cd "$T" && zip -q changed.vsix extension/core.js)
          if npm run verify -- "$T/changed.vsix"; then echo 'verify missed a changed file'; exit 1; fi
```

The commands in the second step were tested locally and `verify` caught the change.

In `scripts/preflight.js`, add this after the `vsce package` entry:

```js
  ['Package matches the source', `npm run verify -- ${pkg.name}-${pkg.version}.vsix`],
```

**Done when:** CI is green on the pull request. The signing job runs only on pushes, so it first runs when you push the branch; check that it passes too.

## Step 5: Say it clearly in the docs

Be specific and let people check. Avoid "100% secure" or "guaranteed": developers distrust those words, and no check can prove them.

### README.md

Replace the **Private** bullet under Features:

```markdown
- **Private, and you can check.** It only looks at *when* files changed, never what is in them, and makes no network requests. [Verify it yourself](#verify-it-yourself) with one command.
```

Replace the Privacy section:

````markdown
## Verify it yourself

Codespace Caffeine:

- makes no network requests and sends no telemetry
- never opens your files; it reads only their modification times
- has no runtime dependencies: two readable source files, not minified
- starts one program, `/bin/sh`, for the heartbeat terminal

To check all of this, and that your installed copy matches the source:

```sh
git clone https://github.com/benpaddlejones/Codespaces-Caffeine
cd Codespaces-Caffeine
npm ci
npm run verify
```

[How the checks work, and what they can't show](https://github.com/benpaddlejones/Codespaces-Caffeine/blob/main/docs/VERIFY.md) · [Security policy](SECURITY.md)
````

### docs/VERIFY.md

Rename the zip's `docs/NO-NETWORK.md` to this, because it now covers more than the network. Update the links in README.md, SECURITY.md, CONTRIBUTING.md and CHANGELOG.md. Then:

- Open with the quickest check, which needs no clone:

  ```sh
  cd ~/.vscode-remote/extensions/benpaddlejones.codespace-caffeine-*/ &&
  for f in core.js extension.js; do
    curl -fsSL "https://raw.githubusercontent.com/benpaddlejones/Codespaces-Caffeine/v${PWD##*-}/$f" | cmp - "$f" && echo "$f matches GitHub"
  done
  ```

- Follow with `npm run verify` and what each line means.
- Replace the `unzip -d vsix` instructions with `npm run verify -- file.vsix`. This fixes problem 3.
- Add the claims table from this plan.
- Update the list of what the source check rejects: file reads and writes, renamed modules, unexpected packaged files.
- Keep "What these checks do not show". Add that VS Code gives the extension edit events that include the changed text, and that the extension uses only the file path and whether anything changed.
- Mention that `npm audit` may list development tools. None of them ship. `npm audit --omit=dev` covers what does.

### SECURITY.md, CONTRIBUTING.md and CHANGELOG.md

- **SECURITY.md:** use the zip's version, and change "CI checks this on every push" to also cover file reading.
- **CONTRIBUTING.md:** add `npm run verify` to the test table and `scripts/verify.js` to the file table.
- **CHANGELOG.md:** add `npm run verify` and the file-access check under Unreleased.

**Done when:** someone who hasn't seen the project can follow the README section in a fresh codespace without help.

## Step 6: Release 1.0.1

`npm run verify` isn't in the 1.0.0 source, so it needs a new version before users can check out a matching tag.

1. Tag the existing release, so its links and the no-clone check work: `git tag v1.0.0 873b8ab && git push origin v1.0.0`. First confirm that this is the code you published; `da36e6f` has identical source files.
2. Merge the pull request, then follow the zip's release steps in CONTRIBUTING.md for `1.0.1`.
3. Publish the VSIX from the **tag's** CI run, not one built on your machine. Each build is a different file, and only that one matches its signature.
4. After publishing, download the VSIX from the Marketplace and run both `npm run verify -- file.vsix` and `gh attestation verify`. I haven't confirmed that the Marketplace serves the file byte for byte. If the second command fails, tell people to use the GitHub release's VSIX for it.
5. In the GitHub settings, check that private vulnerability reporting is on (SECURITY.md links to it) and that `main` requires CI to pass.

**Done when:** in a new codespace with 1.0.1 installed from the Marketplace, `npm run verify` shows three ticks.

## Not included

- **Pinning GitHub Actions to exact commits.** Worth doing later, as it protects the signing job. It needs Dependabot to stay current.
- **Tracing a real VS Code.** VS Code makes its own requests, so the result couldn't be pinned on this extension.

## Decision for you

Has 1.0.0 already been published to the Marketplace? If not, skip the separate 1.0.0 tag, and make this work part of the first public release.
