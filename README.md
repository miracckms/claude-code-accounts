# Claude Code accounts

Switch Claude Code between several claude.ai accounts in one click, see every account's usage limits side by side, and keep one shared session history. A small CLI plus a VS Code extension.

macOS (tested) and Linux · Python 3 standard library · no dependencies · MIT · unofficial, not affiliated with Anthropic

<img src="docs/panel.png" alt="The Claude accounts panel in VS Code: three accounts, each with its weekly limits, reset times, and a switch link" width="340">

## Why

Claude Code signs in to one account at a time. If you have more than one (work and personal, say) and one runs out, switching means `/logout`, `/login`, a browser round trip and sometimes an e-mail check, every time. Your sessions are still on disk, but nothing helps you pick the next account or see how much room each one has left.

## What it does

- **One click to switch.** A panel in the VS Code activity bar lists your accounts. Click one and the window reloads signed in as that account. No sign-in, no browser.
- **Limits at a glance.** Every account's weekly and 5-hour limits, how full they are and when they reset. The account with the most room left is marked "recommended" once the current one passes 80%.
- **The same conversations.** After a switch your conversations come back in the same tabs and continue where the last account ran out. Every account sees the same sessions, `CLAUDE.md`, skills, agents, plugins and settings.
- **Status bar.** The current account and how full it is, always visible. Click it to switch from a quick pick.
- **Conversations on the old account, made visible.** A conversation in a window that has not reloaded since the switch keeps its old account. The panel lists those with their background jobs, and stops one when you say so: right away, or once its jobs have finished.
- **Wrong-account guard.** If an account folder ends up signed in with a different address (an easy mistake in the browser), its card says so and offers to sign in again.
- **Turkish and English.** The panel follows VS Code's language, and a *Türkçe · English* switch at its bottom changes it on the spot.
- **Command line too.** `claude-account` does everything from a terminal, including `run` for a one-off session as another account.

## How it works

Claude Code supports a separate config directory per account through the `CLAUDE_CONFIG_DIR` environment variable, and keys its macOS Keychain entry to that directory, so each directory keeps its own login ([docs](https://code.claude.com/docs/en/authentication)).

```
~/.claude/                         your existing account, called "default"
~/.claude-accounts/
  work@example.com/                one folder per extra account
    .claude.json                   its own login state and usage cache
    cache/  sessions/  backups/    its own
    projects  -> ~/.claude/projects        everything else is a symlink
    CLAUDE.md -> ~/.claude/CLAUDE.md       back into ~/.claude, so all
    skills    -> ~/.claude/skills          accounts share one history
    ...
```

Switching sets one VS Code setting, `claudeCode.environmentVariables`, to point `CLAUDE_CONFIG_DIR` at that folder, then reloads the window.

Claude Code ties a conversation to the account that started it, and newer versions refuse to continue it as another one ("This session can't continue on your current sign-in"). The same setting therefore also gets `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1`, which is Claude Code's own way to allow it (see 2.1.339 in its [changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)). Two processes on one conversation would lose each other's messages, and Claude Code warns about that only within one account. So this tool also copies its notes on running sessions (`sessions/<pid>.json`, never the keys beside them) to your other accounts, at every switch and every minute while VS Code is open, and removes the copies when their process has ended. A conversation that was opened on another account less than a minute ago can still be missed.

Usage limits come from Claude Code itself: `claude-account refresh` runs `claude -p /usage` once per account, which asks the usage endpoint with that account's own login and caches the answer. No model is called.

**The tool never reads, copies or stores login credentials.** Signing in is done by Claude Code (`claude auth login`) in your browser. Every `claude` process the tool starts gets a clean environment: no inherited tokens, and no link to the Claude session that may have started it.

## Requirements

- macOS, or Linux (should work; tested mainly on macOS)
- Python 3 (on macOS: `xcode-select --install` if `python3` only offers to install tools)
- [Claude Code](https://code.claude.com/docs/en/setup) on your `PATH` as `claude`
- VS Code with the Claude Code extension, for the panel
- Best 2.1.339 or newer for both: older versions do not know the setting that lets a conversation continue on another account

## Install

```bash
git clone https://github.com/miracckms/claude-code-accounts.git
cd claude-code-accounts
./install.sh
```

The installer links `claude-account` into `~/.local/bin` (a symlink into the checkout, so `git pull` updates it) and installs the VS Code extension. It never uses `sudo`. Use `./install.sh --cli-only` to skip the extension.

To update, run `git pull` and then `./install.sh` again, which also updates the extension. Then reload VS Code.

Prefer to install the extension by hand? Download the `.vsix` from [Releases](https://github.com/miracckms/claude-code-accounts/releases) and use *Extensions > ... > Install from VSIX*. You still need the CLI from this repository.

## Add your accounts

Your current Claude Code login stays as `default`. For each extra account:

```bash
claude-account add work@example.com
claude-account login work@example.com
```

Or use **+ Add account** in the panel, which runs the same two commands in a VS Code terminal.

> **Sign in with the right account.** If your browser is already signed in to a different Claude account, the sign-in page approves that one without asking. Close the tab it opens and paste the link printed in the terminal into a private window instead. If it happens anyway, the panel and `claude-account list` flag the account as "wrong account"; run `login` again.

Then reload VS Code once (*Cmd/Ctrl+Shift+P > Developer: Reload Window*) and open **Claude accounts** in the activity bar.

## Use

| Where | What |
| --- | --- |
| Panel | Click a card to switch. **Refresh** fetches fresh limits for every account. |
| Status bar | Shows the current account and how full it is. Click to switch. |
| Command palette | *Claude accounts: Switch account*, *Switch to the next account with room*, *Refresh limits*, *Add account*. Bind "next" to a key for a one-key switch. |

### Command line

| Command | What it does |
| --- | --- |
| `claude-account list` | Accounts, who each is signed in as, and which one VS Code uses |
| `claude-account add <email>` | Create an account folder |
| `claude-account login <email>` | Sign that account in (browser) |
| `claude-account use <email\|default>` | Point VS Code at an account (then reload the window) |
| `claude-account next` | Point VS Code at the next account |
| `claude-account run <email\|default> [args]` | Run `claude` as that account, for example `claude-account run work@example.com -c` |
| `claude-account refresh [--force]` | Fetch usage for every signed-in account |
| `claude-account status` | Ask Claude Code who is signed in, per account |
| `claude-account json` | Everything above as JSON (what the extension reads) |
| `claude-account sessions` | Conversations running in VS Code: account, folder and background jobs. `!` marks those on another account than the one in use |
| `claude-account stop <pid> [--when-done]` | Stop one of those conversations, now or once its jobs have finished (only Claude processes are accepted) |
| `claude-account remove <email>` | Sign an account out and delete its folder (shared history stays) |

### Settings

| Setting | Default | |
| --- | --- | --- |
| `claudeAccounts.refreshMinutes` | `15` | How often to fetch fresh usage. `0` turns it off. |
| `claudeAccounts.confirmBeforeSwitch` | `false` | Ask before switching (switching reloads the window). |
| `claudeAccounts.continueConversations` | `true` | Continue conversations that another account started. When off, newer versions of Claude Code refuse them and offer a copy (see *Good to know* for its limits). Counts for conversations opened afterwards, so reload open windows once. Also applies to `claude-account run`. |
| `claudeAccounts.aliases` | `{}` | Short names, for example `{"me@gmail.com": "personal"}`. By default the name comes from the domain, or is the whole address when two accounts share one. |
| `claudeAccounts.cliPath` | `~/.local/bin/claude-account` | Where the CLI is. |
| `claudeAccounts.language` | `auto` | Panel language: `auto` follows VS Code's display language (Turkish for `tr`, English otherwise), or `tr` / `en`. The *Türkçe · English* switch at the bottom of the panel sets it and applies at once. |

## Good to know

- **Continuing a conversation sends its earlier messages with the new account,** including what Claude read from your files. If that account belongs to an organization, its admins may be able to read them. If you do not want that for a conversation, close its tab before you switch, and open it again only on the account it started on.
- **You can have Claude refuse instead:** set `claudeAccounts.continueConversations` to `false` and reload your open windows once. Claude then only offers to continue in a copy, which sends the earlier messages too. Do not rely on this alone for private conversations, because it is Claude Code that refuses, and not always: it began with 2.1.339 in terminals and 2.1.347 in VS Code, and 2.1.358 still did not refuse while VS Code's telemetry was turned off.
- **The first message after a switch uses more of the limit than usual.** The new account has to read the whole conversation once. Claude also cannot use its earlier thinking from another account, and says so once in the chat.
- **Switching reloads the window.** If Claude is in the middle of something there, it is cut off and picks the step up again after the reload, on the new account. A command that was cut off can therefore run twice. Background jobs that Claude started there, such as a dev server or a deploy, end. (Seen with Claude Code 2.1.358.)
- **A conversation in Claude's side bar** comes back after the reload only if it was active in the last 10 minutes. Otherwise open it from Claude's session history, and it continues there in the same way. Conversations in editor tabs always come back.
- **The account setting is shared by every VS Code window.** After you switch in one window, conversations already open in the others stay on the old account until those windows reload, and a notice there offers that. Conversations you open there from then on use the new account at once. The panel lists what is left under *Still running as another account*. If one has a job you want to keep, do not reload its window: pick *Stop when jobs are done*. It stops by itself once they finish, and your next message there goes to the new account. The tool never stops a conversation you did not ask it to.
- **The panel switches VS Code only.** In a terminal, a plain `claude` always uses the default account. Use `claude-account run <email>` there.
- **Refreshing limits costs a few seconds of CPU.** It starts Claude Code once per account. Several windows share one run, and data fetched in the last 90 seconds is not fetched again.
- **MCP servers follow the default account.** The `mcpServers` list in `~/.claude.json` is copied into the other accounts when you switch. Add MCP servers while on `default`.
- **Some things stay per account:** which folders you trusted, the usage cache, the login, and the files Claude Code keeps for itself (names that start with a dot, and locks). Everything else in `~/.claude` is shared.
- **`claude-account run` starts `claude` with a clean environment.** Variables starting with `CLAUDE` are not passed on. Put your own in the `env` block of `~/.claude/settings.json`, which every account shares.
- **The usage data and the shared folders are not an official interface.** The usage cache is an internal Claude Code file and sharing `~/.claude` through symlinks is not a documented setup. A Claude Code update could change either; the tool then shows "no limit data" rather than guessing.
- **Use only accounts that are yours,** and check [Anthropic's terms](https://www.anthropic.com/legal/consumer-terms) for how they apply to you.

## Troubleshooting

**An account shows "wrong account".** It was signed in with a different address. Run `claude-account login <email>` and use a private browser window.

**The panel says `claude-account` was not found.** Run `./install.sh` again, or set `claudeAccounts.cliPath`.

**I switched, but a conversation still says the limit is reached.** That message is usually from before the switch. Send your message again, and it goes to the new account. If it comes back in the window you switched in, the new account has reached a limit too: press **Refresh** and pick another one. In another window, the conversation may still run as the old account: see *Still running as another account* at the top of the panel, or `claude-account sessions`, and reload that window or stop the conversation.

**Claude says "This session can't continue on your current sign-in".** That conversation belongs to another account, and Claude was started without permission to continue it. Reload the window once and send your message again. If it comes back, check that `claudeAccounts.continueConversations` is on and that the extension is 0.6.0 or newer. To go back to the original account, click its card in the panel. Do not use Claude's own *Switch to original account* button: it signs that account in to the folder of the one in use.

**A terminal says "This session belongs to another account".** Start Claude with `claude-account run <email>` instead of `claude`. For your default account that is `claude-account run default`.

**Claude says "This session is still open somewhere else".** Another window, a terminal, or a process from before the reload still has that conversation. Close it there, then choose *Open here anyway*. If you cannot find it, `claude-account sessions` lists the ones in VS Code, and a leftover process usually ends by itself within about 10 minutes.

**Limits say "no limit data".** Press **Refresh**. An account that is not signed in has no data.

**`claude-account use` refuses because of comments.** Your VS Code `settings.json` has comments, which a rewrite would lose. Switch from the panel instead; it edits settings through VS Code.

## Uninstall

```bash
./install.sh --uninstall
```

This removes the command and the extension. Your account folders in `~/.claude-accounts` stay: sign each out with `claude-account remove <email>` first, or later with `CLAUDE_CONFIG_DIR=~/.claude-accounts/<email> claude auth logout`, then delete the folder. Your history in `~/.claude` is never touched.

## Development

```bash
python3 -m unittest discover -s tests -v      # CLI tests: throwaway HOME, stub claude
node --test tests/extension.test.js           # extension tests: stand-in for VS Code
python3 vscode-extension/build-vsix.py        # package the extension
```

The tests never touch your real accounts. They cover switching, continuing conversations across accounts, settings files with comments and trailing commas, the clean environment for child processes, concurrent refreshes, half-written config files and the wrong-account check.

## Related

Using the **Claude Desktop** app rather than VS Code? [claude-multi-account](https://github.com/EminBudak/claude-multi-account) runs several Desktop accounts side by side.

## License

MIT. See [LICENSE](LICENSE). Claude and Anthropic are trademarks of Anthropic.

---

## Türkçe

Claude Code'da birden fazla claude.ai hesabı arasında tek tıkla geçiş yapmanı sağlar. Her hesabın limitini yan yana görürsün, oturum geçmişin de bütün hesaplarda ortak kalır.

**Kurulum**

```bash
git clone https://github.com/miracckms/claude-code-accounts.git
cd claude-code-accounts
./install.sh
```

**Hesap ekleme** (şu anki girişin `default` olarak kalır):

```bash
claude-account add is@ornek.com
claude-account login is@ornek.com
```

Tarayıcın başka bir Claude hesabında açıksa, giriş sayfası hesap sormadan o hesabı onaylar. Açılan sekmeyi kapat ve terminalde yazan bağlantıyı gizli pencerede aç. Yanlış hesapla girilirse panel bunu "yanlış hesap" diye gösterir.

Sonra VS Code'da *Cmd+Shift+P > Developer: Reload Window* çalıştır, soldaki **Claude hesapları** panelini aç ve geçmek istediğin hesaba tıkla. Panel, VS Code Türkçe ise Türkçe görünür. Dili panelin altındaki *Türkçe · English* seçicisinden anında değiştirebilirsin.

**Konuşmalar geçişten sonra da devam eder.** Pencere yenilenince konuşmaların aynı sekmelerde açılır ve yeni hesapla kaldığı yerden sürer. Bilmen gerekenler:

- Önceki mesajlar, Claude'un okuduğu dosya içerikleri dahil, geçtiğin hesapla gönderilir. O hesap bir kuruluşa aitse yöneticileri bunları okuyabilir. Bir konuşma için bunu istemiyorsan geçişten önce sekmesini kapat ve onu yalnızca başlattığın hesapta yeniden aç.
- İstersen Claude böyle konuşmaları reddetsin: `claudeAccounts.continueConversations` ayarını `false` yap ve açık pencerelerini bir kez yeniden yükle. Claude o zaman yalnızca bir kopyada devam etmeyi önerir, kopya da önceki mesajları gönderir. Özel konuşmalar için yalnızca bu ayara güvenme, çünkü reddeden Claude Code'un kendisidir ve bunu her zaman yapmaz: terminalde 2.1.339, VS Code'da 2.1.347 sürümüyle başladı, 2.1.358 de VS Code'un telemetrisi kapalıyken reddetmedi.
- Claude "This session can't continue on your current sign-in" derse pencereyi bir kez yeniden yükle ve mesajını yeniden gönder. *Switch to original account* düğmesine basma: kullandığın hesabın klasörüne öteki hesapla giriş yapar. Önceki hesaba dönmek için panelde onun kartına tıkla.
- Geçişten sonraki ilk mesaj limitten her zamankinden fazla harcar, çünkü yeni hesap konuşmanın tamamını bir kez okur.
- Geçiş pencereyi yeniden yükler. Claude o sırada bir iş yapıyorsa iş kesilir ve yenilemeden sonra yeni hesapla kaldığı adımdan sürer, yani yarıda kesilen bir komut ikinci kez çalışabilir. Claude'un o pencerede arka planda çalıştırdığı işler (örneğin bir geliştirme sunucusu ya da deploy) ise durur.
- Kenar çubuğundaki konuşma, yalnızca son 10 dakikada kullanıldıysa kendiliğinden geri gelir. Gelmezse Claude'un oturum geçmişinden aç, oradan da aynı şekilde devam eder.
- Diğer VS Code pencerelerinde açık olan konuşmalar, o pencere yeniden yüklenene kadar eski hesapta kalır. Orada yeni açtığın konuşmalar ise hemen yeni hesabı kullanır.
- Panel yalnızca VS Code'un hesabını değiştirir. Terminalde `claude` her zaman varsayılan hesabı kullanır, başka hesap için `claude-account run <e-posta>` yaz.

Güncellemek için `git pull` yap, sonra `./install.sh` komutunu yeniden çalıştır ve VS Code'u yeniden yükle.
