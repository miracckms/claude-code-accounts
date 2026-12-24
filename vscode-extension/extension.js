// Claude accounts: see every Claude Code account and its limits, switch with a click.
// All account logic lives in the claude-account CLI. This extension only shows
// its output and changes one VS Code setting (claudeCode.environmentVariables).

const vscode = require("vscode");
const cp = require("child_process");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const ENV_NAME = "CLAUDE_CONFIG_DIR";
// Claude Code ties a conversation to the account that started it, and refuses to
// continue it as another account. This variable is its own switch to allow that.
const CONTINUE_ENV = "CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG";
const ACCOUNTS_ROOT = path.join(os.homedir(), ".claude-accounts");
const POLL_MS = 60 * 1000; // re-read the cached usage (cheap, no network)
const TERMINAL_NAME = "Claude account sign-in";

// ---------------------------------------------------------------- i18n ---

const STRINGS = {
  en: {
    loading: "Loading…",
    cliMissing: "claude-account not found: {0}",
    cliHint: "Install it with install.sh, or set claudeAccounts.cliPath in the settings.",
    refreshing: "Refreshing limits…",
    updated: "Updated {0}",
    notYet: "Not updated yet",
    ago: "{0} ago",
    refresh: "Refresh",
    add: "+ Add account",
    hint: "Switching reloads the window, and your conversations continue where they were. Their earlier messages are then sent with the account you switched to. Background jobs Claude runs in this window end.",
    hintCopies: "Switching reloads the window, and background jobs Claude runs in it end. Because claudeAccounts.continueConversations is off, newer versions of Claude continue a conversation from another account only as a copy. A copy sends the earlier messages too.",
    continueReady: "Conversations from your other accounts now continue in the same tab, and their earlier messages are sent with the account in use. To turn that off: claudeAccounts.continueConversations. Reload this window once so that conversations already open can continue too. Background jobs Claude runs here end then.",
    continueOff: "Newer versions of Claude no longer continue conversations from your other accounts directly. Those already open here still can, until this window reloads. Background jobs Claude runs here end then.",
    saveFailed: "Could not save the setting: {0}",
    tagCurrent: "in use",
    tagBlocked: "limit reached",
    tagRec: "recommended",
    tagNoLogin: "not signed in",
    tagMismatch: "wrong account",
    tagSwitching: "switching…",
    mismatchText: "Signed in as {0}. Sign in again with {1}.",
    noLimits: "No limit data yet. Press Refresh.",
    switchCta: "Switch to this account",
    inUseTitle: "This account is in use",
    switchTitle: "Switch to {0}",
    lim5h: "5-hour",
    limWeeklyAll: "Weekly, all models",
    limWeeklyModel: "Weekly, {0}",
    limWeekly: "Weekly",
    limGeneric: "Limit",
    resetsIn: "Resets in {0} · {1}",
    wasReset: "Reset · {0}",
    unitMin: "{0} min",
    unitH: "{0} h",
    unitD: "{0} d",
    aMoment: "a moment",
    pct: "{0}%",
    notSignedIn: "{0} is not signed in yet.",
    wrongAccount: "{0} is signed in as {1}. Sign in again with the right account?",
    signIn: "Sign in",
    confirmSwitch: "Switch to {0}? The window reloads, and background jobs Claude runs in it end.",
    confirmMessages: "Conversations you continue then send their earlier messages with that account.",
    confirmBtn: "Switch",
    switchFailed: "Could not switch account: {0}",
    refreshFailed: "Could not refresh limits: {0}",
    pickPlaceholder: "Which Claude account? The window reloads, and conversations continue with that account.",
    pickPlaceholderCopies: "Which Claude account? The window reloads.",
    pickNoLimits: "no limit data",
    pickUsed: "{0}% used",
    pickBlocked: "{0}% used, limit reached",
    pickNoEmail: "not signed in",
    loginTip: "If your browser is signed in to another Claude account, close the tab it opens and paste the link from the terminal into a private window.",
    addPrompt: "E-mail address of the Claude account to add",
    addPlaceholder: "you@example.com",
    addInvalid: "Enter a valid e-mail address",
    statusTitle: "Claude accounts",
    statusClick: "Click to switch account",
    statusNoData: "no data",
    statusBlocked: " (limit reached)",
    switched: "The Claude account was switched to {0}. Conversations already open here stay on the old account until this window reloads, new ones use {0}. Background jobs Claude runs here end with the reload.",
    switchedCopies: "The Claude account was switched to {0}, and new conversations use it. Those already open here stay on the old account until this window reloads. After that, newer versions of Claude continue them only as a copy. Background jobs Claude runs here end with the reload.",
    reloadNow: "Reload window",
    staleTitle: "Still running as another account",
    staleText: "These conversations run on another account, so messages there go to that account. Most are in windows that have not reloaded since the switch.",
    staleHow: "To bring one over, reload its window (this also ends the background jobs listed below), or stop it here once its jobs are done.",
    staleNoJobs: "no background jobs",
    stopBtn: "Stop",
    stopNow: "Stop now",
    stopWhenDone: "Stop when jobs are done",
    stopScheduled: "Stops when its jobs are done",
    scheduled: "Scheduled. It stops by itself once these jobs finish: {0}.",
    stopConfirm: "Stop the Claude conversation in {0}? It runs as {1}.",
    stopConfirmJobs: "These jobs stop with it: {0}.",
    stopped: "Stopped. Your next message in that tab continues as {0}.",
    stoppedOnly: "Stopped.",
    stopFailed: "Could not stop it: {0}",
    staleNotice: "{0} Claude conversation(s) in this folder still run as {1}. New messages there go to that account.",
    show: "Show",
    languageLabel: "Language",
  },
  tr: {
    loading: "Yükleniyor…",
    cliMissing: "claude-account bulunamadı: {0}",
    cliHint: "install.sh ile kur ya da ayarlardan claudeAccounts.cliPath yolunu değiştir.",
    refreshing: "Limitler yenileniyor…",
    updated: "{0} güncellendi",
    notYet: "Henüz güncellenmedi",
    ago: "{0} önce",
    refresh: "Yenile",
    add: "+ Hesap ekle",
    hint: "Geçiş pencereyi yeniden yükler ve konuşmaların kaldığı yerden devam eder. Önceki mesajlar da geçtiğin hesapla gönderilir. Claude'un bu pencerede arka planda çalıştırdığı işler durur.",
    hintCopies: "Geçiş pencereyi yeniden yükler, Claude'un bu pencerede arka planda çalıştırdığı işler durur. claudeAccounts.continueConversations kapalı olduğu için Claude'un yeni sürümleri, başka hesapta başlayan bir konuşmaya yalnızca kopyasında devam eder. Kopya da önceki mesajları gönderir.",
    continueReady: "Diğer hesaplarında başlattığın konuşmalar artık aynı sekmede devam eder, önceki mesajları da kullandığın hesapla gönderilir. Kapatmak için: claudeAccounts.continueConversations. Şu an açık olan konuşmalar için bu pencereyi bir kez yeniden yükle. O sırada Claude'un burada arka planda çalıştırdığı işler durur.",
    continueOff: "Claude'un yeni sürümleri artık diğer hesaplarında başlayan konuşmalara doğrudan devam etmeyecek. Burada açık olanlar, bu pencere yeniden yüklenene kadar devam edebilir. Yenileyince Claude'un burada arka planda çalıştırdığı işler durur.",
    saveFailed: "Ayar kaydedilemedi: {0}",
    tagCurrent: "kullanılıyor",
    tagBlocked: "limit doldu",
    tagRec: "önerilen",
    tagNoLogin: "giriş yok",
    tagMismatch: "yanlış hesap",
    tagSwitching: "geçiliyor…",
    mismatchText: "{0} ile giriş yapılmış. {1} ile yeniden giriş yap.",
    noLimits: "Limit bilgisi henüz yok. Yenile'ye bas.",
    switchCta: "Bu hesaba geç",
    inUseTitle: "Şu an bu hesap kullanılıyor",
    switchTitle: "{0} hesabına geç",
    lim5h: "5 saatlik",
    limWeeklyAll: "Haftalık, tüm modeller",
    limWeeklyModel: "Haftalık, {0}",
    limWeekly: "Haftalık",
    limGeneric: "Limit",
    resetsIn: "{0} sonra sıfırlanır · {1}",
    wasReset: "Sıfırlandı · {0}",
    unitMin: "{0} dk",
    unitH: "{0} sa",
    unitD: "{0} g",
    aMoment: "az",
    pct: "%{0}",
    notSignedIn: "{0} henüz giriş yapmamış.",
    wrongAccount: "{0} klasöründe {1} girişli. Doğru hesapla yeniden giriş yapılsın mı?",
    signIn: "Giriş yap",
    confirmSwitch: "{0} hesabına geçilsin mi? Pencere yeniden yüklenir ve Claude'un burada arka planda çalıştırdığı işler durur.",
    confirmMessages: "Devam ettiğin konuşmaların önceki mesajları da o hesapla gönderilir.",
    confirmBtn: "Geç",
    switchFailed: "Hesap değiştirilemedi: {0}",
    refreshFailed: "Limitler yenilenemedi: {0}",
    pickPlaceholder: "Hangi Claude hesabına geçilsin? Pencere yeniden yüklenir, konuşmalar o hesapla devam eder.",
    pickPlaceholderCopies: "Hangi Claude hesabına geçilsin? Pencere yeniden yüklenir.",
    pickNoLimits: "limit bilgisi yok",
    pickUsed: "%{0} dolu",
    pickBlocked: "%{0} dolu, limit doldu",
    pickNoEmail: "giriş yapılmamış",
    loginTip: "Tarayıcın başka bir Claude hesabında açıksa, açılan sekmeyi kapatıp terminaldeki bağlantıyı gizli pencerede aç.",
    addPrompt: "Eklenecek Claude hesabının e-posta adresi",
    addPlaceholder: "ornek@gmail.com",
    addInvalid: "Geçerli bir e-posta adresi yaz",
    statusTitle: "Claude hesapları",
    statusClick: "Tıkla ve hesap değiştir",
    statusNoData: "bilgi yok",
    statusBlocked: " (limit doldu)",
    switched: "Claude hesabı {0} olarak değiştirildi. Burada açık olan konuşmalar, bu pencere yeniden yüklenene kadar eski hesapta kalır, yeni açılanlar {0} hesabını kullanır. Yenileyince Claude'un burada arka planda çalıştırdığı işler durur.",
    switchedCopies: "Claude hesabı {0} olarak değiştirildi, yeni açılan konuşmalar bu hesabı kullanır. Burada açık olanlar, bu pencere yeniden yüklenene kadar eski hesapta kalır. Yenileyince Claude'un yeni sürümleri onlara yalnızca kopyasında devam eder, Claude'un burada arka planda çalıştırdığı işler de durur.",
    reloadNow: "Pencereyi yeniden yükle",
    staleTitle: "Hâlâ başka bir hesapla çalışıyor",
    staleText: "Bu konuşmalar başka bir hesapla çalışıyor, oradaki mesajlar o hesaba gider. Çoğu, geçişten sonra yeniden yüklenmemiş pencerelerdedir.",
    staleHow: "Yeni hesaba almak için o pencereyi yeniden yükle (altta yazan arka plan işleri de durur) ya da işleri bitince buradan durdur.",
    staleNoJobs: "arka plan işi yok",
    stopBtn: "Durdur",
    stopNow: "Şimdi durdur",
    stopWhenDone: "İşler bitince durdur",
    stopScheduled: "İşler bitince duracak",
    scheduled: "Zamanlandı. Şu işler bitince kendiliğinden duracak: {0}.",
    stopConfirm: "{0} klasöründeki Claude konuşması durdurulsun mu? {1} hesabıyla çalışıyor.",
    stopConfirmJobs: "Bunlar da durur: {0}.",
    stopped: "Durduruldu. O sekmeye yazacağın sonraki mesaj {0} hesabıyla devam eder.",
    stoppedOnly: "Durduruldu.",
    stopFailed: "Durdurulamadı: {0}",
    staleNotice: "Bu klasördeki {0} Claude konuşması hâlâ {1} hesabıyla çalışıyor. Oradaki yeni mesajlar o hesaba gider.",
    show: "Göster",
    languageLabel: "Dil",
  },
};

// Read on every use, so a change from the panel's language switch applies at once.
function lang() {
  const chosen = vscode.workspace.getConfiguration("claudeAccounts").get("language");
  if (chosen === "tr" || chosen === "en") return chosen;
  return (vscode.env.language || "en").toLowerCase().startsWith("tr") ? "tr" : "en";
}
function locale() {
  return lang() === "tr" ? "tr-TR" : "en-US";
}

function t(key, ...args) {
  const s = STRINGS[lang()][key] ?? STRINGS.en[key] ?? key;
  return s.replace(/\{(\d)\}/g, (_, i) => String(args[Number(i)] ?? ""));
}

// --------------------------------------------------------------- state ---

let state = { data: null, sessions: [], lastJson: null, refreshing: false, switching: null, error: null };
let view = null;
let statusItem = null;
let pollTimer = null;
let refreshTimer = null;
const timers = [];
let settled = false; // the Claude processes from before this window's start have ended by now
let switchingHere = false; // this window changed the account and is about to reload

function later(ms, run) {
  timers.push(setTimeout(run, ms));
}

// A Claude process takes some seconds to end, after a reload as well as after a stop.
const ENDING_MS = 15000;

// ------------------------------------------------------------------ cli ---

function cliPath() {
  const p = vscode.workspace.getConfiguration("claudeAccounts").get("cliPath") || "~/.local/bin/claude-account";
  return p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p;
}

function runCli(args, timeoutMs = 30000) {
  // VS Code started from the Dock has a short PATH: make sure claude and python3 are found.
  const extra = [path.join(os.homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
  const env = { ...process.env, PATH: [...extra, process.env.PATH || ""].join(path.delimiter) };
  return new Promise((resolve, reject) => {
    cp.execFile(cliPath(), args, { env, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        if (err.code === "ENOENT") return reject(Object.assign(new Error(t("cliMissing", cliPath())), { missing: true }));
        // Keep only the last meaningful line: never a traceback in the UI.
        const lines = (stderr || err.message).trim().split("\n").filter(Boolean);
        reject(new Error((lines[lines.length - 1] || err.message).replace(/^error:\s*/, "")));
      } else {
        resolve(stdout);
      }
    });
  });
}

let loads = 0;
let shownLoad = 0;

async function loadData() {
  const load = ++loads;
  let out, data, error;
  let sessionsOut = "";
  let sessions = [];
  try {
    out = await runCli(["json"]);
    data = JSON.parse(out);
    try {
      sessionsOut = await runCli(["sessions", "--json"]);
      sessions = JSON.parse(sessionsOut).sessions;
    } catch (_) { /* optional */ }
  } catch (e) {
    error = { message: e.message, missing: !!e.missing };
  }
  if (load < shownLoad) return; // a later one was faster: this one is out of date
  shownLoad = load;
  if (error) {
    state.error = error;
  } else {
    // Re-render only when something changed, so focus and scroll stay put.
    if (out + sessionsOut === state.lastJson && !state.error) return;
    Object.assign(state, { data, sessions, lastJson: out + sessionsOut, error: null });
  }
  render();
}

// force: the person asked for it. Automatic refreshes skip accounts fetched in
// the last 90 seconds, and the CLI makes concurrent windows share one run.
async function refreshUsage(force = false) {
  if (state.refreshing) return;
  state.refreshing = true;
  render();
  try {
    await runCli(force ? ["refresh", "--force"] : ["refresh"], 300000);
  } catch (e) {
    vscode.window.showWarningMessage(t("refreshFailed", e.message));
  } finally {
    state.refreshing = false;
    state.lastJson = null; // force a render so the "updated" line moves on
    await loadData();
  }
}

// --------------------------------------------------------------- model ---

function emailOf(acc) {
  return acc.name === "default" ? acc.email || "default" : acc.name;
}

function alias(acc) {
  const aliases = vscode.workspace.getConfiguration("claudeAccounts").get("aliases") || {};
  const email = emailOf(acc);
  if (aliases[email]) return aliases[email];
  const short = domainName(email);
  // Two accounts at one provider: only the whole address tells them apart.
  const taken = ((state.data && state.data.accounts) || []).some((other) => {
    const address = emailOf(other);
    return address !== email && (aliases[address] || domainName(address)) === short;
  });
  return taken ? email : short;
}

function domainName(email) {
  const at = email.indexOf("@");
  if (at < 0) return email;
  // std.example.edu.tr -> example, gmail.com -> gmail
  const generic = new Set(["com", "net", "org", "edu", "gov", "co", "ac", "io", "tr", "uk", "de", "us", "info", "biz"]);
  const parts = email.slice(at + 1).split(".");
  while (parts.length > 1 && generic.has(parts[parts.length - 1])) parts.pop();
  return parts[parts.length - 1] || email;
}

function limitLabel(l) {
  if (l.group === "session" || /five_hour|session/.test(l.kind || "")) return t("lim5h");
  if (l.kind === "weekly_all") return t("limWeeklyAll");
  if (l.kind === "weekly_scoped") return t("limWeeklyModel", l.model || "model");
  if (l.group === "weekly") return t("limWeekly");
  return l.kind || t("limGeneric");
}

// How full an account is: the highest limit that blocks every model.
function fullness(acc) {
  const limits = (acc.usage && acc.usage.limits) || [];
  const blocking = limits.filter((l) => l.kind !== "weekly_scoped");
  const pool = blocking.length ? blocking : limits;
  if (!pool.length) return null;
  return Math.max(...pool.map((l) => Number(l.percent) || 0));
}

function isBlocked(acc) {
  const f = fullness(acc);
  return f !== null && f >= 100;
}

function usable(acc) {
  return acc.signedIn && !acc.mismatch && !isBlocked(acc);
}

function recommended(data) {
  if (!data) return null;
  const current = data.accounts.find((a) => a.isCurrent);
  if (current && (fullness(current) ?? 0) < 80 && !current.mismatch) return null;
  const options = data.accounts
    .filter((a) => !a.isCurrent && usable(a) && fullness(a) !== null)
    .sort((a, b) => fullness(a) - fullness(b));
  return options.length ? options[0].name : null;
}

function rel(ms) {
  const m = Math.round(Math.abs(ms) / 60000);
  if (m < 1) return t("aMoment");
  if (m < 60) return t("unitMin", m);
  const h = Math.floor(m / 60);
  if (h < 24) return [t("unitH", h), m % 60 ? t("unitMin", m % 60) : ""].filter(Boolean).join(" ");
  const d = Math.floor(h / 24);
  return [t("unitD", d), h % 24 ? t("unitH", h % 24) : ""].filter(Boolean).join(" ");
}

function resetText(iso) {
  if (!iso) return "";
  const when = new Date(iso);
  if (isNaN(when)) return "";
  const fmt = new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(when);
  const diff = when - Date.now();
  return diff > 0 ? t("resetsIn", rel(diff), fmt) : t("wasReset", fmt);
}

// ------------------------------------------------------------- setting ---

function claudeEnv() {
  const env = vscode.workspace.getConfiguration("claudeCode").get("environmentVariables") || [];
  // Claude's extension takes a list, and an object of names and values as well.
  return Array.isArray(env) ? env : Object.entries(env).map(([name, value]) => ({ name, value: String(value ?? "") }));
}

function continuesConversations() {
  return vscode.workspace.getConfiguration("claudeAccounts").get("continueConversations") !== false;
}

// What the setting gives to the Claude processes that start from now on.
function claudeSetup() {
  const env = claudeEnv();
  const dir = env.find((e) => e && e.name === ENV_NAME);
  return { dir: dir ? dir.value : "", continues: env.some((e) => e && e.name === CONTINUE_ENV) };
}

// dir: the account's folder, "" for the default account. Other variables stay as they are.
function saveClaudeEnv(dir) {
  const env = claudeEnv().filter((e) => e && e.name !== ENV_NAME && e.name !== CONTINUE_ENV);
  if (dir) env.push({ name: ENV_NAME, value: dir });
  // For the default account too: conversations started on another one continue there.
  if (continuesConversations()) env.push({ name: CONTINUE_ENV, value: "1" });
  return vscode.workspace.getConfiguration("claudeCode").update("environmentVariables", env, vscode.ConfigurationTarget.Global);
}

// Every switch saves the variable. This is for people who last switched with an
// older version, and for a change of claudeAccounts.continueConversations.
async function applyContinueSetting(justChanged = false) {
  // In a remote window the setting belongs to the remote machine, which does not have these accounts.
  if (vscode.env.remoteName) return;
  const wanted = continuesConversations();
  if (claudeSetup().continues === wanted) return;
  if (wanted && !(state.data && state.data.accounts.length > 1)) return; // no other account to continue from
  try {
    await saveClaudeEnv(claudeSetup().dir);
  } catch (e) {
    // For example settings.json is open with unsaved changes. The next start tries again.
    if (!justChanged) return;
    await new Promise((resolve) => setTimeout(resolve, 1000)); // another window may be saving it right now
    if (claudeSetup().continues !== continuesConversations()) vscode.window.showErrorMessage(t("saveFailed", e.message));
  }
}

let startedWith = null; // what this window's Claude processes were started with
let lastSetup = null;

async function reloadIf(answer) {
  if (await answer) vscode.commands.executeCommand("workbench.action.reloadWindow");
}

// The account in the setting has changed, and this window goes on without a reload.
async function reportSwitch() {
  const { dir } = claudeSetup();
  // Back on the account this window started with: only a conversation opened here in
  // between is on another one. Look when those of a window that reloads have ended.
  const back = dir === startedWith.dir;
  if (back) staleNoticeShown = false;
  later(ENDING_MS, async () => {
    await loadData();
    if (back) noticeStaleHere();
  });
  state.lastJson = null;
  await loadData();
  if (back || claudeSetup().dir !== dir) return; // changed once more: that change reports itself
  const text = t(continuesConversations() ? "switched" : "switchedCopies", aliasOfName(dir ? path.basename(dir) : "default"));
  reloadIf(vscode.window.showWarningMessage(text, t("reloadNow")));
}

// Every VS Code window shares the setting, and running Claude processes keep
// what they were started with. So say in each window when a reload is needed.
async function onClaudeEnvChanged() {
  const before = lastSetup;
  lastSetup = claudeSetup();
  if (lastSetup.dir !== before.dir) {
    await reportSwitch();
  } else if (lastSetup.continues !== before.continues) {
    reloadIf(vscode.window.showInformationMessage(t(lastSetup.continues ? "continueReady" : "continueOff"), t("reloadNow")));
  }
}

// -------------------------------------------------------------- switch ---

async function switchTo(name) {
  const data = state.data;
  if (!data || state.switching) return;
  const acc = data.accounts.find((a) => a.name === name);
  if (!acc || acc.isCurrent) return;
  if (!acc.signedIn || acc.mismatch) {
    const msg = acc.mismatch ? t("wrongAccount", name, acc.email) : t("notSignedIn", name);
    const pick = await vscode.window.showWarningMessage(msg, t("signIn"));
    if (pick) openLoginTerminal(name, false);
    return;
  }
  if (vscode.workspace.getConfiguration("claudeAccounts").get("confirmBeforeSwitch")) {
    const question = t("confirmSwitch", alias(acc)) + (continuesConversations() ? ` ${t("confirmMessages")}` : "");
    const ok = await vscode.window.showInformationMessage(question, { modal: true }, t("confirmBtn"));
    if (!ok) return;
  }

  state.switching = name;
  render();
  try {
    await runCli(["use", name, "--no-vscode"]);
    switchingHere = true;
    await saveClaudeEnv(name === "default" ? "" : path.join(ACCOUNTS_ROOT, name));
    await vscode.commands.executeCommand("workbench.action.reloadWindow");
    // Still here after some seconds: the reload was cancelled, for example because of unsaved files.
    later(10000, async () => {
      switchingHere = false;
      lastSetup = claudeSetup();
      await reportSwitch();
      state.switching = null;
      render();
    });
  } catch (e) {
    switchingHere = false;
    state.switching = null;
    render();
    vscode.window.showErrorMessage(t("switchFailed", e.message));
  }
}

function aliasOfName(name) {
  const acc = state.data && state.data.accounts.find((a) => a.name === name);
  return acc ? alias(acc) : name;
}

const stopped = new Set(); // told to end just now

function staleSessions() {
  const cur = state.data && state.data.current;
  return (state.sessions || []).filter((s) => cur && s.account !== cur && !stopped.has(s.pid));
}

function folderName(cwd) {
  return cwd ? path.basename(cwd) || cwd : "?";
}

async function stopSession(pid) {
  const s = (state.sessions || []).find((x) => x.pid === pid);
  if (!s) return;
  const detail = s.jobs.length ? t("stopConfirmJobs", s.jobs.join(", ")) : t("staleNoJobs");
  // With jobs running, the safe default is to wait for them.
  const buttons = s.jobs.length ? [t("stopWhenDone"), t("stopNow")] : [t("stopBtn")];
  const pick = await vscode.window.showWarningMessage(
    t("stopConfirm", folderName(s.cwd), aliasOfName(s.account)), { modal: true, detail }, ...buttons);
  if (!pick) return;
  try {
    if (pick === t("stopWhenDone")) {
      await runCli(["stop", String(pid), "--when-done"]);
      vscode.window.showInformationMessage(t("scheduled", s.jobs.join(", ")));
    } else {
      await runCli(["stop", String(pid)]);
      stopped.add(pid);
      later(ENDING_MS, () => { stopped.delete(pid); state.lastJson = null; loadData(); }); // still there? then list it again
      const cur = state.data && state.data.accounts.find((a) => a.isCurrent);
      vscode.window.showInformationMessage(continuesConversations() ? t("stopped", cur ? alias(cur) : "?") : t("stoppedOnly"));
    }
  } catch (e) {
    vscode.window.showErrorMessage(t("stopFailed", e.message));
  }
  state.lastJson = null;
  await loadData();
}

// Once after the start, and after a switch away and back: point out conversations
// in this window's folders that run as another account.
let staleNoticeShown = false;
async function noticeStaleHere() {
  if (staleNoticeShown || !state.data || state.error) return;
  if (claudeSetup().dir !== startedWith.dir) return; // reportSwitch() has said it for all of them
  // The same letters can be written in two ways ("ü", or "u" and two dots): compare one of them.
  const folders = (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath.normalize());
  const here = staleSessions().filter((s) => {
    const cwd = (s.cwd || "").normalize();
    return folders.some((f) => cwd === f || cwd.startsWith(f + path.sep));
  });
  if (!here.length) return;
  staleNoticeShown = true;
  const accounts = [...new Set(here.map((s) => aliasOfName(s.account)))].join(", ");
  const pick = await vscode.window.showWarningMessage(t("staleNotice", here.length, accounts), t("show"));
  if (pick) vscode.commands.executeCommand("claudeAccounts.view.focus");
}

async function switchNext() {
  if (!state.data) await loadData();
  const list = (state.data && state.data.accounts) || [];
  if (list.length < 2) return;
  const i = list.findIndex((a) => a.isCurrent);
  // Prefer the next account that still has room; fall back to plain rotation.
  for (let k = 1; k < list.length; k++) {
    const cand = list[(i + k) % list.length];
    if (usable(cand)) return switchTo(cand.name);
  }
  return switchTo(list[(i + 1) % list.length].name);
}

async function quickPick() {
  if (!state.data) await loadData();
  if (!state.data) return;
  const items = state.data.accounts.map((a) => {
    const f = fullness(a);
    let detail = f === null ? t("pickNoLimits") : isBlocked(a) ? t("pickBlocked", f) : t("pickUsed", f);
    if (a.mismatch) detail = `${t("tagMismatch")}: ${a.email}`;
    return {
      label: `${a.isCurrent ? "$(check)" : a.mismatch ? "$(warning)" : "$(account)"} ${alias(a)}`,
      description: a.name === "default" ? a.email || "" : a.name,
      detail,
      name: a.name,
    };
  });
  const pick = await vscode.window.showQuickPick(items, { placeHolder: t(continuesConversations() ? "pickPlaceholder" : "pickPlaceholderCopies") });
  if (pick) switchTo(pick.name);
}

function openLoginTerminal(name, isNew) {
  const cli = cliPath();
  const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
  const term = vscode.window.createTerminal({ name: TERMINAL_NAME });
  term.show();
  term.sendText(isNew ? `${q(cli)} add ${q(name)} && ${q(cli)} login ${q(name)}` : `${q(cli)} login ${q(name)}`);
  vscode.window.showInformationMessage(t("loginTip"));
}

async function addAccount() {
  const email = await vscode.window.showInputBox({
    prompt: t("addPrompt"),
    placeHolder: t("addPlaceholder"),
    validateInput: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? null : t("addInvalid")),
  });
  if (email) openLoginTerminal(email.trim(), true);
}

// ---------------------------------------------------------------- view ---

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function cardHtml(acc, recName) {
  const f = fullness(acc);
  const blocked = isBlocked(acc);
  const limits = (acc.usage && acc.usage.limits) || [];
  const tags = [];
  if (acc.isCurrent) tags.push(`<span class="tag tag-current">${t("tagCurrent")}</span>`);
  if (acc.mismatch) tags.push(`<span class="tag tag-blocked">${t("tagMismatch")}</span>`);
  else if (blocked) tags.push(`<span class="tag tag-blocked">${t("tagBlocked")}</span>`);
  if (acc.name === recName) tags.push(`<span class="tag tag-rec">${t("tagRec")}</span>`);
  if (!acc.signedIn) tags.push(`<span class="tag">${t("tagNoLogin")}</span>`);
  if (state.switching === acc.name) tags.push(`<span class="tag tag-rec">${t("tagSwitching")}</span>`);

  const bars = limits.length
    ? limits.map((l) => {
        const p = Math.max(0, Math.min(100, Number(l.percent) || 0));
        const sev = p >= 100 || l.severity === "critical" ? "crit" : p >= 75 || l.severity === "warning" ? "warn" : "ok";
        const label = esc(limitLabel(l));
        return `<div class="limit">
          <div class="limit-row"><span>${label}</span><span class="pct">${t("pct", p)}</span></div>
          <div class="bar" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100" aria-label="${label}"><div class="fill ${sev}" style="width:${p}%"></div></div>
          <div class="reset" data-reset="${esc(l.resetsAt || "")}">${esc(resetText(l.resetsAt))}</div>
        </div>`;
      }).join("")
    : `<div class="muted">${t("noLimits")}</div>`;

  const email = acc.name === "default" ? acc.email || "default" : acc.name;
  const title = acc.isCurrent ? t("inUseTitle") : t("switchTitle", alias(acc));
  return `<button class="card ${acc.isCurrent ? "current" : ""} ${blocked || acc.mismatch ? "blocked" : ""}"
      data-name="${esc(acc.name)}" ${acc.isCurrent || state.switching ? "disabled" : ""} title="${esc(title)}">
    <div class="head">
      <div class="avatar" aria-hidden="true">${esc(alias(acc)[0] || "?")}</div>
      <div class="who">
        <div class="alias">${esc(alias(acc))}</div>
        <div class="email">${esc(email)}${acc.plan ? ` · ${esc(acc.plan)}` : ""}</div>
      </div>
      ${f !== null && !acc.mismatch ? `<div class="big ${blocked ? "crit" : ""}">${t("pct", f)}</div>` : ""}
    </div>
    ${tags.length ? `<div class="tags">${tags.join("")}</div>` : ""}
    ${acc.mismatch
      ? `<div class="warn-box">${esc(t("mismatchText", acc.email, acc.name))}</div>`
      : `<div class="limits">${bars}</div>`}
    ${acc.isCurrent ? "" : `<div class="cta">${acc.mismatch || !acc.signedIn ? t("signIn") : t("switchCta")}</div>`}
  </button>`;
}

function staleHtml() {
  const stale = staleSessions();
  if (!stale.length || !settled) return "";
  const rows = stale.map((s) => `<div class="stale-row">
      <div class="stale-info"><div class="stale-where">${esc(folderName(s.cwd))} · ${esc(aliasOfName(s.account))}</div>
      <div class="stale-jobs">${esc(s.jobs.length ? s.jobs.join(", ") : t("staleNoJobs"))}</div></div>
      ${s.stopScheduled
        ? `<span class="scheduled">${t("stopScheduled")}</span>`
        : `<button class="stop" data-pid="${s.pid}">${t("stopBtn")}</button>`}
    </div>`).join("");
  return `<div class="warn-box stale"><div class="stale-title">${t("staleTitle")}</div>
    <div class="stale-text">${t("staleText")}${continuesConversations() ? ` ${t("staleHow")}` : ""}</div>${rows}</div>`;
}

function html() {
  const nonce = crypto.randomBytes(16).toString("base64");
  const data = state.data;
  let body;
  if (state.error && !data) {
    body = `<div class="empty"><p>${esc(state.error.message)}</p>${state.error.missing ? `<p class="muted">${t("cliHint")}</p>` : ""}
      <button class="link" id="refresh">${t("refresh")}</button></div>`;
  } else if (!data) {
    body = `<div class="empty muted">${t("loading")}</div>`;
  } else {
    const rec = recommended(data);
    const newest = Math.max(0, ...data.accounts.map((a) => (a.usage && a.usage.fetchedAt) || 0));
    const updated = newest ? t("updated", t("ago", rel(Date.now() - newest))) : t("notYet");
    body = `
      <div class="toolbar">
        <span class="muted" ${state.refreshing ? "" : `data-fetched="${newest}"`}>${state.refreshing ? t("refreshing") : esc(updated)}</span>
        <button class="link" id="refresh" ${state.refreshing ? "disabled" : ""}>${t("refresh")}</button>
      </div>
      ${state.error ? `<div class="warn-box">${esc(state.error.message)}</div>` : ""}
      ${staleHtml()}
      ${data.accounts.map((a) => cardHtml(a, rec)).join("")}
      <button class="add" id="add">${t("add")}</button>
      <p class="hint muted">${t(continuesConversations() ? "hint" : "hintCopies")}</p>
      <div class="lang" role="group" aria-label="${t("languageLabel")}">
        <span class="muted">${t("languageLabel")}:</span>
        <button class="link lang-btn" data-lang="tr" aria-pressed="${lang() === "tr"}">Türkçe</button>
        <span class="muted" aria-hidden="true">·</span>
        <button class="link lang-btn" data-lang="en" aria-pressed="${lang() === "en"}">English</button>
      </div>`;
  }

  return `<!doctype html><html lang="${lang()}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { --radius: 8px; }
  body { padding: 8px 10px 16px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
  .muted { color: var(--vscode-descriptionForeground); }
  .toolbar { display: flex; justify-content: space-between; align-items: center; margin: 2px 2px 10px; font-size: 0.92em; }
  button { font: inherit; color: inherit; }
  .link { background: none; border: none; color: var(--vscode-textLink-foreground); cursor: pointer; padding: 2px 4px; border-radius: 4px; }
  .link:hover { text-decoration: underline; }
  .link:disabled { opacity: .5; cursor: default; text-decoration: none; }
  .card { display: block; width: 100%; text-align: left; margin: 0 0 10px; padding: 12px; cursor: pointer;
    background: var(--vscode-sideBar-background, transparent); border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border));
    border-radius: var(--radius); transition: border-color .12s ease, background-color .12s ease, transform .12s ease; }
  .card:not(:disabled):hover { border-color: var(--vscode-focusBorder); background: var(--vscode-list-hoverBackground); }
  .card:not(:disabled):active { transform: scale(.99); }
  .card:focus-visible, .link:focus-visible, .add:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .card:disabled { cursor: default; }
  .card.current { border-color: var(--vscode-focusBorder); box-shadow: inset 3px 0 0 var(--vscode-focusBorder); }
  .card.blocked:not(.current) .head, .card.blocked:not(.current) .limits { opacity: .7; }
  .head { display: flex; align-items: center; gap: 10px; }
  .avatar { flex: none; width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; font-weight: 600;
    background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .who { flex: 1; min-width: 0; }
  .alias { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .email { font-size: .88em; color: var(--vscode-descriptionForeground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .big { font-variant-numeric: tabular-nums; font-weight: 600; font-size: 1.15em; }
  .big.crit { color: var(--vscode-errorForeground); }
  .tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 8px; }
  .tag { font-size: .8em; padding: 1px 7px; border-radius: 10px; border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); color: var(--vscode-descriptionForeground); }
  .tag-current { border-color: var(--vscode-focusBorder); color: var(--vscode-foreground); }
  .tag-blocked { border-color: var(--vscode-errorForeground); color: var(--vscode-errorForeground); }
  .tag-rec { border-color: var(--vscode-charts-green, #3fb950); color: var(--vscode-charts-green, #3fb950); }
  .warn-box { margin-top: 10px; padding: 8px 10px; border-radius: 6px; font-size: .9em; line-height: 1.4;
    border: 1px solid var(--vscode-inputValidation-warningBorder, var(--vscode-errorForeground));
    background: var(--vscode-inputValidation-warningBackground, transparent); }
  .toolbar + .warn-box, .warn-box.stale { margin: 0 0 10px; }
  .stale-title { font-weight: 600; margin-bottom: 4px; }
  .stale-text { font-size: .92em; color: var(--vscode-descriptionForeground); margin-bottom: 6px; }
  .stale-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-top: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); }
  .stale-info { flex: 1; min-width: 0; }
  .stale-where { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .stale-jobs { font-size: .85em; color: var(--vscode-descriptionForeground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .stop { flex: none; cursor: pointer; padding: 3px 10px; border-radius: 4px; border: 1px solid var(--vscode-button-border, transparent);
    background: var(--vscode-button-secondaryBackground, #3a3d41); color: var(--vscode-button-secondaryForeground, #fff); }
  .stop:hover { background: var(--vscode-button-secondaryHoverBackground, #45494e); }
  .scheduled { flex: none; font-size: .82em; color: var(--vscode-descriptionForeground); max-width: 45%; text-align: right; }
  .stop:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .limits { margin-top: 10px; display: grid; gap: 9px; }
  .limit-row { display: flex; justify-content: space-between; font-size: .9em; }
  .pct { font-variant-numeric: tabular-nums; }
  .bar { height: 5px; margin-top: 4px; border-radius: 3px; background: color-mix(in srgb, var(--vscode-foreground) 12%, transparent); overflow: hidden; }
  .fill { height: 100%; border-radius: 3px; }
  .fill.ok { background: var(--vscode-charts-green, #3fb950); }
  .fill.warn { background: var(--vscode-charts-yellow, #d29922); }
  .fill.crit { background: var(--vscode-charts-red, #f85149); }
  .reset { margin-top: 3px; font-size: .8em; color: var(--vscode-descriptionForeground); }
  .cta { margin-top: 10px; font-size: .88em; color: var(--vscode-textLink-foreground); }
  .card:disabled .cta { display: none; }
  .add { width: 100%; padding: 8px; border-radius: var(--radius); cursor: pointer; background: none;
    border: 1px dashed var(--vscode-widget-border, var(--vscode-panel-border)); color: var(--vscode-descriptionForeground); }
  .add:hover { color: var(--vscode-foreground); border-color: var(--vscode-focusBorder); }
  .hint { font-size: .82em; margin: 12px 2px 0; line-height: 1.45; }
  .lang { display: flex; align-items: center; gap: 4px; margin: 10px 2px 0; font-size: .85em; }
  .lang-btn { padding: 1px 3px; }
  .lang-btn[aria-pressed="true"] { color: var(--vscode-foreground); font-weight: 600; cursor: default; text-decoration: none; }
  .empty { padding: 12px 4px; line-height: 1.45; overflow-wrap: anywhere; }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
</style></head><body>${body}
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  // Keep "updated 3 min ago" and "resets in 2 h" current between renders.
  const S = ${JSON.stringify(Object.fromEntries(["updated", "ago", "notYet", "resetsIn", "wasReset", "unitMin", "unitH", "unitD", "aMoment"].map((k) => [k, t(k, "{0}", "{1}")])))};
  const LOCALE = ${JSON.stringify(locale())};
  // No regex here: this script sits in a template literal, which drops backslashes.
  const fill = (s, ...a) => a.reduce((acc, v, i) => acc.split("{" + i + "}").join(String(v)), s);
  function rel(ms) {
    const m = Math.round(Math.abs(ms) / 60000);
    if (m < 1) return S.aMoment;
    if (m < 60) return fill(S.unitMin, m);
    const h = Math.floor(m / 60);
    if (h < 24) return [fill(S.unitH, h), m % 60 ? fill(S.unitMin, m % 60) : ""].filter(Boolean).join(" ");
    const d = Math.floor(h / 24);
    return [fill(S.unitD, d), h % 24 ? fill(S.unitH, h % 24) : ""].filter(Boolean).join(" ");
  }
  function tick() {
    document.querySelectorAll("[data-fetched]").forEach((el) => {
      const ms = Number(el.dataset.fetched);
      el.textContent = ms ? fill(S.updated, fill(S.ago, rel(Date.now() - ms))) : S.notYet;
    });
    document.querySelectorAll("[data-reset]").forEach((el) => {
      const when = new Date(el.dataset.reset);
      if (!el.dataset.reset || isNaN(when)) return;
      const f = new Intl.DateTimeFormat(LOCALE || undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(when);
      const diff = when - Date.now();
      el.textContent = diff > 0 ? fill(S.resetsIn, rel(diff), f) : fill(S.wasReset, f);
    });
  }
  setInterval(tick, 30000);
  document.querySelectorAll(".card").forEach((el) => el.addEventListener("click", () => {
    if (!el.disabled) vscode.postMessage({ type: "switch", name: el.dataset.name });
  }));
  const r = document.getElementById("refresh"); if (r) r.addEventListener("click", () => vscode.postMessage({ type: "refresh" }));
  const a = document.getElementById("add"); if (a) a.addEventListener("click", () => vscode.postMessage({ type: "add" }));
  document.querySelectorAll(".lang-btn").forEach((el) => el.addEventListener("click", () => {
    if (el.getAttribute("aria-pressed") !== "true") vscode.postMessage({ type: "lang", value: el.dataset.lang });
  }));
  document.querySelectorAll(".stop").forEach((el) => el.addEventListener("click", () => vscode.postMessage({ type: "stop", pid: Number(el.dataset.pid) })));
</script></body></html>`;
}

function render() {
  if (view) view.webview.html = html();
  updateStatus();
}

function updateStatus() {
  if (!statusItem) return;
  const data = state.data;
  const cur = data && data.accounts.find((a) => a.isCurrent);
  if (!cur) {
    statusItem.text = "$(account) Claude";
    statusItem.tooltip = t("statusTitle");
    statusItem.backgroundColor = undefined;
  } else {
    const f = fullness(cur);
    statusItem.text = `$(${cur.mismatch ? "warning" : "account"}) ${alias(cur)}${f !== null ? ` ${t("pct", f)}` : ""}`;
    const md = new vscode.MarkdownString(undefined, true);
    md.appendMarkdown(`**${t("statusTitle")}**\n\n`);
    for (const a of data.accounts) {
      const af = fullness(a);
      const usage = a.mismatch ? t("tagMismatch") : af === null ? t("statusNoData") : t("pct", af) + (isBlocked(a) ? t("statusBlocked") : "");
      md.appendMarkdown(`${a.isCurrent ? "$(check)" : "$(blank)"} ${alias(a)}: ${usage}\n\n`);
    }
    md.appendMarkdown(t("statusClick"));
    statusItem.tooltip = md;
    statusItem.backgroundColor = isBlocked(cur) || cur.mismatch ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined;
  }
  statusItem.show();
}

class AccountsView {
  resolveWebviewView(webviewView) {
    view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.onDidReceiveMessage((msg) => {
      if (msg.type === "switch") switchTo(msg.name);
      else if (msg.type === "refresh") (state.data ? refreshUsage(true) : loadData());
      else if (msg.type === "add") addAccount();
      else if (msg.type === "stop") stopSession(msg.pid);
      else if (msg.type === "lang") vscode.workspace.getConfiguration("claudeAccounts")
        .update("language", msg.value, vscode.ConfigurationTarget.Global);
    });
    webviewView.onDidChangeVisibility(() => { if (webviewView.visible) { state.lastJson = null; loadData(); } });
    webviewView.onDidDispose(() => { view = null; });
    render();
    loadData();
  }
}

function scheduleRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
  const minutes = vscode.workspace.getConfiguration("claudeAccounts").get("refreshMinutes");
  if (minutes > 0) refreshTimer = setInterval(() => refreshUsage(false), Math.max(5, minutes) * 60000);
}

function activate(context) {
  startedWith = lastSetup = claudeSetup();
  statusItem = vscode.window.createStatusBarItem("claudeAccounts.status", vscode.StatusBarAlignment.Right, 100);
  statusItem.name = t("statusTitle");
  statusItem.command = "claudeAccounts.switch";
  context.subscriptions.push(
    statusItem,
    vscode.window.registerWebviewViewProvider("claudeAccounts.view", new AccountsView()),
    vscode.commands.registerCommand("claudeAccounts.switch", quickPick),
    vscode.commands.registerCommand("claudeAccounts.next", switchNext),
    vscode.commands.registerCommand("claudeAccounts.refresh", () => refreshUsage(true)),
    vscode.commands.registerCommand("claudeAccounts.add", addAccount),
    vscode.window.onDidCloseTerminal((term) => { if (term.name === TERMINAL_NAME) { state.lastJson = null; loadData(); } }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("claudeCode.environmentVariables") && !switchingHere) onClaudeEnvChanged();
      if (e.affectsConfiguration("claudeAccounts.refreshMinutes")) scheduleRefresh();
      if (e.affectsConfiguration("claudeAccounts.continueConversations")) applyContinueSetting(true);
      if (["aliases", "language", "continueConversations"].some((k) => e.affectsConfiguration(`claudeAccounts.${k}`))) {
        if (statusItem) statusItem.name = t("statusTitle");
        render();
      }
    }),
    { dispose: () => { clearInterval(pollTimer); clearInterval(refreshTimer); timers.forEach((timer) => clearTimeout(timer)); } }
  );
  updateStatus();
  loadData().then(() => applyContinueSetting());
  // Show and report only the conversations that are left once the reload has settled.
  later(ENDING_MS, async () => {
    settled = true;
    state.lastJson = null;
    await loadData();
    noticeStaleHere();
  });
  pollTimer = setInterval(loadData, POLL_MS);
  scheduleRefresh();
  // One fetch after start, so the limits are current after a switch. Late
  // enough that the Claude session this window starts has settled first.
  later(45000, () => refreshUsage(false));
}

function deactivate() {}

module.exports = { activate, deactivate };
