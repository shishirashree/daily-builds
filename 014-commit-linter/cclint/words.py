"""Small word lists: imperative-mood detection, type aliases and type inference.

Kept as data, not a dictionary download, so the hook stays instant and works offline.
"""

from __future__ import annotations

# Base verbs commonly used to start a commit subject.
VERBS = """
add adjust allow apply avoid bump build cache change check clarify clean cleanup close configure
convert copy correct create debounce default define delete deprecate disable document downgrade
drop enable ensure expose extract fix format generate guard handle hide ignore implement improve
include increase initialize inline install integrate introduce limit link load log lower make
mark merge migrate mock move normalize optimize parse patch pin polish prefer prepare prevent print
raise read rebase redirect reduce refactor reformat release remove rename reorder replace require
reset resolve restore restructure retry return revert rewrite run sanitize save set show simplify
skip sort speed split start stop store strip support switch sync tidy track translate trim tweak
unify update upgrade use validate wrap write
""".split()

IRREGULAR = {
    "made": "make", "wrote": "write", "written": "write", "built": "build", "ran": "run",
    "began": "begin", "brought": "bring", "chose": "choose", "did": "do", "done": "do",
    "got": "get", "kept": "keep", "led": "lead", "left": "leave", "put": "put", "split": "split",
    "threw": "throw", "took": "take", "undid": "undo", "rewrote": "rewrite", "sped": "speed",
}

CONSONANTS = set("bcdfghjklmnpqrstvwxz")


def _forms(base: str) -> set[str]:
    forms = set()
    if base.endswith(("s", "x", "z", "ch", "sh")):
        forms.add(base + "es")
    elif base.endswith("y") and base[-2:-1] not in "aeiou":
        forms.add(base[:-1] + "ies")
    else:
        forms.add(base + "s")
    if base.endswith("e"):
        forms.update({base + "d", base[:-1] + "ing"})
    elif base.endswith("y") and base[-2:-1] not in "aeiou":
        forms.update({base[:-1] + "ied", base + "ing"})
    else:
        forms.update({base + "ed", base + "ing"})
        # short verbs ending consonant-vowel-consonant double the last letter: drop -> dropped
        if (len(base) <= 4 and base[-1] in CONSONANTS and base[-1] not in "wxy"
                and base[-2:-1] in set("aeiou") and base[-3:-2] in CONSONANTS):
            forms.update({base + base[-1] + "ed", base + base[-1] + "ing"})
    return forms


NON_IMPERATIVE: dict[str, str] = {}
for _b in VERBS:
    for _f in _forms(_b):
        NON_IMPERATIVE.setdefault(_f, _b)
for _f, _b in IRREGULAR.items():
    if _f != _b:
        NON_IMPERATIVE[_f] = _b
NON_IMPERATIVE.pop("process", None)

# Words people write instead of a valid type.
TYPE_ALIASES = {
    "feature": "feat", "features": "feat", "new": "feat", "add": "feat", "added": "feat", "enhancement": "feat",
    "bug": "fix", "bugfix": "fix", "hotfix": "fix", "fixed": "fix", "fixes": "fix", "patch": "fix",
    "doc": "docs", "documentation": "docs", "readme": "docs",
    "tests": "test", "testing": "test", "spec": "test",
    "refactoring": "refactor", "refact": "refactor", "cleanup": "refactor",
    "performance": "perf", "optimization": "perf", "optimisation": "perf",
    "deps": "build", "dep": "build", "dependencies": "build", "release": "chore", "misc": "chore",
    "config": "chore", "chores": "chore", "formatting": "style", "lint": "style", "styles": "style",
    "reverts": "revert", "reverted": "revert",
}

# First-word (base form) -> likely type, used to suggest a header for non-conventional messages.
INFER_TYPE = {
    "fix": "fix", "resolve": "fix", "correct": "fix", "patch": "fix", "prevent": "fix", "handle": "fix",
    "guard": "fix", "avoid": "fix", "restore": "fix",
    "add": "feat", "implement": "feat", "create": "feat", "introduce": "feat", "support": "feat",
    "allow": "feat", "enable": "feat", "expose": "feat", "integrate": "feat", "show": "feat",
    "document": "docs", "clarify": "docs",
    "refactor": "refactor", "rename": "refactor", "move": "refactor", "restructure": "refactor",
    "simplify": "refactor", "extract": "refactor", "inline": "refactor", "unify": "refactor",
    "split": "refactor", "rewrite": "refactor", "remove": "refactor", "delete": "refactor", "drop": "refactor",
    "optimize": "perf", "speed": "perf", "cache": "perf", "debounce": "perf", "reduce": "perf",
    "format": "style", "reformat": "style", "tidy": "style", "polish": "style",
    "test": "test", "mock": "test",
    "bump": "build", "upgrade": "build", "downgrade": "build", "pin": "build", "install": "build",
    "revert": "revert", "release": "chore", "configure": "chore", "clean": "chore", "cleanup": "chore",
}
KEYWORD_TYPE = (
    ("readme", "docs"), ("docs", "docs"), ("documentation", "docs"), ("typo", "docs"), ("comment", "docs"),
    ("test", "test"), ("spec", "test"), ("ci", "ci"), ("workflow", "ci"), ("pipeline", "ci"),
    ("github actions", "ci"), ("dependency", "build"), ("dependencies", "build"), ("deps", "build"),
    ("dockerfile", "build"), ("bug", "fix"), ("crash", "fix"), ("error", "fix"), ("broken", "fix"),
    ("lint", "style"), ("whitespace", "style"), ("performance", "perf"), ("faster", "perf"),
)

# Subjects that say nothing about the change.
VAGUE = {
    "fix", "fixes", "fixed", "update", "updates", "updated", "change", "changes", "changed", "stuff",
    "misc", "wip", "work", "tmp", "temp", "test", "testing", "minor", "minor changes", "small fix",
    "small fixes", "cleanup", "refactor", "improvements", "tweaks", "more", "done", "asdf", "commit",
    "bug fix", "bugfix", "fix bug", "fix bugs", "update code", "code changes", "final", "final changes",
}


def edit_distance(a: str, b: str) -> int:
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def suggest_type(word: str, allowed: tuple[str, ...]) -> str | None:
    w = word.lower()
    if w in allowed:
        return w
    alias = TYPE_ALIASES.get(w)
    if alias in allowed:
        return alias
    best = min(allowed, key=lambda t: (edit_distance(w, t), t))
    limit = 1 if len(w) <= 3 else 2
    if edit_distance(w, best) <= limit:
        return best
    for t in allowed:  # "features" -> "feat", "documentation" -> "docs"
        if len(w) > len(t) and w.startswith(t[:3]) and t[:3] == w[:3] and len(t) >= 3:
            if w.startswith(t) or (t == "docs" and w.startswith("doc")):
                return t
    return None


def infer_type(subject: str, allowed: tuple[str, ...]) -> str:
    words = subject.lower().split()
    if words:
        first = words[0].strip(".,:;!")
        base = NON_IMPERATIVE.get(first, first)
        t = INFER_TYPE.get(base)
        if t in allowed:
            return t
    low = " " + subject.lower() + " "
    for kw, t in KEYWORD_TYPE:
        if (" " + kw) in low and t in allowed:
            return t
    for fallback in ("chore", "fix", "feat"):
        if fallback in allowed:
            return fallback
    return allowed[0]
