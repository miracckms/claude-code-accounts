#!/usr/bin/env python3
"""Tests for bin/claude-account.

Every test runs the real CLI as a subprocess against a throwaway HOME, with a
stub `claude` command on PATH, so nothing touches your real accounts.

  python3 -m unittest discover -s tests -v
"""

import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import textwrap
import threading
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLI = os.path.join(ROOT, "bin", "claude-account")

# A stand-in for the claude CLI. It records the environment it was started
# with, and imitates the three things claude-account asks of the real one.
STUB = textwrap.dedent(r'''
    #!/usr/bin/env python3
    import json, os, sys, time
    home = os.environ["HOME"]
    cfg_dir = os.environ.get("CLAUDE_CONFIG_DIR")
    cfg = os.path.join(cfg_dir, ".claude.json") if cfg_dir else os.path.join(home, ".claude.json")
    with open(os.path.join(home, "stub-calls.jsonl"), "a") as log:
        log.write(json.dumps({"argv": sys.argv[1:], "env": {k: v for k, v in os.environ.items()
                  if k.startswith(("CLAUDE", "ANTHROPIC"))}, "t": time.time()}) + "\n")
    def load():
        try: return json.load(open(cfg))
        except Exception: return {}
    def save(d):
        json.dump(d, open(cfg, "w"))
    if sys.argv[1:3] == ["auth", "login"]:
        d = load(); d["oauthAccount"] = {"emailAddress": os.environ.get("STUB_LOGIN_EMAIL", "x@example.com"),
                                         "accountUuid": "uuid-" + os.environ.get("STUB_LOGIN_EMAIL", "x")}
        save(d)
    elif sys.argv[1:3] == ["auth", "status"]:
        print(json.dumps({"email": (load().get("oauthAccount") or {}).get("emailAddress")}))
    elif sys.argv[1:3] == ["auth", "logout"]:
        d = load(); d.pop("oauthAccount", None); save(d)
    elif sys.argv[1:3] == ["-p", "/usage"]:
        time.sleep(float(os.environ.get("STUB_DELAY", "0.3")))
        d = load(); acct = d.get("oauthAccount") or {}
        d["cachedUsageUtilization"] = {"fetchedAtMs": int(time.time() * 1000), "accountUuid": acct.get("accountUuid"),
            "utilization": {"limits": [{"kind": "weekly_all", "group": "weekly", "percent": 42, "severity": "normal",
                                        "resets_at": "2030-01-01T00:00:00+00:00", "is_active": True}]}}
        save(d)
''').lstrip()


# What lets a conversation continue on another account than the one it started on.
CONTINUE = {"name": "CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG", "value": "1"}


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


class CliTest(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp(prefix="claude-account-test-")
        self.bin = os.path.join(self.home, "stub-bin")
        os.makedirs(self.bin)
        stub = os.path.join(self.bin, "claude")
        with open(stub, "w") as f:
            f.write(STUB)
        os.chmod(stub, os.stat(stub).st_mode | stat.S_IEXEC)

        # A default account, as Claude Code leaves it.
        os.makedirs(os.path.join(self.home, ".claude", "projects", "-repo"))
        os.makedirs(os.path.join(self.home, ".claude", "skills"))
        os.makedirs(os.path.join(self.home, ".claude", "cache"))
        with open(os.path.join(self.home, ".claude", "CLAUDE.md"), "w") as f:
            f.write("shared instructions\n")
        self.write_json(os.path.join(self.home, ".claude.json"), {
            "mcpServers": {"one": {"command": "one"}},
            "oauthAccount": {"emailAddress": "main@example.com", "accountUuid": "uuid-main"},
            "userID": "secret-ish",
            "hasCompletedOnboarding": True,
        })
        self.settings = self.vscode_settings_path()
        os.makedirs(os.path.dirname(self.settings))
        with open(self.settings, "w") as f:
            f.write('{\n  "editor.fontSize": 13,\n  "[json]": {\n    "editor.tabSize": 2,\n  },\n}\n')

    def tearDown(self):
        shutil.rmtree(self.home, ignore_errors=True)

    # ------------------------------------------------------------ helpers --

    def vscode_settings_path(self):
        if sys.platform == "darwin":
            return os.path.join(self.home, "Library", "Application Support", "Code", "User", "settings.json")
        return os.path.join(self.home, ".config", "Code", "User", "settings.json")

    @staticmethod
    def write_json(path, data):
        with open(path, "w") as f:
            json.dump(data, f)

    def run_cli(self, *args, env=None, check=True):
        e = {"HOME": self.home, "PATH": self.bin + os.pathsep + os.environ.get("PATH", ""), "LANG": "C.UTF-8"}
        e.pop("XDG_CONFIG_HOME", None)
        e.update(env or {})
        r = subprocess.run([sys.executable, CLI, *args], env=e, capture_output=True, text=True, timeout=60)
        if check and r.returncode != 0:
            self.fail(f"claude-account {' '.join(args)} failed ({r.returncode}):\n{r.stdout}\n{r.stderr}")
        return r

    def account(self, email):
        return os.path.join(self.home, ".claude-accounts", email)

    def stub_calls(self):
        p = os.path.join(self.home, "stub-calls.jsonl")
        if not os.path.exists(p):
            return []
        return [json.loads(line) for line in read(p).splitlines()]

    def info(self):
        return json.loads(self.run_cli("json").stdout)

    def sessions(self, name):
        """Where Claude Code notes its running processes, per account."""
        d = os.path.join(self.home, ".claude") if name == "default" else self.account(name)
        os.makedirs(os.path.join(d, "sessions"), exist_ok=True)
        return os.path.join(d, "sessions")

    def running(self):
        p = subprocess.Popen(["sleep", "60"])
        self.addCleanup(p.wait)
        self.addCleanup(p.kill)
        return p.pid

    def note(self, name, pid, session, age=0):
        path = os.path.join(self.sessions(name), f"{pid}.json")
        self.write_json(path, {"pid": pid, "sessionId": session, "messagingSocketPath": f"/tmp/{pid}.sock",
                               "status": "waiting", "waitingFor": "dialog open"})
        t = time.time() - age
        os.utime(path, (t, t))
        return path

    # -------------------------------------------------------------- tests --

    def test_add_creates_private_dir_with_shared_links(self):
        self.run_cli("add", "work@example.com")
        d = self.account("work@example.com")
        self.assertEqual(stat.S_IMODE(os.stat(d).st_mode), 0o700)
        for shared in ("projects", "skills", "CLAUDE.md", "agents"):
            self.assertTrue(os.path.islink(os.path.join(d, shared)), shared)
            self.assertEqual(os.readlink(os.path.join(d, shared)), os.path.join(self.home, ".claude", shared))
        self.assertFalse(os.path.exists(os.path.join(d, "cache")), "cache must stay per account")
        seed = load(os.path.join(d, ".claude.json"))
        self.assertEqual(seed["mcpServers"], {"one": {"command": "one"}})
        self.assertNotIn("oauthAccount", seed, "the default login must not be copied")
        self.assertNotIn("userID", seed)

    def test_add_rejects_bad_names_and_duplicates(self):
        for bad in ("default", "not-an-email", "../evil@example.com", "a b@example.com"):
            r = self.run_cli("add", bad, check=False)
            self.assertNotEqual(r.returncode, 0, bad)
        self.run_cli("add", "work@example.com")
        r = self.run_cli("add", "WORK@example.com", check=False)
        self.assertIn("already exists", r.stderr)

    def test_login_list_and_mismatch(self):
        self.run_cli("add", "work@example.com")
        self.run_cli("login", "work@example.com", env={"STUB_LOGIN_EMAIL": "work@example.com"})
        accounts = {a["name"]: a for a in self.info()["accounts"]}
        self.assertEqual(accounts["work@example.com"]["email"], "work@example.com")
        self.assertFalse(accounts["work@example.com"]["mismatch"])
        # The browser approved the wrong account.
        self.run_cli("login", "work@example.com", env={"STUB_LOGIN_EMAIL": "main@example.com"})
        accounts = {a["name"]: a for a in self.info()["accounts"]}
        self.assertTrue(accounts["work@example.com"]["mismatch"])
        self.assertIn("wrong account", self.run_cli("list").stdout)

    def test_use_reads_jsonc_and_keeps_other_settings(self):
        self.run_cli("add", "work@example.com")
        self.run_cli("use", "work@example.com")
        data = load(self.settings)  # rewritten as strict JSON
        self.assertEqual(data["editor.fontSize"], 13)
        self.assertEqual(data["[json]"], {"editor.tabSize": 2})
        self.assertEqual(data["claudeCode.environmentVariables"],
                         [{"name": "CLAUDE_CONFIG_DIR", "value": self.account("work@example.com")}, CONTINUE])
        self.assertTrue(os.path.exists(self.settings + ".claude-account.bak"))
        self.assertEqual(self.info()["current"], "work@example.com")
        self.run_cli("use", "default")
        self.assertEqual(load(self.settings)["claudeCode.environmentVariables"], [CONTINUE],
                         "conversations started on another account must continue on default too")
        self.assertEqual(self.info()["current"], "default")

    def test_use_keeps_other_environment_variables(self):
        self.run_cli("add", "work@example.com")
        self.write_json(self.settings, {"claudeCode.environmentVariables": [{"name": "FOO", "value": "1"}]})
        self.run_cli("use", "work@example.com")
        self.run_cli("use", "default")
        self.assertEqual(load(self.settings)["claudeCode.environmentVariables"], [{"name": "FOO", "value": "1"}, CONTINUE])

    def test_use_also_takes_the_variables_as_an_object(self):
        """Claude's extension accepts that form too."""
        self.run_cli("add", "work@example.com")
        self.write_json(self.settings, {"claudeCode.environmentVariables": {"FOO": "a", "N": 1, "ON": True, "NONE": None}})
        others = [{"name": "FOO", "value": "a"}, {"name": "N", "value": "1"},
                  {"name": "ON", "value": "true"}, {"name": "NONE", "value": ""}]
        self.run_cli("use", "work@example.com")
        self.assertEqual(self.info()["current"], "work@example.com")
        self.run_cli("use", "default")
        self.assertEqual(load(self.settings)["claudeCode.environmentVariables"], others + [CONTINUE])
        self.write_json(self.settings, {"claudeCode.environmentVariables": {"CLAUDE_CONFIG_DIR": self.account("work@example.com")}})
        self.assertEqual(self.info()["current"], "work@example.com")

    def test_run_continues_conversations_of_other_accounts(self):
        self.run_cli("add", "work@example.com")
        self.run_cli("run", "work@example.com", "-c", env={"CLAUDE_CODE_OAUTH_TOKEN": "tok"})
        self.run_cli("run", "default", "--resume", "some-id")
        work, default = self.stub_calls()
        self.assertEqual(work["argv"], ["-c"])
        self.assertEqual(work["env"], {"CLAUDE_CONFIG_DIR": self.account("work@example.com"), CONTINUE["name"]: "1"})
        self.assertEqual(default["argv"], ["--resume", "some-id"])
        self.assertEqual(default["env"], {CONTINUE["name"]: "1"})

    def test_the_default_account_is_also_found_by_its_address(self):
        self.run_cli("run", "Main@example.com", "-c")
        self.assertEqual(self.stub_calls()[-1]["env"], {CONTINUE["name"]: "1"}, "~/.claude, not a folder of its own")
        self.assertIn("no account named", self.run_cli("run", "nobody@example.com", check=False).stderr)
        self.assertIn("cannot be removed", self.run_cli("remove", "main@example.com", check=False).stderr)
        self.run_cli("add", "main@example.com")
        self.run_cli("run", "main@example.com")
        self.assertEqual(self.stub_calls()[-1]["env"]["CLAUDE_CONFIG_DIR"], self.account("main@example.com"), "its own folder first")

    def test_continue_conversations_can_be_turned_off(self):
        self.run_cli("add", "work@example.com")
        self.run_cli("use", "work@example.com")
        self.write_json(self.settings, dict(load(self.settings), **{"claudeAccounts.continueConversations": False}))
        self.run_cli("use", "work@example.com")
        self.assertEqual(load(self.settings)["claudeCode.environmentVariables"],
                         [{"name": "CLAUDE_CONFIG_DIR", "value": self.account("work@example.com")}])
        self.run_cli("use", "default")
        self.assertNotIn("claudeCode.environmentVariables", load(self.settings))
        self.run_cli("run", "work@example.com")
        self.assertEqual(self.stub_calls()[-1]["env"], {"CLAUDE_CONFIG_DIR": self.account("work@example.com")})

    def test_run_starts_claude_even_when_the_vscode_settings_cannot_be_read(self):
        """They may say that conversations must not continue: then Claude Code asks."""
        self.run_cli("add", "work@example.com")
        for broken in (b"{ this is not json", b'{"files.encoding": "\xfd"}'):
            with open(self.settings, "wb") as f:
                f.write(broken)
            r = self.run_cli("run", "work@example.com", "-c")
            self.assertEqual(self.stub_calls()[-1]["env"], {"CLAUDE_CONFIG_DIR": self.account("work@example.com")})
            self.assertIn("cannot read", r.stderr)
            self.assertEqual(self.info()["current"], "default")

    def test_switching_shows_claude_what_still_runs_on_other_accounts(self):
        """Claude Code warns before it opens a conversation that another process
        holds, but looks only in one account's sessions folder."""
        for email in ("a@example.com", "b@example.com"):
            self.run_cli("add", email)
        on_a, on_default, half_written, odd, unwritable = (self.running() for _ in range(5))
        ended = subprocess.Popen(["true"])
        ended.wait()
        original = self.note("a@example.com", on_a, "one", age=60)
        self.note("default", on_default, "two", age=60)
        self.note("a@example.com", ended.pid, "gone")
        a, b, default = (self.sessions(n) for n in ("a@example.com", "b@example.com", "default"))
        for name, text in ((f"{on_a}.secret.key", "secret"), (f"{half_written}.json", '{"pid": 1'), (f"{odd}.json", "[1]"),
                           (f"{unwritable}.json", '{"name": "half an emoji \\ud83d"}'), ("\u00b2.json", "{}")):
            with open(os.path.join(a, name), "w", encoding="utf-8") as f:
                f.write(text)
        os.rmdir(b)

        self.run_cli("use", "b@example.com", "--no-vscode")
        both = sorted([f"{on_a}.json", f"{on_default}.json"])
        self.assertEqual(sorted(os.listdir(b)), both, "only whole notes of running processes, and never a key")
        self.assertEqual(sorted(os.listdir(default)), both, "the VS Code extension looks here right after a reload")
        copy = os.path.join(b, f"{on_a}.json")
        self.assertEqual(load(copy), {"pid": on_a, "sessionId": "one", "copiedBy": "claude-account"},
                         "without the address for messages between sessions, and what the process is doing right now")
        self.assertFalse(os.path.islink(copy), "Claude Code skips links")
        self.assertEqual(os.stat(copy).st_mtime_ns, os.stat(original).st_mtime_ns, "a copy must not look newer")
        self.assertEqual(stat.S_IMODE(os.stat(b).st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(os.stat(copy).st_mode), 0o600)

        # The process moves on to another conversation, then the person switches
        # again: the current note counts, not the copy, and it is never overwritten.
        self.note("a@example.com", on_a, "three", age=30)
        before = read(original)
        other = os.stat(os.path.join(b, f"{on_default}.json")).st_ino
        self.run_cli("use", "a@example.com", "--no-vscode")
        self.assertEqual(read(original), before)
        self.assertEqual(os.stat(os.path.join(b, f"{on_default}.json")).st_ino, other, "a current copy is left alone")
        for folder in (b, default):
            self.assertEqual(load(os.path.join(folder, f"{on_a}.json"))["sessionId"], "three")
        self.assertIn(f"{on_default}.json", os.listdir(a))

    def test_the_notes_stay_current_between_switches(self):
        for email in ("a@example.com", "b@example.com"):
            self.run_cli("add", email)
        self.run_cli("use", "b@example.com")
        a, b, default = (self.sessions(n) for n in ("a@example.com", "b@example.com", "default"))
        held = lambda folder: sorted(load(os.path.join(folder, n))["sessionId"] for n in os.listdir(folder))
        first = subprocess.Popen(["sleep", "60"])
        self.addCleanup(first.wait)
        self.addCleanup(first.kill)
        self.note("a@example.com", first.pid, "opened after the switch", age=60)
        self.run_cli("sessions", "--json")  # the panel asks every minute
        self.assertEqual([held(b), held(default)], [["opened after the switch"]] * 2)
        self.note("a@example.com", first.pid, "moved on", age=30)
        self.run_cli("sessions", "--json")
        self.assertEqual([held(b), held(default)], [["moved on"]] * 2)
        self.note("default", self.running(), "in a terminal")
        self.run_cli("run", "a@example.com", "-c")
        self.assertEqual([held(a), held(b)], [["in a terminal", "moved on"]] * 2)

        # While it is ending, a process may have removed its own note already.
        note = os.path.join(a, f"{first.pid}.json")
        kept = read(note)
        os.unlink(note)
        self.run_cli("sessions", "--json")
        self.assertEqual(held(b), ["in a terminal", "moved on"], "it can still write to the conversation")
        with open(note, "w") as f:  # it was killed instead: the note is still there
            f.write(kept)
        first.kill()
        first.wait()
        self.run_cli("sessions", "--json")
        self.assertEqual([held(b), held(default)], [["in a terminal"]] * 2, "the copies go with the process")
        self.assertEqual(read(note), kept, "Claude Code cleans up its own notes")

    def test_a_note_claude_code_wrote_itself_is_never_replaced(self):
        """A running process reads its own note back before it updates it."""
        for email in ("a@example.com", "b@example.com"):
            self.run_cli("add", email)
        twice, writing = self.running(), self.running()
        older = self.note("b@example.com", twice, "older", age=60)
        newer = self.note("a@example.com", twice, "newer", age=30)
        self.note("a@example.com", writing, "elsewhere", age=30)
        half = os.path.join(self.sessions("b@example.com"), f"{writing}.json")
        with open(half, "w") as f:
            f.write('{"pid": 1')
        os.utime(half, (time.time() - 60,) * 2)
        before = [read(p) for p in (older, newer, half)]
        for command in (["use", "b@example.com", "--no-vscode"], ["sessions", "--json"], ["run", "a@example.com"]):
            self.run_cli(*command)
            self.assertEqual([read(p) for p in (older, newer, half)], before)
        self.assertEqual(load(os.path.join(self.sessions("default"), f"{twice}.json"))["sessionId"], "newer")

    def test_use_keeps_a_linked_settings_file(self):
        self.run_cli("add", "work@example.com")
        real = os.path.join(self.home, "dotfiles.json")
        self.write_json(real, {"editor.fontSize": 13})
        os.chmod(real, 0o600)
        os.remove(self.settings)
        os.symlink(real, self.settings)
        self.run_cli("use", "work@example.com")
        self.assertTrue(os.path.islink(self.settings))
        self.assertIn("claudeCode.environmentVariables", load(real))
        self.assertEqual(stat.S_IMODE(os.stat(real).st_mode), 0o600)

    def test_use_refuses_to_drop_comments(self):
        self.run_cli("add", "work@example.com")
        original = ('{\n  // my note\n  "claudeCode.environmentVariables": [{"name": "FOO", "value": "1"}],\n'
                    '  "editor.fontSize": 13,\n  // "editor.tabSize": 2\n}\n')
        with open(self.settings, "w") as f:
            f.write(original)
        r = self.run_cli("use", "work@example.com", check=False)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("comments", r.stderr)
        for name in ("CLAUDE_CONFIG_DIR", CONTINUE["name"]):
            self.assertIn(name, r.stderr, "both entries are needed when set by hand")
        self.assertIn("keep the other entries", r.stderr)
        self.assertEqual(read(self.settings), original, "the file must be left untouched")
        # Reading still works, and --no-vscode never touches the file.
        self.assertEqual(self.info()["current"], "default")
        self.run_cli("use", "work@example.com", "--no-vscode")
        self.assertEqual(read(self.settings), original)

    def test_broken_settings_never_print_a_traceback(self):
        with open(self.settings, "w") as f:
            f.write("{ this is not json")
        r = self.run_cli("json")  # reading falls back to "default"
        self.assertEqual(json.loads(r.stdout)["current"], "default")
        self.run_cli("add", "work@example.com")
        r = self.run_cli("use", "work@example.com", check=False)
        self.assertNotEqual(r.returncode, 0)
        self.assertNotIn("Traceback", r.stderr)
        self.assertTrue(r.stderr.startswith("error:"))

    def test_next_rotates(self):
        self.run_cli("add", "a@example.com")
        self.run_cli("add", "b@example.com")
        seen = []
        for _ in range(3):
            self.run_cli("next")
            seen.append(self.info()["current"])
        self.assertEqual(seen, ["a@example.com", "b@example.com", "default"])

    def test_child_claude_never_inherits_a_login(self):
        """The bug behind the wrong-account mix-up: a claude started for one
        account must not see tokens or session links of whoever called us."""
        self.run_cli("add", "work@example.com")
        self.run_cli("login", "work@example.com", env={"STUB_LOGIN_EMAIL": "work@example.com"})
        leaked = {
            "CLAUDE_CODE_OAUTH_TOKEN": "tok", "CLAUDE_CODE_OAUTH_REFRESH_TOKEN": "ref",
            "CLAUDE_CODE_CHILD_SESSION": "1", "CLAUDE_CODE_MESSAGING_SOCKET": "/tmp/s",
            "CLAUDECODE": "1", "CLAUDE_PID": "123", "ANTHROPIC_API_KEY": "key",
            "CLAUDE_CONFIG_DIR": os.path.join(self.home, ".claude"),
        }
        self.run_cli("refresh", "--force", env=leaked)
        self.run_cli("status", env=leaked)
        calls = self.stub_calls()
        self.assertTrue(calls)
        for call in calls:
            env = call["env"]
            self.assertFalse(set(env) - {"CLAUDE_CONFIG_DIR"}, f"leaked into {call['argv']}: {sorted(env)}")
        work_dir = self.account("work@example.com")
        dirs = sorted(c["env"].get("CLAUDE_CONFIG_DIR", "default") for c in calls if c["argv"] == ["-p", "/usage"])
        self.assertEqual(dirs, sorted(["default", work_dir]))

    def test_refresh_skips_fresh_and_unsigned_and_force_overrides(self):
        self.run_cli("add", "work@example.com")  # never signed in
        self.run_cli("refresh")
        self.assertEqual(len(self.stub_calls()), 1, "only the signed-in default account")
        self.run_cli("refresh")
        self.assertEqual(len(self.stub_calls()), 1, "fresh data is not fetched again")
        self.run_cli("refresh", "--force")
        self.assertEqual(len(self.stub_calls()), 2)
        acc = {a["name"]: a for a in self.info()["accounts"]}["default"]
        self.assertEqual(acc["usage"]["limits"][0]["percent"], 42)

    def test_concurrent_refreshes_share_one_run(self):
        results = []

        def go():
            results.append(self.run_cli("refresh", "--force", env={"STUB_DELAY": "1.5"}, check=False).returncode)

        threads = [threading.Thread(target=go) for _ in range(3)]
        for th in threads:
            th.start()
            time.sleep(0.2)
        for th in threads:
            th.join()
        self.assertEqual(results, [0, 0, 0])
        self.assertEqual(len(self.stub_calls()), 1, "waiting windows must not start their own run")

    def test_usage_of_another_login_is_ignored(self):
        self.run_cli("add", "work@example.com")
        self.write_json(os.path.join(self.account("work@example.com"), ".claude.json"), {
            "oauthAccount": {"emailAddress": "work@example.com", "accountUuid": "uuid-work"},
            "cachedUsageUtilization": {"accountUuid": "uuid-main", "fetchedAtMs": 1,
                                       "utilization": {"limits": [{"kind": "weekly_all", "percent": 99}]}},
        })
        acc = {a["name"]: a for a in self.info()["accounts"]}["work@example.com"]
        self.assertEqual(acc["usage"]["limits"], [])

    def test_half_written_config_does_not_crash(self):
        self.run_cli("add", "work@example.com")
        with open(os.path.join(self.account("work@example.com"), ".claude.json"), "w") as f:
            f.write('{"oauthAccount": {"emailAdd')
        acc = {a["name"]: a for a in self.info()["accounts"]}["work@example.com"]
        self.assertFalse(acc["signedIn"])

    def test_private_copy_is_parked_not_deleted(self):
        self.run_cli("add", "work@example.com")
        private = os.path.join(self.account("work@example.com"), "output-styles")
        os.makedirs(private)
        with open(os.path.join(private, "mine.md"), "w") as f:
            f.write("keep me")
        os.makedirs(os.path.join(self.home, ".claude", "output-styles"))
        out = self.run_cli("use", "work@example.com", "--no-vscode").stdout
        self.assertIn("kept a private copy aside", out)
        self.assertTrue(os.path.islink(private))
        parked = [n for n in os.listdir(self.account("work@example.com")) if n.startswith("output-styles.private-")]
        self.assertEqual(len(parked), 1)
        self.assertEqual(read(os.path.join(self.account("work@example.com"), parked[0], "mine.md")), "keep me")

    def test_logins_and_locks_are_never_shared(self):
        """A lock is a folder or file that exists while someone holds it. A link to it
        would stay, and that account could never renew its login again."""
        self.run_cli("add", "work@example.com")
        shared, account = os.path.join(self.home, ".claude"), self.account("work@example.com")
        private = [".oauth_refresh.lock", ".oauth_refresh.lock.owner", ".storage-write.lock", "daemon.lock",
                   ".credentials.json.sealed", ".last-cleanup", "settings.json.tmp.123.ab"]
        for name in private:
            os.mkdir(os.path.join(shared, name))
        os.mkdir(os.path.join(shared, "output-styles"))
        # Left by an older version of this tool, and a lock the account holds itself.
        for name in (".oauth_refresh.lock", "settings.json.tmp.1.cd"):
            os.symlink(os.path.join(shared, name), os.path.join(account, name))
        os.mkdir(os.path.join(account, ".storage-write.lock"))
        os.symlink("elsewhere", os.path.join(account, "own.lock"))
        for command in (["use", "work@example.com", "--no-vscode"], ["login", "work@example.com"], ["refresh"],
                        ["run", "work@example.com"]):
            self.run_cli(*command)
            links = [n for n in os.listdir(account) if os.path.islink(os.path.join(account, n))]
            self.assertEqual([n for n in links if n in private or ".tmp" in n], [], command)
            self.assertIn("output-styles", links)
            self.assertTrue(os.path.isdir(os.path.join(account, ".storage-write.lock")))
            self.assertIn("own.lock", links)
        self.assertEqual([n for n in private if not os.path.isdir(os.path.join(shared, n))], [])

    def test_a_lock_next_to_an_account_is_not_an_account(self):
        """Claude Code holds <account folder>.lock while it renews the login, and can
        remove it afterwards only when it is empty."""
        self.run_cli("add", "work@example.com")
        self.note("default", self.running(), "one")
        lock = self.account("work@example.com") + ".lock"
        os.mkdir(lock)
        for command in (["use", "work@example.com"], ["sessions", "--json"], ["refresh"], ["next"], ["list"]):
            self.assertNotIn(".lock", self.run_cli(*command).stdout, command)
        self.assertEqual([a["name"] for a in self.info()["accounts"]], ["default", "work@example.com"])
        self.assertEqual(os.listdir(self.sessions("work@example.com")), os.listdir(self.sessions("default")))
        os.rmdir(lock)

    def test_mcp_servers_follow_the_default_account(self):
        self.run_cli("add", "work@example.com")
        cfg = load(os.path.join(self.home, ".claude.json"))
        cfg["mcpServers"]["two"] = {"command": "two"}
        self.write_json(os.path.join(self.home, ".claude.json"), cfg)
        self.run_cli("use", "work@example.com", "--no-vscode")
        seed = load(os.path.join(self.account("work@example.com"), ".claude.json"))
        self.assertIn("two", seed["mcpServers"])

    def remove(self, email, answer="yes"):
        """remove asks in a terminal, so give it one."""
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        env = {"HOME": self.home, "PATH": self.bin + os.pathsep + os.environ["PATH"]}
        p = subprocess.Popen([sys.executable, CLI, "remove", email], env=env, stdin=slave,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        os.close(slave)
        os.write(master, f"{answer}\n".encode())
        return p.communicate(timeout=60)[0], p.returncode

    def test_remove_never_touches_shared_data(self):
        self.run_cli("add", "work@example.com")
        self.run_cli("use", "work@example.com")
        # Without a terminal to ask in, it refuses and deletes nothing.
        r = subprocess.run([sys.executable, CLI, "remove", "work@example.com"],
                           env={"HOME": self.home, "PATH": self.bin + os.pathsep + os.environ["PATH"]},
                           input="yes\n", capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(self.remove("work@example.com", "no")[1], 0)
        self.assertTrue(os.path.isdir(self.account("work@example.com")))

        out, code = self.remove("work@example.com")
        self.assertEqual(code, 0, out)
        self.assertEqual(os.listdir(os.path.join(self.home, ".claude-accounts")), [])
        self.assertEqual(self.stub_calls()[-1]["argv"], ["auth", "logout"])
        self.assertEqual(self.info()["current"], "default")
        self.assertTrue(os.path.isdir(os.path.join(self.home, ".claude", "projects", "-repo")))
        self.assertTrue(os.path.isfile(os.path.join(self.home, ".claude", "CLAUDE.md")))

    def test_remove_stops_when_it_cannot_tell_what_vscode_uses(self):
        self.run_cli("add", "work@example.com")
        for broken in (b'{ "a": 1 "b": 2 }', b'{ "a": "\xfd" }'):
            with open(self.settings, "wb") as f:
                f.write(broken)
            out, code = self.remove("work@example.com")
            self.assertNotEqual(code, 0)
            self.assertIn("cannot read VS Code settings", out)
            self.assertTrue(os.path.isdir(self.account("work@example.com")))
        self.assertEqual(self.stub_calls(), [], "still signed in")


class SessionsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import importlib.machinery
        import importlib.util
        loader = importlib.machinery.SourceFileLoader("claude_account_s", CLI)
        cls.m = importlib.util.module_from_spec(importlib.util.spec_from_loader("claude_account_s", loader))
        loader.exec_module(cls.m)

    def test_job_labels(self):
        label = self.m._job_label
        self.assertEqual(label("bash scripts/deploy/dev-deploy.sh both"), "dev-deploy.sh")
        self.assertEqual(label("npm exec nuxi dev"), "nuxi dev")
        self.assertEqual(label("node /x/node_modules/.bin/vite build --mode prod"), "vite build")
        self.assertEqual(label("/usr/bin/java -classpath x Main"), "java")
        self.assertEqual(label("npm run typecheck"), "npm run typecheck")
        self.assertEqual(label("command mvn -q spring-boot:run"), "mvn")
        self.assertEqual(label("timeout 600 ./scripts/heavy.sh"), "heavy.sh")
        self.assertEqual(label("zsh -c command mvn -q spring-boot:run"), "mvn")
        self.assertEqual(label("bash -c 'npm run build'"), "npm run build")
        self.assertEqual(label("/bin/sh /usr/bin/command mvn -o -q test -Dtest=X"), "mvn")
        self.assertIsNone(label("sleep 10"))
        self.assertIsNone(label("npm exec @playwright/mcp@latest"))
        self.assertIsNone(label("node /x/desktop-commander/dist/index.js"))

    def test_a_removed_account_does_not_come_back(self):
        """Another window may be copying notes while an account is removed."""
        m, home = self.m, tempfile.mkdtemp(prefix="claude-account-s-")
        self.addCleanup(shutil.rmtree, home, True)
        saved = m.SHARED_ROOT, m.ACCOUNTS_ROOT, m.list_accounts
        self.addCleanup(lambda: (setattr(m, "SHARED_ROOT", saved[0]), setattr(m, "ACCOUNTS_ROOT", saved[1]),
                                 setattr(m, "list_accounts", saved[2])))
        m.SHARED_ROOT, m.ACCOUNTS_ROOT = os.path.join(home, "shared"), os.path.join(home, "accounts")
        m.list_accounts = lambda: ["gone@example.com", "here@example.com"]
        os.makedirs(os.path.join(m.SHARED_ROOT, "sessions"))
        os.makedirs(m.account_dir("here@example.com"))
        with open(os.path.join(m.SHARED_ROOT, "sessions", f"{os.getpid()}.json"), "w") as f:
            f.write("{}")
        m.share_running_sessions()
        self.assertEqual(os.listdir(m.ACCOUNTS_ROOT), ["here@example.com"])
        self.assertEqual(os.listdir(m.sessions_dir("here@example.com")), [f"{os.getpid()}.json"])

    def test_sessions_lists_only_claude_and_stop_refuses_anything_else(self):
        env = dict(os.environ, HOME=tempfile.mkdtemp(prefix="claude-account-s-"))
        r = subprocess.run([sys.executable, CLI, "sessions", "--json"], env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        data = json.loads(r.stdout)
        for s in data["sessions"]:
            self.assertTrue({"pid", "account", "cwd", "jobs", "orphaned"} <= set(s))
        # pid 1 (launchd/init) and this test process are not Claude sessions.
        for pid in ("1", str(os.getpid())):
            r = subprocess.run([sys.executable, CLI, "stop", pid], env=env, capture_output=True, text=True, timeout=60)
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("not a running Claude session", r.stderr)
        shutil.rmtree(env["HOME"], ignore_errors=True)


class StopTest(unittest.TestCase):
    """A fake Claude conversation: a process whose name ends in
    native-binary/claude, with a background job below it."""

    def setUp(self):
        self.home = tempfile.mkdtemp(prefix="claude-account-stop-")
        nb = os.path.join(self.home, "native-binary")
        os.makedirs(nb)
        self.fake = os.path.join(nb, "claude")
        self.job = os.path.join(self.home, "myjob.sh")
        self.job_done = os.path.join(self.home, "job-done")
        with open(self.job, "w") as f:
            f.write(f"#!/bin/bash\nwhile [ -d '{self.home}' ] && [ ! -e '{self.job_done}' ]; do sleep 0.2; done\n")
        os.chmod(self.job, 0o755)
        self.env = dict(os.environ, HOME=self.home, CA_STOP_POLL_SECONDS="0.5")
        self.procs = []

    def tearDown(self):
        for p in self.procs:
            if p.poll() is None:
                p.kill()
                p.wait()
        shutil.rmtree(self.home, ignore_errors=True)

    def start_fake(self, with_job, cwd=None):
        body = (f"{self.job} & " if with_job else "") + "sleep 60; true"
        # bash's exec -a sets the name ps shows, so it looks like Claude Code.
        p = subprocess.Popen(["bash", "-c", f"exec -a {self.fake} bash -c '{body}'"], env=self.env, cwd=cwd)
        self.procs.append(p)
        time.sleep(0.5)
        return p

    def cli(self, *args, **env):
        return subprocess.run([sys.executable, CLI, *args], env=dict(self.env, **env), capture_output=True, text=True, timeout=60)

    def test_sessions_sees_the_fake_and_its_job(self):
        p = self.start_fake(with_job=True)
        data = json.loads(self.cli("sessions", "--json").stdout)
        mine = [s for s in data["sessions"] if s["pid"] == p.pid]
        self.assertEqual(len(mine), 1)
        self.assertEqual(mine[0]["jobs"], ["myjob.sh"])

    def test_sessions_copes_with_half_characters_and_any_folder_name(self):
        folder = os.path.join(os.path.realpath(self.home), "Masa\u00fcst\u00fc \u0131\u011f\u015e")
        os.mkdir(folder)
        self.procs.append(subprocess.Popen([b"/bin/sh", b"-c", b"sleep 60; : \xc4 cut"]))
        p = self.start_fake(with_job=False, cwd=folder)
        for locale in ("C", "tr_TR.UTF-8"):
            r = self.cli("sessions", "--json", LC_ALL=locale)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual([s["cwd"] for s in json.loads(r.stdout)["sessions"] if s["pid"] == p.pid], [folder])

    def test_stop_now(self):
        p = self.start_fake(with_job=False)
        r = self.cli("stop", str(p.pid))
        self.assertEqual(r.returncode, 0, r.stderr)
        p.wait(timeout=10)

    def test_stop_when_done_waits_for_the_job(self):
        p = self.start_fake(with_job=True)
        # Scheduled in a terminal; the panel then asks in another language and time zone.
        r = self.cli("stop", str(p.pid), "--when-done", LC_ALL="tr_TR.UTF-8", TZ="Asia/Tokyo")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("when its jobs are done", r.stdout)
        data = json.loads(self.cli("sessions", "--json", LC_ALL="C").stdout)
        self.assertTrue([s for s in data["sessions"] if s["pid"] == p.pid][0]["stopScheduled"])
        time.sleep(1.5)
        self.assertIsNone(p.poll(), "stopped while its job was still running")
        open(self.job_done, "w").close()
        p.wait(timeout=30)  # two idle polls
        time.sleep(0.5)
        pending = os.path.join(self.home, ".claude-accounts", ".stop-pending")
        self.assertEqual(os.listdir(pending) if os.path.isdir(pending) else [], [])

    def test_a_failed_look_is_not_taken_for_no_jobs(self):
        p = self.start_fake(with_job=True)
        fails, stub = os.path.join(self.home, "ps-fails"), os.path.join(self.home, "ps")
        with open(stub, "w") as f:
            f.write(f"#!/bin/sh\n[ -e '{fails}' ] && {{ echo x >> '{fails}'; exit 1; }}\nexec {shutil.which('ps')} \"$@\"\n")
        os.chmod(stub, 0o755)
        r = self.cli("stop", str(p.pid), "--when-done", PATH=self.home + os.pathsep + os.environ["PATH"])
        self.assertEqual(r.returncode, 0, r.stderr)
        open(fails, "w").close()
        until = time.time() + 30
        while len(read(fails)) < 12 and time.time() < until:
            time.sleep(0.2)
        self.assertGreaterEqual(len(read(fails)), 12, "it keeps looking")
        self.assertIsNone(p.poll(), "stopped although its job was still running")
        os.unlink(fails)
        open(self.job_done, "w").close()
        p.wait(timeout=30)


class WebviewTest(unittest.TestCase):
    def test_panel_script_has_no_backslashes(self):
        """The panel's script is written inside a JavaScript template literal,
        which drops backslashes: a regex like /\\{(\\d)\\}/ reached the panel as
        /{(d)}/ and left "{0}" in every reset time."""
        src = read(os.path.join(ROOT, "vscode-extension", "extension.js"))
        start = src.index('<script nonce="${nonce}">')
        end = src.index("</script>", start)
        self.assertNotIn("\\", src[start:end])


class JsoncTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import importlib.machinery
        import importlib.util
        loader = importlib.machinery.SourceFileLoader("claude_account", CLI)
        cls.m = importlib.util.module_from_spec(importlib.util.spec_from_loader("claude_account", loader))
        loader.exec_module(cls.m)

    def check(self, text, expected, comments):
        out, had = self.m.strip_jsonc(text)
        self.assertEqual(json.loads(out), expected)
        self.assertEqual(had, comments)

    def test_trailing_commas(self):
        self.check('{"a": [1, 2,], "b": {"c": 3,},}', {"a": [1, 2], "b": {"c": 3}}, False)

    def test_comments(self):
        self.check('// top\n{"a": 1, /* mid */ "b": 2}', {"a": 1, "b": 2}, True)

    def test_a_comment_after_the_last_comma(self):
        self.check('{"a": [1, /* two */], "b": false, // note\n  // "c": 3\n}', {"a": [1], "b": False}, True)

    def test_strings_are_left_alone(self):
        self.check('{"url": "http://x//y", "s": "a,}", "q": "say \\"//,\\""}',
                   {"url": "http://x//y", "s": "a,}", "q": 'say "//,"'}, False)


if __name__ == "__main__":
    unittest.main()
