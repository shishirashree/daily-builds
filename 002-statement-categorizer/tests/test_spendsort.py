import json
import sys
from datetime import date
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from spendsort import build_rules, categorize, category_flags, load_statement  # noqa: E402
from spendsort.cli import main  # noqa: E402
from spendsort.report import fmt_money, suggest_rules, summarize, to_csv  # noqa: E402
from spendsort.rules import RuleError, parse_rules  # noqa: E402
from spendsort.statement import StatementError, parse_amount, parse_date  # noqa: E402
from spendsort.upi import parse_narration  # noqa: E402
from spendsort.web import run  # noqa: E402

SAMPLES = ROOT / "samples"


# ---------- amounts and dates ----------

@pytest.mark.parametrize("text,expected", [
    ("1,23,456.78", (12345678, "")),
    ("₹ 500", (50000, "")),
    ("Rs.250.5", (25050, "")),
    ("500.00 Dr", (50000, "dr")),
    ("1,000 CR", (100000, "cr")),
    ("(75.25)", (-7525, "")),
    ("-40", (-4000, "")),
    ("", (0, "")),
    ("  ", (0, "")),
])
def test_parse_amount(text, expected):
    assert parse_amount(text) == expected


@pytest.mark.parametrize("bad", ["abc", "12..5", "NaN", "1e999x"])
def test_parse_amount_rejects_garbage(bad):
    with pytest.raises(ValueError):
        parse_amount(bad)


@pytest.mark.parametrize("text,expected", [
    ("05/10/26", date(2026, 10, 5)),
    ("05/10/2026", date(2026, 10, 5)),
    ("05-10-2026", date(2026, 10, 5)),
    ("2026-10-05", date(2026, 10, 5)),
    ("2026-10-05 14:22:01", date(2026, 10, 5)),
    ("05 Oct 2026", date(2026, 10, 5)),
    ("05-Oct-26", date(2026, 10, 5)),
    ("05/10/2026 09:15 AM", date(2026, 10, 5)),
])
def test_parse_date_day_first(text, expected):
    assert parse_date(text) == expected


def test_parse_date_rejects_non_dates():
    assert parse_date("Opening Balance") is None
    assert parse_date("") is None
    assert parse_date("31/02/2026") is None


# ---------- narration parsing ----------

@pytest.mark.parametrize("narration,payee,channel,vpa", [
    ("UPI/DR/412345678901/SWIGGY/YESB/swiggy@ybl/Payment", "Swiggy", "UPI", "swiggy@ybl"),
    ("UPI-ZOMATO LTD-zomato@hdfcbank-HDFC0MERUPI-412345678901-PAYMENT FROM PHONE", "Zomato Ltd", "UPI", "zomato@hdfcbank"),
    ("POS 416021XXXXXX1234 AMAZON PAY INDIA", "Amazon Pay India", "CARD", ""),
    ("NEFT CR-HDFC0000001-ACME TECHNOLOGIES PVT LTD-OCT SALARY", "Acme Technologies Pvt Ltd", "NEFT", ""),
    ("ATW-512345XXXXXX1234-S1ANBG12-BANGALORE", "ATM withdrawal", "ATM", ""),
    ("TO TRANSFER-UPI/DR/434312345678/Rahul Sharma/SBIN/rahul.s@okaxis/UPI--", "Rahul Sharma", "UPI", "rahul.s@okaxis"),
    ("IMPS-412345678901-PRIYA NAIR-ICIC-XXXXXXX1234-rent", "Priya Nair", "IMPS", ""),
    ("ACH D- BAJAJ FINANCE LTD-12345678", "Bajaj Finance Ltd", "AUTODEBIT", ""),
    ("BY TRANSFER-NEFT*HDFC0000001*N305261234*GLOBEX SOLUTIONS-SALARY", "Globex Solutions", "NEFT", ""),
    ("UPI/412345678901/Paid via CRED/cred.club@axisb/AXIS BANK", "Cred", "UPI", "cred.club@axisb"),
])
def test_parse_narration(narration, payee, channel, vpa):
    info = parse_narration(narration)
    assert (info.payee, info.channel, info.vpa) == (payee, channel, vpa)


def test_narration_falls_back_to_upi_id():
    info = parse_narration("UPI/412345678901/UPI/9876543210@ybl/Payment")
    assert info.vpa == "9876543210@ybl"
    assert info.payee == "9876543210@ybl"


# ---------- statement layouts ----------

DEBIT_CREDIT = """Some Bank Ltd
Account: XXXX1234

Date,Narration,Ref,Withdrawal Amt.,Deposit Amt.,Closing Balance
01/10/26,UPI-SWIGGY-swiggy@ybl-YESB0YBLUPI-123456789012-PAY,1,250.00,,1000.00
02/10/26,NEFT CR-HDFC0000001-ACME LTD-SALARY,2,,"50,000.00",51000.00
Closing balance,,,,,51000.00
"""


def test_debit_credit_layout_with_preamble_and_footer():
    st = load_statement(DEBIT_CREDIT)
    assert [t.amount for t in st.transactions] == [-25000, 5000000]
    assert st.transactions[0].line == 5
    assert st.columns["debit"] == "Withdrawal Amt."
    assert len(st.skipped) == 1 and st.skipped[0][0] == 7


def test_single_amount_with_type_column():
    text = "Transaction Date,Description,Amount (INR),Dr/Cr\n2026-10-01,Swiggy,250,DR\n2026-10-02,Refund Swiggy,50,CR\n"
    assert [t.amount for t in load_statement(text).transactions] == [-25000, 5000]


def test_single_amount_with_suffix_and_signed():
    text = "Date;Particulars;Amount\n01-10-2026;Uber;120.50 Dr\n02-10-2026;Salary;1000 Cr\n03-10-2026;Ola;-80\n"
    assert [t.amount for t in load_statement(text).transactions] == [-12050, 100000, -8000]


def test_tab_separated_and_bom():
    text = "﻿Txn Date\tDescription\tDebit\tCredit\n01 Oct 2026\tZepto\t99.00\t\n"
    st = load_statement(text)
    assert st.transactions[0].amount == -9900
    assert st.transactions[0].date == date(2026, 10, 1)


def test_bad_amount_reports_line_number():
    text = "Date,Narration,Debit,Credit\n01/10/26,Swiggy,abc,\n"
    with pytest.raises(StatementError, match="line 2"):
        load_statement(text)


def test_both_debit_and_credit_is_an_error():
    with pytest.raises(StatementError, match="both a debit and a credit"):
        load_statement("Date,Narration,Debit,Credit\n01/10/26,X,10,20\n")


@pytest.mark.parametrize("text,msg", [
    ("", "empty"),
    ("name,age\nasha,30\n", "header row"),
    ("Date,Narration,Debit,Credit\nfoo,bar,1,\n", "no transactions"),
])
def test_unusable_statements(text, msg):
    with pytest.raises(StatementError, match=msg):
        load_statement(text)


def test_zero_rows_are_skipped():
    st = load_statement("Date,Narration,Debit,Credit\n01/10/26,X,0.00,\n02/10/26,Y,5,\n")
    assert len(st.transactions) == 1 and st.skipped[0][1] == "zero amount"


# ---------- rules ----------

def _cat(text_rows, rules_text, defaults=False):
    st = load_statement("Date,Narration,Debit,Credit\n" + text_rows)
    rules = build_rules(rules_text, use_defaults=defaults)
    categorize(st.transactions, rules)
    return st.transactions, category_flags(rules)


def test_word_match_respects_word_boundaries():
    txns, _ = _cat("01/10/26,UPI-OLA CABS-ola@ybl,100,\n02/10/26,UPI-COCA COLA STORE-cc@ybl,50,\n", "Transport: ola")
    assert [t.category for t in txns] == ["Transport", "Uncategorized"]


def test_first_match_wins_and_user_rules_beat_defaults():
    txns, _ = _cat("01/10/26,UPI-AMAZON PRIME-amazon@apl,179,\n", "Treats: amazon", defaults=True)
    assert txns[0].category == "Treats"
    txns, _ = _cat("01/10/26,UPI-AMAZON PRIME-amazon@apl,179,\n", "", defaults=True)
    assert txns[0].category == "Subscriptions"


def test_conditions_payee_vpa_channel_amount_and_regex():
    rows = (
        "01/10/26,IMPS-412345678901-PRIYA NAIR-ICIC-flat,18000,\n"
        "02/10/26,IMPS-412345678902-PRIYA NAIR-ICIC-coffee,200,\n"
        "03/10/26,UPI-SELF-me@okhdfcbank-HDFC0000001-1234,5000,\n"
        "04/10/26,UPI-MILKMAN-98450@ybl-YESB0YBLUPI-1234,60,\n"
        "05/10/26,ATW-512345XXXXXX1234-S1AN-BLR,2000,\n"
    )
    rules = (
        "Rent: payee=priya nair & amount>=10000\n"
        "Own accounts (skip): vpa=me@okhdfcbank\n"
        "Milk: vpa=@ybl & amount<100\n"
        "Cash: channel=atm\n"
        "Other: re:^IMPS-\\d{12}\n"
    )
    txns, flags = _cat(rows, rules)
    assert [t.category for t in txns] == ["Rent", "Other", "Own accounts", "Milk", "Cash"]
    assert flags["Own accounts"] == "skip"


def test_in_and_out_flags_limit_direction():
    rows = "01/10/26,NEFT-ACME SALARY,,1000\n02/10/26,UPI-SALARY ADVANCE REPAY-x@ybl,300,\n"
    txns, _ = _cat(rows, "Salary (in): salary")
    assert [t.category for t in txns] == ["Salary", "Uncategorized"]


def test_regex_with_commas_in_braces():
    rules = parse_rules(r"Refs: re:\d{3,4}X, swiggy")
    assert [r.term for r in rules] == [r"re:\d{3,4}X", "swiggy"]


@pytest.mark.parametrize("text,msg", [
    ("just some words", "expected 'Category: term"),
    ("Food:", "no terms"),
    ("Food: re:(unclosed", "bad regular expression"),
    ("Big: amount>lots", "not a number"),
    ("Uncategorized: x", "reserved"),
])
def test_rule_errors_are_clear(text, msg):
    with pytest.raises(RuleError, match=msg):
        parse_rules(text)


def test_builtin_rules_parse():
    assert len(build_rules("", True)) > 100


# ---------- summary ----------

def test_summary_nets_refunds_and_skips_own_transfers():
    rows = (
        "01/10/26,UPI-FLIPKART-fk@axis,1000,\n"
        "05/10/26,UPI-FLIPKART REFUND-fk@axis,,300\n"
        "06/10/26,NEFT-ACME SALARY,,5000\n"
        "07/10/26,UPI-SELF-me@okhdfcbank,2000,\n"
        "08/10/26,UPI-FRIEND-f@ybl,,150\n"
        "01/11/26,UPI-FLIPKART-fk@axis,50,\n"
    )
    txns, flags = _cat(rows, "Shopping: flipkart\nSalary (in): salary\nMine (skip): vpa=me@okhdfcbank")
    oct_, nov = summarize(txns, flags)
    assert oct_.spent == {"Shopping": 70000}
    assert oct_.received == {"Salary": 500000, "Other money in": 15000}
    assert oct_.skipped == 200000
    assert nov.month == "2026-11" and nov.total_spent == 5000


def test_suggestions_rank_uncategorized_by_money():
    rows = "01/10/26,UPI-MEENA TAILORS-m@paytm,850,\n02/10/26,UPI-KIRAN-k@ybl,100,\n03/10/26,UPI-KIRAN-k@ybl,100,\n"
    txns, _ = _cat(rows, "")
    s = suggest_rules(txns)
    assert [(x.payee, x.count, x.total) for x in s] == [("Meena Tailors", 1, 85000), ("Kiran", 2, 20000)]
    assert s[0].rule.endswith("payee=Meena Tailors")
    # the suggested rule line actually works when pasted
    txns2, _ = _cat("01/10/26,UPI-MEENA TAILORS-m@paytm,850,\n", s[0].rule.replace("Category name here", "Clothes"))
    assert txns2[0].category == "Clothes"


@pytest.mark.parametrize("paise,expected", [
    (0, "₹0.00"), (5, "₹0.05"), (99999, "₹999.99"), (100000, "₹1,000.00"),
    (12345678, "₹1,23,456.78"), (-1234567890, "-₹1,23,45,678.90"),
])
def test_indian_grouping(paise, expected):
    assert fmt_money(paise) == expected


def test_csv_export_round_trips():
    txns, _ = _cat('01/10/26,"UPI-A, B-x@ybl",10.5,\n', "")
    import csv
    import io
    rows = list(csv.reader(io.StringIO(to_csv(txns))))
    assert rows[0][:2] == ["date", "description"]
    assert rows[1] == ["2026-10-01", "UPI-A, B-x@ybl", "A, B", "x@ybl", "UPI", "-10.50", "Uncategorized", ""]


# ---------- samples, CLI and web entry point ----------

def test_hdfc_sample_end_to_end():
    st = load_statement((SAMPLES / "hdfc_style_sample.csv").read_text(encoding="utf-8"))
    user = (SAMPLES / "my_rules.txt").read_text(encoding="utf-8")
    rules = build_rules(user)
    categorize(st.transactions, rules)
    months = summarize(st.transactions, category_flags(rules))
    assert [m.month for m in months] == ["2026-09", "2026-10", "2026-11"]
    assert all(m.received["Salary"] == 8500000 for m in months)
    assert months[2].skipped == 1000000  # the transfer to own savings
    # the sample rules deliberately leave one local shop for the "needs a rule" demo
    left = {t.payee for t in st.transactions if t.category == "Uncategorized" and t.amount < 0}
    assert left == {"Shree Ganesh Stores"}


def test_hdfc_sample_amounts_match_balance_column():
    import csv
    lines = (SAMPLES / "hdfc_style_sample.csv").read_text(encoding="utf-8").splitlines()
    rows = [r for r in csv.reader(lines[5:]) if r and r[0][:1].isdigit()]
    st = load_statement("\n".join(lines))
    first_balance = int(round(float(rows[0][6]) * 100)) - st.transactions[0].amount
    running = first_balance
    for row, t in zip(rows, st.transactions):
        running += t.amount
        assert running == int(round(float(row[6]) * 100))


def test_cli_text_and_formats(capsys, tmp_path):
    assert main([str(SAMPLES / "sbi_style_sample.csv")]) == 0
    out = capsys.readouterr().out
    assert "November 2026" in out and "Rent & housing" in out and "payee=Meena Tailors" in out
    assert main([str(SAMPLES / "sbi_style_sample.csv"), "-f", "json"]) == 0
    data = json.loads(capsys.readouterr().out)
    assert data["months"][0]["received"]["Salary"] == 5200000
    dest = tmp_path / "out.csv"
    assert main([str(SAMPLES / "sbi_style_sample.csv"), "-f", "csv", "-o", str(dest)]) == 0
    assert dest.read_text(encoding="utf-8").count("\n") == 10


def test_cli_month_filter_and_errors(capsys, tmp_path):
    assert main([str(SAMPLES / "hdfc_style_sample.csv"), "-m", "2026-10", "-f", "markdown"]) == 0
    out = capsys.readouterr().out
    assert "October 2026" in out and "September" not in out
    assert main([str(SAMPLES / "hdfc_style_sample.csv"), "-m", "2025-01"]) == 1
    assert main([str(tmp_path / "missing.csv")]) == 2
    bad_rules = tmp_path / "r.txt"
    bad_rules.write_text("oops\n")
    assert main([str(SAMPLES / "sbi_style_sample.csv"), "-r", str(bad_rules)]) == 1
    assert "rules line 1" in capsys.readouterr().err


def test_cli_init_rules(tmp_path):
    dest = tmp_path / "rules.txt"
    assert main(["--init-rules", str(dest)]) == 0
    assert len(parse_rules(dest.read_text(encoding="utf-8"))) > 100
    assert main(["--init-rules", str(dest)]) == 2  # never overwrites


def test_web_run():
    out = json.loads(run((SAMPLES / "sbi_style_sample.csv").read_text(encoding="utf-8"), "Clothes: payee=Meena Tailors"))
    assert out["months"][0]["spent"]["Clothes"] == 85000
    assert out["columns"]["date"] == "Txn Date"
    assert json.loads(run("nonsense", ""))["error"]
    assert "rules line 1" in json.loads(run((SAMPLES / "sbi_style_sample.csv").read_text(), "bad"))["error"]


def test_web_page_embeds_current_sample_result():
    """index.html shows SAMPLE_RESULT before Pyodide loads; it must match the real engine output."""
    import html
    import re

    page = (ROOT / "index.html").read_text(encoding="utf-8")
    embedded = re.search(r"const SAMPLE_RESULT = (\{.*?\});\n", page).group(1).replace("<\\/", "</")
    stmt = html.unescape(re.search(r'<textarea id="stmt"[^>]*>(.*?)</textarea>', page, re.S).group(1))
    rules = html.unescape(re.search(r'<textarea id="rules"[^>]*>(.*?)</textarea>', page, re.S).group(1))
    assert stmt == (SAMPLES / "hdfc_style_sample.csv").read_text(encoding="utf-8")
    assert rules == (SAMPLES / "my_rules.txt").read_text(encoding="utf-8")
    assert json.loads(embedded) == json.loads(run(stmt, rules, True))
