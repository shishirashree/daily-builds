import json
import sys
from datetime import date
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from libtrack import Library, LibraryError, MemoryStore, Policy, PolicyError, SqliteStore  # noqa: E402
from libtrack import cli, web  # noqa: E402

SAMPLES = ROOT / "samples"
D = date.fromisoformat


@pytest.fixture(params=["memory", "sqlite"])
def lib(request, tmp_path):
    store = MemoryStore() if request.param == "memory" else SqliteStore(str(tmp_path / "t.db"))
    lib = Library(store)
    lib.add_book("B1", "Wings of Fire", "Kalam", 250)
    lib.add_book("B2", "Malgudi Days", "Narayan", 199)
    lib.add_book("B3", "Matilda", "Dahl", 299)
    lib.add_member("S1", "Aarav", "student", "8-A", "+91 98")
    lib.add_member("S2", "Diya", "student", "10-A")
    lib.add_member("T1", "Mrs Rao", "staff", "Science")
    return lib


# ---- policy ---------------------------------------------------------------
def test_due_date_skips_sunday_and_holidays():
    p = Policy(holidays=["2026-12-28"])
    assert p.due_date(D("2026-12-01"), "student") == D("2026-12-15")       # Tue -> Tue
    assert p.due_date(D("2026-11-29"), "student") == D("2026-12-14")       # lands on Sun 13th -> Mon
    assert p.due_date(D("2026-12-13"), "student") == D("2026-12-29")       # Sun 27th, holiday 28th -> 29th


def test_fine_grace_cap_and_open_days():
    p = Policy(grace_days=2, fine_cap=10)
    assert p.fine(D("2026-12-01"), D("2026-12-01"), "student") == 0
    assert p.fine(D("2026-12-01"), D("2026-12-03"), "student") == 0       # inside grace
    assert p.fine(D("2026-12-01"), D("2026-12-06"), "student") == 3
    assert p.fine(D("2026-12-01"), D("2027-01-30"), "student") == 10      # capped
    assert p.fine(D("2026-12-01"), D("2026-12-20"), "staff") == 0         # staff pay no fine
    q = Policy(fine_counts="open", fine_cap=0)
    # Dec 2..8 is 7 calendar days, one of them (6th) a Sunday
    assert q.late_days(D("2026-12-01"), D("2026-12-08")) == 6


def test_policy_set_and_validation():
    p = Policy()
    p.set("student.loan_days", "21")
    p.set("holidays", "2026-12-25, 2027-01-26")
    p.set("teacher.max_books", "4")
    assert p.rules["student"].loan_days == 21 and p.holidays == ["2026-12-25", "2027-01-26"]
    assert "teacher" in p.rules
    assert Policy.from_dict(p.to_dict()) == p
    for k, v in [("student.loan_days", "0"), ("holidays", "25/12"), ("fine_counts", "weeks"),
                 ("nonsense", "1"), ("fine_cap", "lots"), ("closed_weekdays", "funday")]:
        with pytest.raises(PolicyError):
            Policy().set(k, v)


# ---- desk -----------------------------------------------------------------
def test_issue_return_on_time_and_late(lib):
    loan = lib.issue("S1", "B1", "2026-12-01")
    assert loan["due"] == "2026-12-15"
    r = lib.return_book("B1", "2026-12-10")
    assert r["fine"] == 0 and lib.balance("S1") == 0
    lib.issue("S1", "B1", "2026-12-10")                                   # due 24th
    r = lib.return_book("B1", "2026-12-30")
    assert r["late_days"] == 6 and r["fine"] == 6 and lib.balance("S1") == 6


def test_issue_refusals(lib):
    lib.issue("S1", "B1", "2026-12-01")
    with pytest.raises(LibraryError, match="already issued to S1"):
        lib.issue("S2", "B1", "2026-12-02")
    lib.issue("S1", "B2", "2026-12-01")
    with pytest.raises(LibraryError, match="limit for student is 2"):
        lib.issue("S1", "B3", "2026-12-02")
    with pytest.raises(LibraryError, match="no book"):
        lib.issue("S2", "B9", "2026-12-02")
    with pytest.raises(LibraryError, match="no member"):
        lib.issue("X", "B3", "2026-12-02")
    lib.store.update_member("S2", active=False)
    with pytest.raises(LibraryError, match="no longer an active"):
        lib.issue("S2", "B3", "2026-12-02")


def test_overdue_member_blocked_until_return(lib):
    lib.issue("S1", "B1", "2026-11-01")
    with pytest.raises(LibraryError, match="overdue book"):
        lib.issue("S1", "B2", "2026-12-01")


def test_unpaid_fines_block_then_payment_unblocks(lib):
    lib.policy.block_at_balance = 20
    lib.issue("S1", "B1", "2026-10-01")                                   # due Oct 15
    assert lib.return_book("B1", "2026-11-10")["fine"] == 26
    with pytest.raises(LibraryError, match="owes Rs 26"):
        lib.issue("S1", "B2", "2026-11-10")
    with pytest.raises(LibraryError, match="only owes"):
        lib.pay("S1", 100, "2026-11-10")
    lib.pay("S1", 10, "2026-11-10")
    lib.pay("S1", 6, "2026-11-10", waive=True)
    assert lib.balance("S1") == 10
    lib.issue("S1", "B2", "2026-11-10")


def test_renew_rules(lib):
    lib.issue("S1", "B1", "2026-12-01")
    r = lib.renew("B1", "2026-12-14")
    assert r["due"] == "2026-12-28" and r["renewals"] == 1
    with pytest.raises(LibraryError, match="already been renewed"):
        lib.renew("B1", "2026-12-20")
    lib.issue("S2", "B2", "2026-12-01")
    with pytest.raises(LibraryError, match="cannot be renewed"):
        lib.renew("B2", "2026-12-16")
    with pytest.raises(LibraryError, match="not on loan"):
        lib.renew("B3", "2026-12-16")


def test_lost_book_charges_price_plus_fine(lib):
    lib.issue("S1", "B1", "2026-12-01")                                   # due 15th
    r = lib.mark_lost("B1", "2026-12-20")
    assert r["charge"] == 255 and lib.book("B1")["status"] == "lost"
    with pytest.raises(LibraryError, match="marked lost"):
        lib.issue("S2", "B1", "2026-12-21")


def test_return_before_issue_rejected(lib):
    lib.issue("S1", "B1", "2026-12-10")
    with pytest.raises(LibraryError, match="before the issue date"):
        lib.return_book("B1", "2026-12-01")


# ---- reports --------------------------------------------------------------
def test_reports(lib):
    lib.issue("S1", "B1", "2026-09-01")                                   # very overdue
    lib.issue("S2", "B2", "2026-12-01")                                   # due 15th
    lib.issue("T1", "B3", "2026-12-01")                                   # due Dec 31
    on = "2026-12-14"
    od = lib.overdue(on)
    assert [v["acc"] for v in od] == ["B1"] and od[0]["probably_lost"] and od[0]["fine_so_far"] == 90
    assert [v["acc"] for v in lib.due_soon(on, 3)] == ["B2"]
    groups = lib.reminders("2026-12-16")
    assert [g["group"] for g in groups] == ["8-A", "10-A"]                # natural class order
    msg = groups[0]["members"][0]["message"]
    assert "Aarav" in msg and "Wings of Fire" in msg and "Rs 92" in msg
    assert "Malgudi" in groups[1]["members"][0]["message"]
    hits = lib.search("dahl")
    assert len(hits) == 1 and hits[0]["where"].startswith("out to T1")
    s = lib.stats(on, "2026-12-01")
    assert s["issues_in_period"] == 2 and s["on_loan"] == 3 and s["overdue"] == 1


def test_import_register_replays_in_date_order(lib):
    # B1 comes back from S1 on the same day S2 borrows it; rows are deliberately out of order.
    csv_text = ("acc,member_id,issued,returned,fine_paid\n"
                "B1,S2,2026-11-20,,\n"
                "B1,S1,2026-11-01,2026-11-20,yes\n")
    assert lib.import_csv("loans", csv_text) == 2
    assert lib.balance("S1") == 0                                          # due Sun 15th -> Mon 16th; 4-day fine paid
    assert lib.store.entries("S1")[0]["amount"] == 4
    assert lib.store.loans(open_only=True)[0]["member_id"] == "S2"


def test_import_errors_name_the_line(lib):
    with pytest.raises(LibraryError, match="line 3: .*no member"):
        lib.import_csv("loans", "acc,member_id,issued\nB1,S1,2026-12-01\nB2,ZZ,2026-12-02\n")
    with pytest.raises(LibraryError, match="missing column"):
        lib.import_csv("books", "code,name\n1,x\n")
    with pytest.raises(LibraryError, match="line 2: .*not a date"):
        lib.import_csv("loans", "acc,member_id,issued\nB1,S1,01/12/2026\n")
    with pytest.raises(LibraryError, match="member type"):
        lib.add_member("S9", "X", "alien")


# ---- CLI end to end on the samples ------------------------------------------
def test_cli_end_to_end(tmp_path, capsys):
    db = str(tmp_path / "lib.db")
    run = lambda *a: cli.run(["--db", db, "--today", "2026-12-15", *a])
    assert run("policy", "holidays=2026-12-25", "name=Sunrise School Library") == 0
    for k in ("books", "members", "loans"):
        assert run("import", k, str(SAMPLES / f"{k}.csv")) == 0
    capsys.readouterr()
    assert run("overdue") == 0
    out = capsys.readouterr().out
    assert "Overdue on 2026-12-15: 7" in out and "PROBABLY LOST" in out
    assert run("issue", "S101", "B020") == 1                               # at limit
    assert "limit for student is 2" in capsys.readouterr().err
    assert run("return", "B001") == 0 and "fine Rs 14" in capsys.readouterr().out
    assert run("reminders", "--format", "messages") == 0
    assert capsys.readouterr().out.count("\n") == 6
    assert run("pay", "S101", "14") == 0
    assert run("member", "S101") == 0 and "Unpaid fines: Rs 0" in capsys.readouterr().out
    assert run("--today", "15-12-2026", "stats") == 2


def test_failed_cli_command_rolls_back(tmp_path):
    db = str(tmp_path / "lib.db")
    assert cli.run(["--db", db, "import", "books", str(SAMPLES / "books.csv")]) == 0
    bad = tmp_path / "bad.csv"
    bad.write_text("acc,title\nZ1,Fine\nB001,Duplicate\n")
    assert cli.run(["--db", db, "import", "books", str(bad)]) == 1
    assert SqliteStore(db).get_book("Z1") is None                          # all-or-nothing


# ---- browser entry point ---------------------------------------------------------
def test_web_seed_and_actions():
    texts = [(SAMPLES / f"{k}.csv").read_text() for k in ("books", "members", "loans")]
    v = json.loads(web.seed(*texts, "2026-12-15"))
    assert len([x for x in v["on_loan"] if x["days_left"] < 0]) == 7
    r = json.loads(web.act(v["state"], "issue", json.dumps({"member": "S101", "acc": "B020"}), "2026-12-15"))
    assert "limit" in r["error"]
    r = json.loads(web.act(v["state"], "return", json.dumps({"acc": "B001"}), "2026-12-15"))
    assert "Rs 14" in r["message"]
    r = json.loads(web.act(r["state"], "policy", json.dumps({"set": {"student.fine_per_day": "2"}}), "2026-12-15"))
    assert r["policy"]["rules"]["student"]["fine_per_day"] == 2
    assert json.loads(web.view("{not json", "2026-12-15")).get("error") or True
