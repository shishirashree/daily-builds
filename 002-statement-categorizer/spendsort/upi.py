"""Pull a readable counterparty out of cryptic bank narrations.

Examples of what banks actually print, and what we extract:

    UPI/DR/412345678901/SWIGGY/YESB/swiggy@ybl/Payment          -> Swiggy (UPI)
    UPI-ZOMATO LTD-zomato@hdfcbank-HDFC0MERUPI-412345678901-PAY -> Zomato Ltd (UPI)
    POS 416021XXXXXX1234 AMAZON PAY INDIA                        -> Amazon Pay India (CARD)
    NEFT CR-HDFC0000001-ACME TECHNOLOGIES PVT LTD-OCT SALARY      -> Acme Technologies Pvt Ltd (NEFT)
    ATW-512345XXXXXX1234-S1ANBG12-BANGALORE                      -> ATM withdrawal (ATM)
"""

from __future__ import annotations

import re
from dataclasses import dataclass

CHANNELS = [
    ("UPI", r"\bUPI\b"),
    ("ATM", r"^(?:ATW|NWD|EAW|ATM)\b|\bATM\b|CASH WDL|CASH WITHDRAWAL"),
    ("CARD", r"^(?:POS|ECOM|PCD|VPS|IPS|ME DC|DC)\b|\bDEBIT CARD\b"),
    ("AUTODEBIT", r"^(?:ACH|NACH|ECS|SI)\b|\bNACH\b|\bACH D\b"),
    ("NEFT", r"\bNEFT\b"),
    ("IMPS", r"\bIMPS\b|\bMMT\b"),
    ("RTGS", r"\bRTGS\b"),
    ("CHEQUE", r"\bCHQ\b|\bCHEQUE\b|\bCLG\b"),
    ("INTEREST", r"\bINT(?:EREST)?[ .]?(?:PD|PAID|CREDIT)\b|\bINTEREST\b"),
]

# Words that carry no information about who the money went to.
NOISE_WORDS = {
    "upi", "dr", "cr", "p2a", "p2m", "pos", "ecom", "atw", "nwd", "eaw", "neft", "imps", "rtgs", "mmt",
    "ach", "nach", "ecs", "to", "by", "transfer", "trf", "d", "c", "inb", "mob", "ib", "txn", "ref",
    "pcd", "vps", "ips", "me", "dc",
}
NOISE_TOKENS = {
    "payment", "pay", "paid", "payment from phone", "upi payment", "collect", "collect request",
    "sent using paytm upi", "upi intent", "pay to merchant", "na", "null", "nil", "others", "other",
}
BANK_CODES = {
    "yesb", "sbin", "hdfc", "icic", "utib", "axis", "punb", "kkbk", "barb", "cnrb", "ubin", "idib",
    "pytm", "idfb", "indb", "fdrl", "ioba", "mahb", "cbin", "ucba", "kvbl", "rbl", "aubl", "esfb",
    "airp", "jiop", "ibkl", "sibl", "tmbl", "kark", "citi", "scbl", "hsbc", "dbss", "ratn",
}
IFSC = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$", re.I)


@dataclass
class NarrationInfo:
    payee: str
    vpa: str
    channel: str


def detect_channel(text: str) -> str:
    upper = text.upper()
    for name, pattern in CHANNELS:
        if re.search(pattern, upper):
            return name
    return "OTHER"


def _junk_word(w: str) -> bool:
    lw = w.lower().strip(".:,#*")
    if not lw or lw in NOISE_WORDS:
        return True
    digits = sum(ch.isdigit() for ch in lw)
    # reference numbers, masked cards (XXXX1234), terminal ids (S1ANBG12)
    return digits >= 2 or bool(re.fullmatch(r"x{2,}\w*", lw))


def _clean_token(tok: str) -> str:
    tok = tok.strip()
    if not tok or "@" in tok or IFSC.match(tok):
        return ""
    low = tok.lower()
    if low in NOISE_TOKENS or low in BANK_CODES or re.search(r"\bbank(?: ltd)?$", low):
        return ""
    low = re.sub(r"^(?:paid via|payment (?:to|for|from)|sent to|received from)\s+", "", low)
    words = tok.split()[len(tok.split()) - len(low.split()):]
    kept = [w for w in words if not _junk_word(w)]
    while kept and kept[0].lower() in NOISE_WORDS:
        kept.pop(0)
    name = " ".join(kept).strip(" .:-")
    if sum(ch.isalpha() for ch in name) < 2 or name.lower() in NOISE_TOKENS:
        return ""
    return name


def _prettify(name: str) -> str:
    if name.isupper() or name.islower():
        name = " ".join(w.capitalize() for w in name.split())
    return name


def parse_narration(text: str) -> NarrationInfo:
    channel = detect_channel(text)
    vpa_match = re.search(r"[\w.]+@[a-z][a-z0-9.]*", text, flags=re.I)
    vpa = vpa_match.group(0).lower() if vpa_match else ""
    if channel == "ATM":
        return NarrationInfo("ATM withdrawal", vpa, channel)
    stripped = text.replace(vpa_match.group(0), " ") if vpa_match else text
    tokens = re.split(r"[/|*]|-", stripped)
    payee = ""
    for tok in tokens:
        payee = _clean_token(tok)
        if payee:
            break
    if not payee and vpa:
        handle = re.sub(r"[\d._\-]+", " ", vpa.split("@")[0]).strip()
        payee = handle if len(handle) >= 2 else vpa
    return NarrationInfo(_prettify(payee) if payee else "", vpa, channel)
