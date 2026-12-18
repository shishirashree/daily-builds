import json
import os
import subprocess
import sys

import pytest

from cclint import Config, clean_message, fix_message, lint, parse
from cclint.config import ConfigError, from_dict, load_config, parse_toml
from cclint.history import lint_many, parse_log, parse_oneline, summarize
from cclint import web

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def rules(msg, cfg=None):
    return sorted(i.rule for i in lint(msg, cfg).issues)


# ---------- parsing ----------

def test_parse_full_message():
    c = parse("feat(api)!: drop v1 endpoints\n\nLong explanation.\nMore.\n\nBREAKING CHANGE: use /v2\nRefs: #42\n")
    assert (c.type, c.scope, c.breaking_bang, c.subject) == ("feat", "api", True, "drop v1 endpoints")
    assert c.body == ["Long explanation.", "More."] and c.body_start == 3
    assert [(f.token, f.value, f.line) for f in c.footers] == [("BREAKING CHANGE", "use /v2", 6), ("Refs", "#42", 7)]


def test_clean_message_strips_comments_and_scissors():
    raw = "fix: x\r\n# Please enter\n\nbody\n# ------------------------ >8 ------------------------\ndiff --git a b\n"
    assert clean_message(raw) == "fix: x\n\nbody"


def test_footer_continuation_and_issue_ref():
    c = parse("fix: a\n\nFixes #12\nBREAKING CHANGE: first line\n  continues here")
    assert c.footers[0].token == "Fixes" and c.footers[0].value == "12"
    assert c.footers[1].value == "first line\ncontinues here"


def test_body_paragraph_is_not_mistaken_for_footer():
    c = parse("fix: a\n\nThis is prose: with a colon\nand a second line")
    assert c.footers == [] and len(c.body) == 2


# ---------- rules ----------

@pytest.mark.parametrize("msg", [
    "feat: add dark mode",
    "fix(auth): refresh token before expiry",
    "feat(api,ui)!: rename user to account",
    "docs: explain API rate limits",          # acronym start is fine
    "chore(deps): bump pytest to 8.3",
    "revert: undo the cache change",
])
def test_valid_messages_pass_cleanly(msg):
    r = lint(msg)
    assert r.ok and r.issues == [], [i.message for i in r.issues]


def test_type_case_and_typos():
    assert rules("Feat: add x") == ["type-case"]
    r = lint("feature: add x")
    assert r.issues[0].rule == "type-enum" and "'feat'" in r.issues[0].hint
    assert "'chore'" in lint("chroe: tidy").issues[0].hint


def test_header_spacing_problems():
    assert rules("fix:crash on start") == ["header-format"]
    assert rules("fix : crash on start") == ["header-format"]
    assert rules("fix:  crash on start") == ["header-format"]


def test_subject_rules():
    assert rules("fix: Crash on start") == ["subject-case"]
    assert rules("fix: crash on start.") == ["subject-full-stop"]
    assert rules("fix: added retry") == ["subject-imperative"]
    assert rules("fix: fixing the retry") == ["subject-imperative"]
    assert rules("fix: process queued jobs") == []      # 'process' is not 'proces' + s
    assert rules("fix: address review comments") == []
    assert rules("fix: changes") == ["subject-vague"]
    assert rules("fix: ") == ["subject-empty"] or rules("fix:") == ["subject-empty"]
    assert rules("fix: wait...") == []


def test_header_length():
    r = lint("feat: " + "x" * 80)
    assert [i.rule for i in r.issues] == ["header-max-length"] and r.issues[0].col == 72


def test_non_conventional_header_gets_hint():
    r = lint("feat add login")
    assert r.issues[0].rule == "header-format" and "feat:" in r.issues[0].hint
    assert "header-format" in rules("Updated the readme")


def test_scope_rules():
    assert rules("fix(): x y") == ["scope-empty"]
    assert rules("fix(User Profile): show avatar") == ["scope-case"]
    cfg = Config(scopes=("api", "ui"))
    r = lint("fix(apu): show avatar", cfg)
    assert r.issues[0].rule == "scope-enum" and "'api'" in r.issues[0].hint
    assert lint("fix(api,ui): show avatar", cfg).ok
    assert rules("fix: show avatar", Config(require_scope=True)) == ["scope-empty"]


def test_body_rules():
    assert rules("fix: x y\nbody right away") == ["body-leading-blank"]
    assert rules("fix: x y\n\n" + "word " * 30) == ["body-max-line-length"]
    assert rules("fix: x y\n\nhttps://example.com/" + "a" * 120) == []


def test_breaking_change_rules():
    assert rules("feat!: x y\n\nBreaking Change: old api gone") == ["breaking-change-token"]
    assert rules("feat!: x y\n\nBREAKING CHANGES: old api gone") == ["breaking-change-token"]
    assert rules("feat: x y\n\nBREAKING CHANGE: old api gone\n\nthen a prose paragraph") == ["breaking-change-position"]
    c = parse("feat: x y\n\nBREAKING CHANGE: old api gone,\nuse the new one\nRefs: #9")
    assert [f.value for f in c.footers] == ["old api gone,\nuse the new one", "#9"]
    assert rules("feat: x y\n\nBREAKING-CHANGE: old api gone") == []


def test_exempt_and_special_commits():
    assert lint("Merge branch 'main' into feature/x").skipped
    assert lint('Revert "feat: add x"').skipped
    assert lint("fixup! feat: add x").skipped
    assert rules("fixup! feat: add x", Config(allow_fixup=False)) == ["no-fixup"]
    assert rules("WIP") == ["no-wip", "subject-vague"]
    assert rules("wip: try a thing") == ["no-wip"]
    assert lint("wip: try a thing", Config(allow_wip=True, types=("wip", "feat"))).ok
    assert rules("# only a comment\n") == ["message-empty"]


def test_ignore_and_strict():
    assert rules("fix: Crash", Config(ignore=("subject-case",))) == []
    assert lint("fix: Crash on start").ok
    assert not lint("fix: Crash on start", Config(warnings_as_errors=True)).ok


# ---------- fixes ----------

@pytest.mark.parametrize("before,after", [
    ("Feat(UI) :  Added Dark mode.", "feat(ui): add Dark mode"),
    ("feat add dark mode", "feat: add dark mode"),
    ("Feature - Added dark mode", "feat: add dark mode"),
    ("[FIX] Crash on empty cart", "fix: crash on empty cart"),
    ("bugfix: handle empty cart", "fix: handle empty cart"),
    ("docs:fix typo in setup guide", "docs: fix typo in setup guide"),
    ("Fixed the login crash on Android.", "fix: the login crash on Android"),
    ("Added CSV export to reports", "feat: add CSV export to reports"),
    ("update readme install steps", "docs: update readme install steps"),
    ("fix(): handle nulls", "fix: handle nulls"),
])
def test_fix_header(before, after):
    fixed, changes = fix_message(before)
    assert fixed == after and changes
    assert lint(fixed).ok


def test_fix_body_and_footer():
    fixed, changes = fix_message("feat!: x y\nexplain it\n\nbreaking change: drop old flag\n# comment")
    assert fixed == "feat!: x y\n\nexplain it\n\nBREAKING CHANGE: drop old flag"
    assert lint(fixed).issues == []


def test_fix_leaves_hopeless_messages_alone():
    for msg in ("WIP", "fix", "Minor changes", "Merge branch 'x'"):
        assert fix_message(msg) == (clean_message(msg), [])


def test_fix_is_idempotent():
    once, _ = fix_message("Feat(UI) :  Added Dark mode.\nbody")
    twice, changes = fix_message(once)
    assert once == twice and changes == []


# ---------- config ----------

def test_config_from_toml_and_errors(tmp_path):
    cfg = parse_toml('[tool.cclint]\ntypes = ["feat", "fix"]\nheader-max = 50\nscopes = "api, ui"\n', pyproject=True)
    assert cfg.types == ("feat", "fix") and cfg.header_max == 50 and cfg.scopes == ("api", "ui")
    with pytest.raises(ConfigError, match="unknown setting"):
        from_dict({"colour": True})
    with pytest.raises(ConfigError, match="positive"):
        from_dict({"header_max": 0})
    with pytest.raises(ConfigError, match="TOML"):
        parse_toml("types = [")
    (tmp_path / ".git").mkdir()
    (tmp_path / "pyproject.toml").write_text("[project]\nname='x'\n")
    assert load_config(start=str(tmp_path)) == Config()
    (tmp_path / ".cclint.toml").write_text("require_scope = true\n")
    assert load_config(start=str(tmp_path)).require_scope


# ---------- history ----------

def test_parse_oneline_and_summary():
    log = ("* a1b2c3d (HEAD -> main, origin/main) feat: add export\n"
           "* 9f8e7d6 Fixed stuff\n|\\\n"
           "| * 1234abc fix(api): retry on 503\n"
           "* 5555555 Merge branch 'x'\n")
    commits = parse_oneline(log)
    assert [s for s, _ in commits] == ["a1b2c3d", "9f8e7d6", "1234abc", "5555555"]
    s = summarize(lint_many(commits, Config()))
    assert (s["checked"], s["passing"], s["skipped"]) == (3, 2, 1)
    assert dict(s["types"]) == {"feat": 1, "fix": 1}
    with pytest.raises(ValueError, match="line 1"):
        parse_oneline("not a log line")


def test_parse_log_records():
    assert parse_log("abc\x1ffeat: x\n\nbody\n\x1e\ndef\x1ffix: y\n\x1e\n") == [("abc", "feat: x\n\nbody"), ("def", "fix: y")]


# ---------- web + cli ----------

def test_web_entry_points():
    d = json.loads(web.check("Fixed login."))
    assert not d["ok"] and d["fixed"] == "fix: login" and d["fixed_ok"]
    assert "error" in json.loads(web.check("x", "types = 3"))
    h = json.loads(web.history("abc1234 feat: x y\ndef5678 wip"))
    assert h["summary"]["passing"] == 1 and h["commits"][1]["fixed"] is None
    assert "error" in json.loads(web.history("   "))


def run_cli(*args, cwd=HERE, input=None):
    env = dict(os.environ, PYTHONPATH=HERE, NO_COLOR="1")
    return subprocess.run([sys.executable, "-m", "cclint", *args], cwd=cwd, capture_output=True, text=True, env=env, input=input)


def test_cli_check_and_fix(tmp_path):
    f = tmp_path / "COMMIT_EDITMSG"
    f.write_text("Added CSV export.\n# Please enter the commit message\n")
    r = run_cli("check", str(f), cwd=str(tmp_path))
    assert r.returncode == 1 and "suggested message" in r.stderr and "feat: add CSV export" in r.stderr
    r = run_cli("check", "--fix", str(f), cwd=str(tmp_path))
    assert r.returncode == 0 and f.read_text() == "feat: add CSV export\n"
    r = run_cli("check", "--format", "json", "-m", "fix: Crash", cwd=str(tmp_path))
    assert r.returncode == 0 and json.loads(r.stdout)["warnings"] == 1
    assert run_cli("check", "--strict", "-m", "fix: Crash", cwd=str(tmp_path)).returncode == 1
    assert run_cli("check", "-", input="feat: a b\n", cwd=str(tmp_path)).returncode == 0


def git(cwd, *args):
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args], cwd=cwd, check=True, capture_output=True)


def test_cli_install_hook_and_range(tmp_path):
    git(tmp_path, "init", "-q")
    r = run_cli("install", cwd=str(tmp_path))
    assert r.returncode == 0
    hook = tmp_path / ".git" / "hooks" / "commit-msg"
    assert os.access(hook, os.X_OK)
    (tmp_path / "a.txt").write_text("a")
    git(tmp_path, "add", "a.txt")
    bad = subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@e.com", "commit", "-q", "-m", "Added a."],
                         cwd=tmp_path, capture_output=True, text=True)
    assert bad.returncode != 0 and "subject-full-stop" in bad.stderr
    git(tmp_path, "commit", "-q", "-m", "feat: add a")
    (tmp_path / "b.txt").write_text("b")
    git(tmp_path, "add", "b.txt")
    git(tmp_path, "commit", "-q", "--no-verify", "-m", "fixup! feat: add a")
    r = run_cli("range", "HEAD", cwd=str(tmp_path))
    assert r.returncode == 1 and "1/2 commits pass" in r.stdout
    assert run_cli("range", "HEAD", "--allow-fixup", cwd=str(tmp_path)).returncode == 0
    r = run_cli("range", "HEAD", "--format", "github", cwd=str(tmp_path))
    assert "::error title=cclint no-fixup::" in r.stdout
    assert run_cli("range", "nope..HEAD", cwd=str(tmp_path)).returncode == 2
    hook.write_text("#!/bin/sh\necho mine\n")
    assert run_cli("install", cwd=str(tmp_path)).returncode == 1
    assert run_cli("install", "--force", "--fix", cwd=str(tmp_path)).returncode == 0
    assert "--fix" in hook.read_text()
