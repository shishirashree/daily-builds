"""Settings, with defaults that match the Conventional Commits spec and common team practice.

Read from `[tool.cclint]` in pyproject.toml or from a `.cclint.toml` file (top-level keys).
"""

from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass, field, fields

DEFAULT_TYPES = ("feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert")


class ConfigError(ValueError):
    pass


@dataclass
class Config:
    types: tuple[str, ...] = DEFAULT_TYPES
    scopes: tuple[str, ...] = ()          # empty = any scope allowed
    require_scope: bool = False
    header_max: int = 72
    body_max_line: int = 100
    subject_case: str = "lower"           # "lower", "upper" or "any"
    imperative: bool = True
    allow_fixup: bool = True              # fixup!/squash! are fine locally; CI ranges usually turn this off
    allow_wip: bool = False
    ignore: tuple[str, ...] = ()          # rule ids to switch off
    warnings_as_errors: bool = False

    def is_on(self, rule: str) -> bool:
        return rule not in self.ignore


def from_dict(data: dict) -> Config:
    known = {f.name: f for f in fields(Config)}
    kwargs = {}
    for key, value in data.items():
        name = key.replace("-", "_")
        if name not in known:
            raise ConfigError(f"unknown setting '{key}' (known: {', '.join(sorted(known))})")
        default = getattr(Config(), name)
        if isinstance(default, tuple):
            if isinstance(value, str):
                value = [v.strip() for v in value.split(",") if v.strip()]
            if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
                raise ConfigError(f"'{key}' must be a list of strings")
            value = tuple(value)
        elif isinstance(default, bool):
            if not isinstance(value, bool):
                raise ConfigError(f"'{key}' must be true or false")
        elif isinstance(default, int):
            if not isinstance(value, int) or isinstance(value, bool) or value < 1:
                raise ConfigError(f"'{key}' must be a positive whole number")
        elif isinstance(default, str):
            if value not in ("lower", "upper", "any"):
                raise ConfigError(f"'{key}' must be one of lower, upper, any")
        kwargs[name] = value
    if "types" in kwargs and not kwargs["types"]:
        raise ConfigError("'types' cannot be empty")
    return Config(**kwargs)


def parse_toml(text: str, pyproject: bool = False) -> Config:
    try:
        data = tomllib.loads(text)
    except tomllib.TOMLDecodeError as exc:
        raise ConfigError(f"config is not valid TOML: {exc}") from None
    if pyproject:
        data = data.get("tool", {}).get("cclint", {})
    elif "tool" in data and "cclint" in data.get("tool", {}):
        data = data["tool"]["cclint"]
    return from_dict(data)


def load_config(path: str | None = None, start: str = ".") -> Config:
    """Load an explicit file, else the nearest .cclint.toml / pyproject.toml upwards from `start`."""
    if path:
        with open(path, encoding="utf-8") as fh:
            return parse_toml(fh.read(), pyproject=os.path.basename(path) == "pyproject.toml")
    here = os.path.abspath(start)
    while True:
        for name in (".cclint.toml", "pyproject.toml"):
            candidate = os.path.join(here, name)
            if os.path.isfile(candidate):
                with open(candidate, encoding="utf-8") as fh:
                    text = fh.read()
                if name == "pyproject.toml" and "[tool.cclint]" not in text:
                    continue
                return parse_toml(text, pyproject=name == "pyproject.toml")
        parent = os.path.dirname(here)
        if parent == here or os.path.isdir(os.path.join(here, ".git")):
            return Config()
        here = parent
