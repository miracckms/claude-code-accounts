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
                         [{"name": "CLAUDE_CONFIG_DIR", "value": self.account("work@example.com")}])
        self.assertTrue(os.path.exists(self.settings + ".claude-account.bak"))
        self.assertEqual(self.info()["current"], "work@example.com")
        self.run_cli("use", "default")
        self.assertNotIn("claudeCode.environmentVariables", load(self.settings))
        self.assertEqual(self.info()["current"], "default")

    def test_use_keeps_other_environment_variables(self):
        self.run_cli("add", "work@example.com")
        self.write_json(self.settings, {"claudeCode.environmentVariables": [{"name": "FOO", "value": "1"}]})
        self.run_cli("use", "work@example.com")
        self.run_cli("use", "default")
        self.assertEqual(load(self.settings)["claudeCode.environmentVariables"], [{"name": "FOO", "value": "1"}])

    def test_use_refuses_to_drop_comments(self):
        self.run_cli("add", "work@example.com")
        original = '{\n  // my note\n  "editor.fontSize": 13\n}\n'
        with open(self.settings, "w") as f:
            f.write(original)
        r = self.run_cli("use", "work@example.com", check=False)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("comments", r.stderr)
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

    def test_mcp_servers_follow_the_default_account(self):
        self.run_cli("add", "work@example.com")
        cfg = load(os.path.join(self.home, ".claude.json"))
        cfg["mcpServers"]["two"] = {"command": "two"}
        self.write_json(os.path.join(self.home, ".claude.json"), cfg)
        self.run_cli("use", "work@example.com", "--no-vscode")
        seed = load(os.path.join(self.account("work@example.com"), ".claude.json"))
        self.assertIn("two", seed["mcpServers"])

    def test_remove_never_touches_shared_data(self):
        self.run_cli("add", "work@example.com")
        # remove needs a terminal: without one it refuses and deletes nothing.
        r = subprocess.run([sys.executable, CLI, "remove", "work@example.com"],
                           env={"HOME": self.home, "PATH": self.bin + os.pathsep + os.environ["PATH"]},
                           input="yes\n", capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertTrue(os.path.isdir(self.account("work@example.com")))
        # Do what remove does after the prompt, and check the shared side survives.
        shutil.rmtree(self.account("work@example.com"))
        self.assertTrue(os.path.isdir(os.path.join(self.home, ".claude", "projects", "-repo")))
        self.assertTrue(os.path.isfile(os.path.join(self.home, ".claude", "CLAUDE.md")))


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
        with open(self.job, "w") as f:
            f.write("#!/bin/bash\nsleep 3\n")
        os.chmod(self.job, 0o755)
        self.env = dict(os.environ, HOME=self.home, CA_STOP_POLL_SECONDS="0.5")
        self.procs = []

    def tearDown(self):
        for p in self.procs:
            if p.poll() is None:
                p.kill()
                p.wait()
        shutil.rmtree(self.home, ignore_errors=True)

    def start_fake(self, with_job):
        body = (f"{self.job} & " if with_job else "") + "sleep 60; true"
        # bash's exec -a sets the name ps shows, so it looks like Claude Code.
        p = subprocess.Popen(["bash", "-c", f"exec -a {self.fake} bash -c '{body}'"], env=self.env)
        self.procs.append(p)
        time.sleep(0.5)
        return p

    def cli(self, *args):
        return subprocess.run([sys.executable, CLI, *args], env=self.env, capture_output=True, text=True, timeout=60)

    def test_sessions_sees_the_fake_and_its_job(self):
        p = self.start_fake(with_job=True)
        data = json.loads(self.cli("sessions", "--json").stdout)
        mine = [s for s in data["sessions"] if s["pid"] == p.pid]
        self.assertEqual(len(mine), 1)
        self.assertEqual(mine[0]["jobs"], ["myjob.sh"])

    def test_stop_now(self):
        p = self.start_fake(with_job=False)
        r = self.cli("stop", str(p.pid))
        self.assertEqual(r.returncode, 0, r.stderr)
        p.wait(timeout=10)

    def test_stop_when_done_waits_for_the_job(self):
        p = self.start_fake(with_job=True)
        r = self.cli("stop", str(p.pid), "--when-done")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("when its jobs are done", r.stdout)
        data = json.loads(self.cli("sessions", "--json").stdout)
        self.assertTrue([s for s in data["sessions"] if s["pid"] == p.pid][0]["stopScheduled"])
        time.sleep(1.5)
        self.assertIsNone(p.poll(), "stopped while its job was still running")
        p.wait(timeout=15)  # the job sleeps 3 s, then two idle polls
        time.sleep(0.5)
        pending = os.path.join(self.home, ".claude-accounts", ".stop-pending")
        self.assertEqual(os.listdir(pending) if os.path.isdir(pending) else [], [])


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

    def test_strings_are_left_alone(self):
        self.check('{"url": "http://x//y", "s": "a,}", "q": "say \\"//,\\""}',
                   {"url": "http://x//y", "s": "a,}", "q": 'say "//,"'}, False)


if __name__ == "__main__":
    unittest.main()
