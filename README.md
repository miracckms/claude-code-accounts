# Claude Code accounts

Switch Claude Code between several claude.ai accounts in one click, see every account's usage limits side by side, and keep one shared session history. A small CLI plus a VS Code extension.

macOS (tested) and Linux · Python 3 standard library · no dependencies · MIT · unofficial, not affiliated with Anthropic

<img src="docs/panel.png" alt="The Claude accounts panel in VS Code: three accounts, each with its weekly limits, reset times, and a switch link" width="340">

## Why

Claude Code signs in to one account at a time. If you have more than one (work and personal, say) and one runs out, switching means `/logout`, `/login`, a browser round trip and sometimes an e-mail check, every time. Your sessions are still on disk, but nothing helps you pick the next account or see how much room each one has left.

## What it does

- **One click to switch.** A panel in the VS Code activity bar lists your accounts. Click one and the window reloads signed in as that account. No sign-in, no browser.
- **Limits at a glance.** Every account's weekly and 5-hour limits, how full they are and when they reset. The account with the most room left is marked "recommended" once the current one passes 80%.
- **One history.** Every account sees the same sessions, `CLAUDE.md`, skills, agents, plugins and settings, so you can continue a conversation where the last account ran out.
- **Status bar.** The current account and how full it is, always visible. Click it to switch from a quick pick.
- **Leftover conversations, made visible.** Claude keeps a conversation running across a window reload while it has background jobs, and that conversation keeps its old account. The panel lists them with their jobs, and stops one when you say so: right away, or once its jobs have finished.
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

Usage limits come from Claude Code itself: `claude-account refresh` runs `claude -p /usage` once per account, which asks the usage endpoint with that account's own login and caches the answer. No model is called.

**The tool never reads, copies or stores login credentials.** Signing in is done by Claude Code (`claude auth login`) in your browser. Every `claude` process the tool starts gets a clean environment: no inherited tokens, and no link to the Claude session that may have started it.

## Requirements

- macOS, or Linux (should work; tested mainly on macOS)
- Python 3 (on macOS: `xcode-select --install` if `python3` only offers to install tools)
- [Claude Code](https://code.claude.com/docs/en/setup) on your `PATH` as `claude`
- VS Code with the Claude Code extension, for the panel

## Install

```bash
git clone https://github.com/miracckms/claude-code-accounts.git
cd claude-code-accounts
./install.sh
```

The installer links `claude-account` into `~/.local/bin` (a symlink into the checkout, so `git pull` updates it) and installs the VS Code extension. It never uses `sudo`. Use `./install.sh --cli-only` to skip the extension.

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
| `claude-account run <email> [args]` | Run `claude` as that account, for example `claude-account run work@example.com -c` |
| `claude-account refresh [--force]` | Fetch usage for every signed-in account |
| `claude-account status` | Ask Claude Code who is signed in, per account |
| `claude-account json` | Everything above as JSON (what the extension reads) |
| `claude-account sessions` | Running Claude conversations: account, folder and background jobs. `!` marks those on another account than VS Code's |
| `claude-account stop <pid> [--when-done]` | Stop one of those conversations, now or once its jobs have finished (only Claude processes are accepted) |
| `claude-account remove <email>` | Sign an account out and delete its folder (shared history stays) |

### Settings

| Setting | Default | |
| --- | --- | --- |
| `claudeAccounts.refreshMinutes` | `15` | How often to fetch fresh usage. `0` turns it off. |
| `claudeAccounts.confirmBeforeSwitch` | `false` | Ask before switching (switching reloads the window). |
| `claudeAccounts.aliases` | `{}` | Short names, for example `{"me@gmail.com": "personal"}`. By default the name comes from the domain. |
| `claudeAccounts.cliPath` | `~/.local/bin/claude-account` | Where the CLI is. |
| `claudeAccounts.language` | `auto` | Panel language: `auto` follows VS Code's display language (Turkish for `tr`, English otherwise), or `tr` / `en`. The *Türkçe · English* switch at the bottom of the panel sets it and applies at once. |

## Good to know

- **Switching reloads the window.** A Claude reply that is still running in that window stops.
- **Conversations with background jobs keep their account.** Claude Code keeps a conversation's process alive through a window reload while it runs jobs such as a dev server or a deploy, and reattaches the tab to it. Messages in that tab keep going to the old account (you may see its limit message) until the process ends. The panel shows these under *Still running as another account* with their jobs. Pick *Stop when jobs are done* and it stops by itself once they finish (a small background waiter, which survives reloads), or *Stop now* if you do not need them. The tool never stops anything you did not ask it to. Quitting VS Code completely does the same for all of them.
- **The account setting is shared by every VS Code window.** After you switch in one window, the others keep the old account until they reload, and they show a notice with a reload button.
- **Refreshing limits costs a few seconds of CPU.** It starts Claude Code once per account. Several windows share one run, and data fetched in the last 90 seconds is not fetched again.
- **MCP servers follow the default account.** The `mcpServers` list in `~/.claude.json` is copied into the other accounts when you switch. Add MCP servers while on `default`.
- **Some things stay per account:** which folders you trusted, the usage cache and the login. Everything in `~/.claude` is shared.
- **`claude-account run` starts `claude` with a clean environment.** Variables starting with `CLAUDE` are not passed on. Put your own in the `env` block of `~/.claude/settings.json`, which every account shares.
- **The usage data and the shared folders are not an official interface.** The usage cache is an internal Claude Code file and sharing `~/.claude` through symlinks is not a documented setup. A Claude Code update could change either; the tool then shows "no limit data" rather than guessing.
- **Use only accounts that are yours,** and check [Anthropic's terms](https://www.anthropic.com/legal/consumer-terms) for how they apply to you.

## Troubleshooting

**An account shows "wrong account".** It was signed in with a different address. Run `claude-account login <email>` and use a private browser window.

**The panel says `claude-account` was not found.** Run `./install.sh` again, or set `claudeAccounts.cliPath`.

**I switched, but a conversation still says the limit is reached.** That conversation is still running as the old account; see *Still running as another account* at the top of the panel, or `claude-account sessions`. Stop it there and send your message again.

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
python3 vscode-extension/build-vsix.py        # package the extension
```

The tests never touch your real accounts. They cover switching, settings files with comments and trailing commas, the clean environment for child processes, concurrent refreshes, half-written config files and the wrong-account check.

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
