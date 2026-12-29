// Backs the "makes no network requests" claim in README.md and SECURITY.md.
// Everything here is an allowlist: anything new the shipped code reaches for fails the
// build until a person has reviewed it and added it below.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const ts = require('typescript');
const pkg = require('../package.json');

const root = path.join(__dirname, '..');
const SHIPPED = ['core.js', 'extension.js'];
const MODULES = ['./core', 'fs', 'os', 'path', 'vscode'];
// Every global the shipped code may use. fetch, WebSocket, eval, Function, globalThis… are absent.
const GLOBALS = [
  'Array', 'Boolean', 'Date', 'JSON', 'Math', 'NaN', 'Number', 'Promise', 'Set', 'String', 'clearInterval',
  'console', 'module', 'process', 'require', 'setInterval', 'undefined',
];
// Every VS Code API member used. env.openExternal, authentication, createWebviewPanel… are absent.
const VSCODE = [
  'QuickPickItemKind.Separator', 'StatusBarAlignment.Right', 'ThemeIcon', 'commands.registerCommand',
  'window.createOutputChannel', 'window.createStatusBarItem', 'window.createTerminal',
  'window.onDidCloseTerminal', 'window.showErrorMessage', 'window.showInformationMessage',
  'window.showInputBox', 'window.showQuickPick', 'window.showWarningMessage',
  'workspace.createFileSystemWatcher', 'workspace.getConfiguration',
  'workspace.onDidChangeConfiguration', 'workspace.onDidChangeTextDocument',
];

// The only file system calls: list a folder, and read a file's details (its modification time).
// readFile, open and every write call are absent, which backs "never opens or reads their contents".
const FS = ['promises.readdir', 'promises.stat'];

/**
 * Lists everything in a source file that is not on the allowlists above.
 *
 * Args:
 *   code (string): JavaScript source.
 *
 * Returns:
 *   string[]: One description per problem; empty when the code is clean.
 */
function problems(code) {
  const name = '/check.js';
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  const options = { allowJs: true, noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.ES2022 };
  const host = {
    ...ts.createCompilerHost(options),
    getSourceFile: (f) => (f === name ? file : undefined), fileExists: (f) => f === name, readFile: () => code,
  };
  const checker = ts.createProgram([name], options, host).getTypeChecker();
  const found = [];
  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.ImportKeyword || ts.isImportDeclaration(node)) found.push('import');
    if (ts.isIdentifier(node)) {
      const p = node.parent;
      const isName = (ts.isPropertyAccessExpression(p) && p.name === node)
        || (ts.isPropertyAssignment(p) && p.name === node)
        || (ts.isBindingElement(p) && p.propertyName === node)
        || (ts.isMethodDeclaration(p) && p.name === node);
      if (!isName) {
        const symbol = ts.isShorthandPropertyAssignment(p)
          ? checker.getShorthandAssignmentValueSymbol(p) : checker.getSymbolAtLocation(node);
        const local = symbol?.declarations?.some((d) => d.getSourceFile() === file && !ts.isSourceFile(d));
        if (!local && !GLOBALS.includes(node.text)) found.push(`global ${node.text}`);
        if (node.text === 'require' && !local) {
          const arg = ts.isCallExpression(p) && p.expression === node && p.arguments[0];
          if (!arg || !ts.isStringLiteral(arg)) found.push('require that is not a plain string');
          else if (!MODULES.includes(arg.text)) found.push(`module ${arg.text}`);
          // The checks below go by name, so a module must keep its own: const fs = require('fs').
          else if (arg.text !== './core' && !(ts.isVariableDeclaration(p.parent)
            && ts.isIdentifier(p.parent.name) && p.parent.name.text === arg.text)) found.push(`renamed module ${arg.text}`);
        }
        if (node.text === 'process' && !local
          && !(ts.isPropertyAccessExpression(p) && p.name.text === 'env')) found.push('process other than process.env');
        if (node.text === 'module' && !local
          && !(ts.isPropertyAccessExpression(p) && p.name.text === 'exports')) found.push('module other than module.exports');
        if (node.text === 'vscode' && !(ts.isVariableDeclaration(p) && p.name === node)) {
          let api = '', at = node;
          while (ts.isPropertyAccessExpression(at.parent) && at.parent.expression === at && api.split('.').length < 2) {
            at = at.parent;
            api = api ? `${api}.${at.name.text}` : at.name.text;
          }
          // extension.js keeps one alias, `win`, for an event missing from the 1.85 typings.
          const alias = api === 'window' && ts.isParenthesizedExpression(at.parent)
            && ts.isVariableDeclaration(at.parent.parent) && at.parent.parent.name.getText() === 'win';
          if (!alias && !VSCODE.includes(api)) found.push(`vscode.${api}`);
        }
        if (node.text === 'fs' && !(ts.isVariableDeclaration(p) && p.name === node)) {
          const api = ts.isPropertyAccessExpression(p) && ts.isPropertyAccessExpression(p.parent)
            ? `${p.name.text}.${p.parent.name.text}` : '(other use)';
          if (!FS.includes(api)) found.push(`fs.${api}`);
        }
        if (node.text === 'win' && !(ts.isVariableDeclaration(p) && p.name === node)
          && !(ts.isPropertyAccessExpression(p) && p.name.text === 'onDidStartTerminalShellExecution')) {
          found.push('unexpected use of the win alias');
        }
      }
    }
    // Reaching Function through .constructor would allow running code from a string.
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === 'constructor') found.push('constructor');
    // obj[name] can hide any of the names above, so only fixed numbers are allowed, as in list[0].
    if (ts.isElementAccessExpression(node) && !ts.isNumericLiteral(node.argumentExpression)) found.push('obj[name]');
    if (ts.isComputedPropertyName(node)) found.push('computed property name');
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

for (const f of SHIPPED) {
  test(`${f} uses only allowlisted modules, globals and VS Code APIs`, () => {
    assert.deepEqual(problems(fs.readFileSync(path.join(root, f), 'utf8')), []);
  });
}

test('the package holds exactly these files, and no runtime dependencies', async () => {
  const { listFiles } = require('@vscode/vsce');
  assert.deepEqual((await listFiles({ cwd: root })).sort(), [
    'CHANGELOG.md', 'LICENSE', 'README.md', 'SECURITY.md', 'core.js', 'extension.js', 'images/icon.png', 'package.json',
  ]);
  for (const k of ['dependencies', 'optionalDependencies', 'bundledDependencies', 'extensionDependencies', 'extensionPack']) {
    assert.equal(Object.keys(pkg[k] || {}).length, 0, `package.json has no ${k}`);
  }
});

test('the only program started is /bin/sh, with a fixed command', () => {
  const code = fs.readFileSync(path.join(root, 'extension.js'), 'utf8');
  assert.equal(code.match(/createTerminal\(/g).length, 1);
  assert.equal(code.match(/sendText\(/g).length, 1);
  assert.ok(code.includes("shellPath: '/bin/sh'"));
  assert.ok(code.includes(`shellArgs: ['-c', 'echo "Keep-alive running. Close this terminal to turn it off."; exec cat >/dev/null']`));
  assert.ok(code.includes('terminal.sendText(`heartbeat ${new Date(now).toISOString()}`)'));
});

test('the checker itself catches network code', () => {
  for (const bad of [
    "require('https').get('https://x.test')", "require('node:net')", "require('ht' + 'tps')", "require('child_process')",
    "fetch('https://x.test')", "globalThis['fet' + 'ch']('https://x.test')", "new WebSocket('wss://x.test')",
    "import('https')", "const r = require; r('https')", "eval('1')", "new Function('return 1')()",
    "(() => {}).constructor('return fetch')()", "process.getBuiltinModule('https')", "module.require('https')",
    "const vscode = require('vscode'); vscode.env.openExternal(1)",
    "const vscode = require('vscode'); vscode.window.createWebviewPanel()",
    "const vscode = require('vscode'); const { env } = vscode;",
    "const vscode = require('vscode'); vscode.window['createWebviewPanel']()",
    "const vscode = require('vscode'); const win = (vscode.window); win.createWebviewPanel()",
    "const vs = require('vscode'); vs.env.openExternal(1)", "const { env } = require('vscode'); env.openExternal(1)",
    "require('vscode').env.openExternal(1)", "const { promises } = require('fs'); promises.readFile('/x')",
    "const fs = require('fs'); fs.readFileSync('/x')", "const fs = require('fs'); fs.promises.writeFile('/x', 'y')",
    "const fs = require('fs'); const { readFile } = fs.promises;",
    "(() => {})['constructor']('return fetch')()", "const { constructor: F } = () => {}; F('return fetch')()",
    "const k = 'constr' + 'uctor'; (() => {})[k]('return fetch')()", "const { ['constr' + 'uctor']: F } = () => {};",
  ]) assert.notDeepEqual(problems(bad), [], bad);
});
