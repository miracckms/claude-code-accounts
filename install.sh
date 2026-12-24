#!/bin/bash
# Install claude-account (CLI) and the "Claude Code accounts" VS Code extension.
#
#   ./install.sh                 install both
#   ./install.sh --cli-only      install only the command
#   ./install.sh --uninstall     remove the command and the extension
#                                (your account folders in ~/.claude-accounts stay)
#
# The command is a symlink into this checkout, so `git pull` updates it.
# Nothing here needs sudo.

set -euo pipefail

REPO="$(cd "$(dirname "$0")" && pwd)"
CLI_SRC="$REPO/bin/claude-account"
LINK_DIR="$HOME/.local/bin"
EXT_ID="miracckms.claude-accounts"

MODE=install
WITH_EXT=1
for arg in "$@"; do
    case "$arg" in
        --uninstall) MODE=uninstall ;;
        --cli-only)  WITH_EXT=0 ;;
        -h|--help)   sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "unknown option: $arg" >&2; exit 1 ;;
    esac
done

if [ -t 1 ]; then B=$'\033[1m'; R=$'\033[0m'; else B=""; R=""; fi
step() { printf '%s==>%s %s\n' "$B" "$R" "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }

find_code() {
    if command -v code >/dev/null 2>&1; then command -v code; return; fi
    local mac="/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
    [ -x "$mac" ] && { echo "$mac"; return; }
    local mac_user="$HOME/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
    [ -x "$mac_user" ] && { echo "$mac_user"; return; }
    echo ""
}

# ------------------------------------------------------------ uninstall ----
if [ "$MODE" = uninstall ]; then
    step "Removing the claude-account command"
    if [ -L "$LINK_DIR/claude-account" ] && [ "$(readlink "$LINK_DIR/claude-account")" = "$CLI_SRC" ]; then
        rm -f "$LINK_DIR/claude-account" && echo "  removed $LINK_DIR/claude-account"
    else
        echo "  nothing to remove"
    fi
    CODE="$(find_code)"
    if [ -n "$CODE" ]; then
        step "Removing the VS Code extension"
        "$CODE" --uninstall-extension "$EXT_ID" 2>/dev/null || echo "  not installed"
    fi
    cat <<EOF

Left in place on purpose:
  ~/.claude-accounts      one folder per extra account (its login and cache).
                          Sign each out first:  CLAUDE_CONFIG_DIR=~/.claude-accounts/<email> claude auth logout
                          then delete the folder.
  VS Code setting         claudeCode.environmentVariables may still point at an account folder.
                          Remove the CLAUDE_CONFIG_DIR entry to go back to your default account,
                          and CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG to have Claude refuse again to
                          continue a conversation that another account started.
EOF
    exit 0
fi

# -------------------------------------------------------------- install ----
step "Checking this machine"
case "$(uname -s)" in
    Darwin) echo "  macOS $(sw_vers -productVersion 2>/dev/null || echo)" ;;
    Linux)  echo "  Linux (works, but tested mainly on macOS)" ;;
    *)      die "macOS or Linux only. Detected: $(uname -s)" ;;
esac

if command -v python3 >/dev/null 2>&1 && python3 -c 'pass' >/dev/null 2>&1; then
    echo "  python3: $(command -v python3)"
else
    die "a working python3 is needed (on macOS: xcode-select --install)"
fi

if command -v claude >/dev/null 2>&1; then
    echo "  claude: $(command -v claude)"
else
    warn "the claude CLI (Claude Code) is not on your PATH. Install it first:"
    warn "  https://code.claude.com/docs/en/setup"
fi

step "Installing the claude-account command"
chmod +x "$CLI_SRC"
mkdir -p "$LINK_DIR"
if [ -e "$LINK_DIR/claude-account" ] && [ ! -L "$LINK_DIR/claude-account" ]; then
    die "$LINK_DIR/claude-account exists and is not a symlink. Move it away and run again."
fi
ln -sfn "$CLI_SRC" "$LINK_DIR/claude-account"
echo "  $LINK_DIR/claude-account -> $CLI_SRC"
case ":$PATH:" in
    *":$LINK_DIR:"*) ;;
    *) warn "$LINK_DIR is not on your PATH. Add this line to your shell profile:"
       warn "  export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
esac

if [ "$WITH_EXT" = 1 ]; then
    step "Installing the VS Code extension"
    VSIX="$(python3 "$REPO/vscode-extension/build-vsix.py")"
    CODE="$(find_code)"
    if [ -z "$CODE" ]; then
        warn "VS Code's 'code' command was not found. Skipping the extension."
        warn "Install it later: VS Code > Extensions > ... > Install from VSIX, and pick"
        warn "  $VSIX"
    else
        "$CODE" --install-extension "$VSIX" --force >/dev/null 2>&1 \
            && echo "  installed $(basename "$VSIX")" \
            || die "could not install $VSIX"
    fi
fi

cat <<EOF

${B}Done.${R} Next steps:

  1. Add each extra account and sign it in once (your current login stays as "default"):
       claude-account add you@example.com
       claude-account login you@example.com
     If your browser is already signed in to another Claude account, open the
     sign-in link in a private window, or it approves the wrong account.

  2. In VS Code: Cmd/Ctrl+Shift+P > "Developer: Reload Window".
     Open "Claude accounts" in the activity bar and click an account to switch.

  claude-account help    every command
EOF
