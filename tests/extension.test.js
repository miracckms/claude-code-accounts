// Tests for vscode-extension/extension.js, with a stand-in for VS Code and for
// the claude-account command. Nothing touches your real accounts or settings.
//
//   node --test tests/extension.test.js

const assert = require("node:assert");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const EXTENSION = path.join(__dirname, "..", "vscode-extension", "extension.js");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "claude-accounts-ext-"));
process.env.HOME = HOME; // read when the extension is loaded
after(() => fs.rmSync(HOME, { recursive: true, force: true }));

const DIR = "CLAUDE_CONFIG_DIR";
const CONTINUE = { name: "CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG", value: "1" };
const FOO = { name: "FOO", value: "1" };
const ENV = "claudeCode.environmentVariables";
const SETTING = "claudeAccounts.continueConversations";
const RELOAD = "workbench.action.reloadWindow";
const RELOAD_BUTTON = "Reload window";
const folder = (name) => path.join(HOME, ".claude-accounts", name);
const usedBy = (name) => ({ name: DIR, value: folder(name) });
const WORK = usedBy("work@example.com");

// What the extension plans for later than 2 s only runs when a test calls pass().
const { setTimeout } = global;
let later = [];
global.setTimeout = (f, ms, ...rest) => (ms < 2000 ? setTimeout(f, ms, ...rest) : (later.push({ f, ms }), 0));

let runs = 0;

// Starts the extension in a window with these settings, and returns what it did.
async function start(t, {
  names = ["default", "work@example.com"], current = "default", settings = {}, sessions = [],
  press = [], remoteName, saveFails = false,
} = {}) {
  const cli = path.join(HOME, `cli-${++runs}`);
  const setSessions = (list) => fs.writeFileSync(`${cli}.sessions`, JSON.stringify({ sessions: list }));
  const setCurrent = (name) => fs.writeFileSync(`${cli}.json`, JSON.stringify({
    current: name,
    accounts: names.map((n) => ({ name: n, email: n, signedIn: true, mismatch: false, isCurrent: n === name, usage: {} })),
  }));
  const cliCalls = () => fs.readFileSync(`${cli}.calls`, "utf8").trim().split("\n");
  setSessions(sessions);
  setCurrent(current);
  fs.writeFileSync(cli, `#!/bin/sh
echo "$@" >> '${cli}.calls'
[ -e '${cli}.fails' ] && exit 1
case "$1" in
  json) out=$(cat '${cli}.json'); rm '${cli}.slow' 2>/dev/null && sleep 1; echo "$out" ;;
  sessions) cat '${cli}.sessions' ;;
esac
`, { mode: 0o755 });

  const values = { "claudeAccounts.cliPath": cli, [SETTING]: true, ...settings };
  const did = { saved: [], steps: [], messages: [], errors: [] };
  const show = (list) => async (message, ...rest) => {
    list.push(message);
    return rest.find((item) => press.includes(item)); // the button a person would press
  };
  let onConfig;
  let provider;
  const commands = {};
  later = [];
  const vscode = {
    env: { language: "en", remoteName },
    ConfigurationTarget: { Global: 1 },
    StatusBarAlignment: { Right: 2 },
    MarkdownString: class { appendMarkdown() {} },
    ThemeColor: class {},
    workspace: {
      workspaceFolders: [{ uri: { fsPath: FOLDER } }],
      getConfiguration: (section) => ({
        get: (key) => values[`${section}.${key}`],
        update: async (key, value, target) => {
          assert.strictEqual(target, vscode.ConfigurationTarget.Global);
          if (saveFails) throw new Error("settings.json has unsaved changes");
          did.saved.push(value);
          did.steps.push(...cliCalls().filter((c) => c.startsWith("use ")), "saved");
          values[`${section}.${key}`] = value;
          onConfig({ affectsConfiguration: (k) => k === `${section}.${key}` });
        },
      }),
      onDidChangeConfiguration: (f) => { onConfig = f; return { dispose() {} }; },
    },
    window: {
      createStatusBarItem: () => ({ show() {}, dispose() {} }),
      registerWebviewViewProvider: (_id, p) => { provider = p; return { dispose() {} }; },
      onDidCloseTerminal: () => ({ dispose() {} }),
      showInformationMessage: show(did.messages),
      showWarningMessage: show(did.messages),
      showErrorMessage: show(did.errors),
      showQuickPick: async (_items, { placeHolder }) => { did.messages.push(placeHolder); },
    },
    commands: {
      registerCommand: (id, f) => { commands[id] = f; return { dispose() {} }; },
      executeCommand: async (id) => { did.steps.push(id); },
    },
  };

  const load = Module._load;
  Module._load = (request, ...rest) => (request === "vscode" ? vscode : load(request, ...rest));
  delete require.cache[EXTENSION];
  const extension = require(EXTENSION);
  Module._load = load;

  const context = { subscriptions: [] };
  extension.activate(context);
  t.after(() => context.subscriptions.forEach((s) => s.dispose())); // its timers, also when a test fails
  let post;
  const page = { html: "" };
  provider.resolveWebviewView({
    webview: Object.assign(page, { onDidReceiveMessage: (f) => { post = f; } }),
    onDidChangeVisibility() {}, onDidDispose() {},
  });
  const until = async (done, what) => {
    for (let i = 0; i < 400; i++) { if (done()) return; await new Promise((r) => setTimeout(r, 25)); }
    assert.fail(`never happened: ${what}`);
  };
  // Until the extension has nothing left to ask the command: for checks that something does not happen.
  const settle = async () => {
    for (let calls = -1, same = 0; same < 10; same++) {
      if (cliCalls().length !== calls) { calls = cliCalls().length; same = 0; }
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  await until(() => page.html.includes('data-name="default"'), "the panel lists the accounts");
  await settle();
  return {
    did, values, page, until, settle, setSessions, setCurrent, cliCalls,
    cliFails: () => fs.writeFileSync(`${cli}.fails`, ""),
    nextLoadIsSlow: () => fs.writeFileSync(`${cli}.slow`, ""),
    switchTo: (name) => post({ type: "switch", name }),
    stop: (pid) => post({ type: "stop", pid }),
    run: (id) => commands[id](),
    set: (key, value) => { values[key] = value; onConfig({ affectsConfiguration: (k) => k === key }); },
    pass: async (seconds) => {
      const due = later.filter((x) => x.ms <= seconds * 1000);
      later = later.filter((x) => !due.includes(x));
      const asked = cliCalls().length;
      due.forEach((x) => x.f());
      if (due.length) await until(() => cliCalls().length > asked, "a new look");
      await settle();
    },
  };
}

test("a switch points Claude at the account and lets conversations continue there", async (t) => {
  const w = await start(t, { settings: { [ENV]: [FOO, CONTINUE] } });
  assert.deepStrictEqual(w.did.saved, [], "nothing to catch up on");
  w.switchTo("work@example.com");
  await w.until(() => w.did.steps.includes(RELOAD), "the window reloads");
  assert.deepStrictEqual(w.did.saved, [[FOO, WORK, CONTINUE]]);
  assert.deepStrictEqual(w.did.steps, ["use work@example.com --no-vscode", "saved", RELOAD], "in this order");
  await w.settle();
  assert.deepStrictEqual(w.did.messages, [], "this window knows that it changed the account itself");
});

test("the variables can also be an object, as Claude's extension allows", async (t) => {
  const w = await start(t, { settings: { [ENV]: { FOO: 1, EMPTY: null, [CONTINUE.name]: "1" } } });
  assert.deepStrictEqual(w.did.saved, [], "nothing to catch up on");
  w.switchTo("work@example.com");
  await w.until(() => w.did.steps.includes(RELOAD), "the window reloads");
  assert.deepStrictEqual(w.did.saved, [[FOO, { name: "EMPTY", value: "" }, WORK, CONTINUE]]);
});

test("back on the default account, conversations of the other one still continue", async (t) => {
  const w = await start(t, { current: "work@example.com", settings: { [ENV]: [WORK, FOO, CONTINUE] } });
  w.switchTo("default");
  await w.until(() => w.did.steps.includes(RELOAD), "the window reloads");
  assert.deepStrictEqual(w.did.saved, [[FOO, CONTINUE]]);
});

test("someone who switched with an older version gets it at the next start", async (t) => {
  const w = await start(t, { current: "work@example.com", settings: { [ENV]: [WORK] } });
  assert.deepStrictEqual(w.did.saved, [[WORK, CONTINUE]], "the account stays the same");
  assert.strictEqual(w.did.messages.length, 1);
  assert.match(w.did.messages[0], /earlier messages are sent with the account in use/);
  assert.match(w.did.messages[0], /Reload this window once/);
  assert.ok(!w.did.steps.includes(RELOAD), "never reloads without being asked");
});

test("the button of that notice reloads the window", async (t) => {
  const w = await start(t, { settings: { [ENV]: [] }, press: [RELOAD_BUTTON] });
  await w.until(() => w.did.steps.includes(RELOAD), "the window reloads");
});

test("with one account, or in a remote window, the settings stay untouched", async (t) => {
  const single = await start(t, { names: ["default"] });
  assert.deepStrictEqual([single.did.saved, single.did.messages], [[], []]);
  const remote = await start(t, { remoteName: "dev-container" });
  assert.deepStrictEqual([remote.did.saved, remote.did.messages], [[], []]);
});

test("claudeAccounts.continueConversations turns it off and on", async (t) => {
  const w = await start(t, { settings: { [ENV]: [FOO, CONTINUE] } });
  assert.match(w.page.html, /your conversations continue where they were/);
  w.set(SETTING, false);
  await w.settle();
  assert.deepStrictEqual(w.did.saved, [[FOO]]);
  assert.strictEqual(w.did.messages.length, 1);
  assert.match(w.did.messages[0], /already open here still can, until this window reloads/);
  assert.match(w.page.html, /only as a copy/);
  w.switchTo("work@example.com");
  await w.until(() => w.did.steps.includes(RELOAD), "the window reloads");
  assert.deepStrictEqual(w.did.saved[1], [FOO, WORK]);
  w.set(SETTING, true);
  await w.settle();
  assert.deepStrictEqual(w.did.saved[2], [FOO, WORK, CONTINUE]);
});

test("each change of that setting is reported, also back to what the window started with", async (t) => {
  const w = await start(t, { settings: { [ENV]: [CONTINUE] } });
  for (const [on, text] of [[false, /no longer continue/], [true, /Reload this window once/]]) {
    w.did.messages.length = 0;
    w.set(SETTING, on);
    await w.settle();
    assert.strictEqual(w.did.messages.length, 1);
    assert.match(w.did.messages[0], text);
  }
});

test("turning it off works with one account too, and never fails silently", async (t) => {
  const single = await start(t, { names: ["default"], settings: { [ENV]: [CONTINUE] } });
  single.set(SETTING, false);
  await single.settle();
  assert.deepStrictEqual(single.did.saved, [[]]);
  const w = await start(t, { settings: { [ENV]: [CONTINUE] }, saveFails: true });
  w.set(SETTING, false);
  await w.until(() => w.did.errors.length, "an error message");
  assert.match(w.did.errors[0], /unsaved changes/);
});

test("the questions before a switch say that earlier messages go along", async (t) => {
  const w = await start(t, { settings: { [ENV]: [CONTINUE], "claudeAccounts.confirmBeforeSwitch": true } });
  const ask = async () => {
    w.did.messages.length = 0;
    w.switchTo("work@example.com");
    await w.until(() => w.did.messages.length === 1, "the question");
    await w.run("claudeAccounts.switch");
    return w.did.messages;
  };
  const [question, list] = await ask();
  assert.match(question, /^Switch to example\? The window reloads, .*send their earlier messages with that account\.$/);
  assert.match(list, /^Which Claude account\? The window reloads, and conversations continue/);
  await w.settle();
  assert.deepStrictEqual([w.did.saved, w.did.steps], [[], []], "nothing happens without an answer");
  w.set(SETTING, false);
  await w.settle();
  for (const text of await ask()) assert.doesNotMatch(text, /earlier messages|continue/);
});

test("when the settings cannot be saved, a switch says so and does not reload", async (t) => {
  const w = await start(t, { current: "work@example.com", settings: { [ENV]: [WORK] }, saveFails: true });
  assert.deepStrictEqual([w.did.messages, w.did.errors], [[], []], "the catch-up at start fails quietly");
  w.switchTo("default");
  await w.until(() => w.did.errors.length, "an error message");
  assert.match(w.did.errors[0], /unsaved changes/);
  assert.ok(!w.did.steps.includes(RELOAD));
});

test("after a cancelled reload the panel can be used again", async (t) => {
  const w = await start(t, { settings: { [ENV]: [CONTINUE] } });
  w.switchTo("work@example.com");
  await w.until(() => w.did.steps.includes(RELOAD), "the reload command");
  w.setCurrent("work@example.com");
  assert.match(w.page.html, /switching…/);
  await w.pass(10);
  await w.until(() => !w.page.html.includes("switching…"), "the panel is free again");
  assert.strictEqual(w.did.messages.length, 1, "nothing else says that this window still needs the reload");
  assert.match(w.did.messages[0], /^The Claude account was switched to example\. .*until this window reloads/);
  w.setSessions([{ ...conversation, account: "work@example.com" }]);
  w.switchTo("default");
  await w.until(() => w.did.steps.filter((s) => s === RELOAD).length === 2, "the way back works");
  w.setCurrent("default");
  await w.pass(10); // cancelled again
  await w.pass(15);
  assert.strictEqual(w.did.messages.length, 2, "a conversation opened here in between is on the other account");
  assert.match(w.did.messages[1], /^1 Claude conversation\(s\) in this folder still run as example\./);
});

test("a change made in another window is reported once, with a way to reload", async (t) => {
  const w = await start(t, { settings: { [ENV]: [CONTINUE] }, press: [RELOAD_BUTTON] });
  w.set(ENV, [FOO, CONTINUE]);
  await w.settle();
  assert.deepStrictEqual(w.did.messages, [], "another variable is none of our business");
  w.setCurrent("work@example.com");
  w.set(ENV, [FOO, WORK, CONTINUE]);
  await w.until(() => w.did.steps.includes(RELOAD), "its button reloads the window");
  assert.strictEqual(w.did.messages.length, 1);
  assert.match(w.did.messages[0], /switched to example\. Conversations already open here stay on the old account/);
  w.setCurrent("default");
  w.set(ENV, [FOO, CONTINUE]);
  await w.pass(20);
  assert.strictEqual(w.did.messages.length, 1, "switched back: this window is right again");
});

test("switched back, a conversation opened here in between is reported", async (t) => {
  const w = await start(t, { settings: { [ENV]: [CONTINUE] } });
  await w.pass(20);
  const change = async (name, env) => { w.setCurrent(name); w.set(ENV, env); await w.settle(); };
  await change("work@example.com", [WORK, CONTINUE]);
  const opened = { ...conversation, account: "work@example.com" };
  w.setSessions([opened, { ...opened, pid: 12, cwd: "/elsewhere" }]);
  await change("default", [CONTINUE]);
  assert.strictEqual(w.did.messages.length, 1, "those of the window that switched are still ending");
  await w.pass(20);
  assert.strictEqual(w.did.messages.length, 2);
  assert.match(w.did.messages[1], /^1 Claude conversation\(s\) in this folder still run as example\./);
  await change("work@example.com", [WORK, CONTINUE]);
  await w.pass(20);
  assert.strictEqual(w.did.messages.length, 3, "the switch itself, and nothing about single conversations");
  assert.match(w.did.messages[2], /switched to example/);
});

test("that notice names the account in the setting, also when nothing else is known", async (t) => {
  const w = await start(t, { settings: { [ENV]: [CONTINUE] } });
  w.cliFails();
  w.set(ENV, [WORK, CONTINUE]);
  await w.until(() => w.did.messages.length, "the notice");
  assert.match(w.did.messages[0], /switched to example\./);
});

test("changed twice in a row, only the last account is reported", async (t) => {
  const names = ["default", "work@example.com", "me@gmail.com"];
  const w = await start(t, { names, settings: { [ENV]: [CONTINUE] } });
  const looks = () => w.cliCalls().filter((c) => c.startsWith("sessions")).length;
  const before = looks();
  w.nextLoadIsSlow();
  w.set(ENV, [WORK, CONTINUE]);
  w.setCurrent("me@gmail.com");
  w.set(ENV, [usedBy("me@gmail.com"), CONTINUE]);
  await w.until(() => looks() === before + 2, "the slow look ends too");
  await w.settle();
  assert.strictEqual(w.did.messages.length, 1);
  assert.match(w.did.messages[0], /switched to gmail\./);
});

test("a slow look at the accounts never replaces a newer one", async (t) => {
  const w = await start(t, { settings: { [ENV]: [CONTINUE] } });
  const inUse = () => /class="card current [^"]*"\s+data-name="([^"]*)"/.exec(w.page.html)[1];
  const asked = () => w.cliCalls().filter((c) => c === "json").length;
  const before = asked();
  w.nextLoadIsSlow();
  const refresh = w.run("claudeAccounts.refresh");
  await w.until(() => asked() > before, "the slow look");
  await new Promise((r) => setTimeout(r, 300)); // it has read the old account by now
  w.setCurrent("work@example.com");
  w.set(ENV, [WORK, CONTINUE]);
  await w.until(() => w.did.messages.length, "the newer look");
  assert.strictEqual(inUse(), "work@example.com");
  await refresh;
  assert.strictEqual(inUse(), "work@example.com");
});

test("two accounts at one provider are told apart", async (t) => {
  const names = ["default", "one@gmail.com", "two@gmail.com"];
  const settings = { [ENV]: [CONTINUE] };
  const w = await start(t, { names, settings });
  const shown = () => [...w.page.html.matchAll(/class="alias">([^<]*)</g)].map((m) => m[1]);
  assert.deepStrictEqual(shown(), names);
  w.set("claudeAccounts.aliases", { "one@gmail.com": "personal" });
  assert.deepStrictEqual(shown(), ["default", "personal", "gmail"]);
});

test("every window says so when it needs a reload to continue conversations", async (t) => {
  const w = await start(t, { names: ["default"], settings: { [ENV]: [] } });
  w.set(ENV, [CONTINUE]); // saved by another window
  await w.settle();
  assert.deepStrictEqual(w.did.saved, []);
  assert.strictEqual(w.did.messages.length, 1);
  assert.match(w.did.messages[0], /Reload this window once/);
});

const FOLDER = "/work/Masa\u00fcst\u00fc"; // "ü" as one letter, below as "u" with two dots
const conversation = { pid: 11, account: "default", cwd: `${FOLDER.normalize("NFD")}/src`, jobs: [], stopScheduled: false };
const onWork = (more) => ({ current: "work@example.com", settings: { [ENV]: [WORK, CONTINUE] }, ...more });

test("conversations that are still ending after the reload raise no warning", async (t) => {
  const w = await start(t, onWork({ sessions: [conversation] }));
  await w.pass(9);
  assert.doesNotMatch(w.page.html, /data-pid/, "too early to tell, also in the panel");
  w.setSessions([]);
  await w.pass(20);
  assert.doesNotMatch(w.page.html, /data-pid/);
  assert.deepStrictEqual(w.did.messages, []);
});

test("a switch right after the start is reported once, not again for each conversation", async (t) => {
  const w = await start(t, { settings: { [ENV]: [CONTINUE] }, sessions: [conversation] });
  w.setCurrent("work@example.com");
  w.set(ENV, [WORK, CONTINUE]);
  await w.pass(20);
  assert.match(w.page.html, /data-pid="11"/);
  assert.strictEqual(w.did.messages.length, 1);
  assert.match(w.did.messages[0], /switched to example/);
});

test("one that stays on the other account is reported, but only for this folder", async (t) => {
  const elsewhere = { ...conversation, pid: 12, cwd: `${FOLDER}2` };
  const w = await start(t, onWork({ sessions: [conversation, elsewhere] }));
  await w.pass(20);
  await w.until(() => w.did.messages.length, "the notice");
  assert.deepStrictEqual(w.did.messages, ["1 Claude conversation(s) in this folder still run as default. New messages there go to that account."]);
  await w.until(() => /data-pid="11"[^]*data-pid="12"/.test(w.page.html), "the panel lists every one");
  assert.match(w.page.html, /To bring one over/);
});

test("that notice names every account, and never comes from an outdated list", async (t) => {
  const names = ["default", "work@example.com", "me@gmail.com"];
  const w = await start(t, onWork({ names, sessions: [conversation, { ...conversation, pid: 13, account: "me@gmail.com" }] }));
  await w.pass(20);
  await w.until(() => w.did.messages.length, "the notice");
  assert.match(w.did.messages[0], /^2 Claude conversation\(s\) in this folder still run as default, gmail\./);
  const broken = await start(t, onWork({ sessions: [conversation] }));
  broken.cliFails();
  await broken.pass(20);
  assert.deepStrictEqual(broken.did.messages, []);
});

test("with the setting off, nothing promises that a conversation comes over", async (t) => {
  const w = await start(t, onWork({ settings: { [ENV]: [WORK], [SETTING]: false }, sessions: [conversation], press: ["Stop"] }));
  await w.pass(20);
  await w.until(() => w.page.html.includes('data-pid="11"'), "the panel lists it");
  assert.doesNotMatch(w.page.html, /To bring one over/);
  w.stop(11);
  await w.until(() => w.did.messages.includes("Stopped."), "the short message");
  assert.ok(w.cliCalls().includes("stop 11"));
  w.did.messages.length = 0;
  w.setCurrent("default");
  w.set(ENV, []);
  await w.until(() => w.did.messages.length, "the notice about a switch");
  assert.match(w.did.messages[0], /switched to default, .*continue them only as a copy/);
});

test("a stopped conversation leaves the list at once, and comes back if it did not end", async (t) => {
  const w = await start(t, onWork({ sessions: [conversation], press: ["Stop"] }));
  await w.pass(20);
  await w.until(() => w.page.html.includes('data-pid="11"'), "the panel lists it");
  w.stop(11);
  await w.until(() => !w.page.html.includes('data-pid="11"'), "it is gone, although its process is still ending");
  await w.pass(20);
  assert.match(w.page.html, /data-pid="11"/, "it is still there after all");
  w.stop(11);
  await w.until(() => !w.page.html.includes('data-pid="11"'), "it is gone again");
  w.setSessions([]);
  await w.pass(20);
  assert.doesNotMatch(w.page.html, /data-pid/);
});
