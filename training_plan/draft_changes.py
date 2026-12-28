"""What changed between the check the user read and the calendar as it is now.

The planning revision counts every write to the calendar and to the history, including
the ones the sync makes on its own right after a load. Activation therefore compares what
the check showed with what a new check would show, and names the differences.
"""

from __future__ import annotations

from collections import Counter
from datetime import date

# What makes a calendar session a different session to whoever read the check.
SESSION_FIELDS = ("plan_id", "date", "sport", "title", "steps", "short_variant", "is_short_active")
MAX_LINES = 8

_WEEKDAYS = ("lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica")
_MONTHS = ("gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto",
           "settembre", "ottobre", "novembre", "dicembre")


def _day(value: str) -> str:
    day = date.fromisoformat(value)
    return f"{_WEEKDAYS[day.weekday()]} {day.day} {_MONTHS[day.month - 1]}"


def _name(session: dict) -> str:
    return f"«{session['title']}» di {_day(session['date'])}"


def _issue(item) -> tuple[str, str]:
    """(day, message) of a conflict, warning or missing-data entry."""
    if isinstance(item, str):
        return "", item
    return item.get("date") or "", item["message"]


def _new_issues(seen: list, now: list, label: str) -> list[str]:
    """Only what appeared: whatever made an entry disappear is reported by itself, if it matters."""
    added = Counter(map(_issue, now)) - Counter(map(_issue, seen))
    return [f"{label}{f' ({_day(day)})' if day else ''}: {message}" for day, message in sorted(added.elements())]


def _programs(seen: dict, now: dict, target_id) -> tuple[list[str], set]:
    before = {p["id"]: p for p in seen["impact"]["programs"]}
    lines, toggled = [], set()
    for program in now["impact"]["programs"]:
        old = before.get(program["id"])
        if old is None:
            continue
        if old["is_active"] != program["is_active"]:
            toggled.add(program["id"])
            lines.append(f"Il programma «{program['name']}» ora è {'acceso' if program['is_active'] else 'spento'}")
        if program["id"] == target_id and old["name"] != program["name"]:
            lines.append(f"Il programma di destinazione ora si chiama «{program['name']}»")
    return lines, toggled


def _sessions(seen: dict, now: dict, toggled: set) -> list[str]:
    def index(review):
        return {s["id"]: (bucket, s) for bucket in ("removed", "preserved") for s in review["impact"][bucket]}

    before, after = index(seen), index(now)
    lines = []
    for key in sorted(before.keys() | after.keys(), key=lambda k: ((after.get(k) or before[k])[1]["date"], k)):
        old_bucket, old = before.get(key, (None, None))
        new_bucket, new = after.get(key, (None, None))
        if old is None:
            if new["plan_id"] not in toggled:
                lines.append(f"Nel calendario ora c’è anche {_name(new)}" + (", che verrà tolta" if new_bucket == "removed" else ""))
        elif new is None:
            if old["plan_id"] not in toggled:
                lines.append(f"{_name(old)} non è più nel calendario")
        elif old_bucket != new_bucket:
            lines.append(f"{_name(new)} " + ("ora verrà tolta" if new_bucket == "removed" else "non viene più tolta"))
        elif any(old.get(field) != new.get(field) for field in SESSION_FIELDS):
            lines.append(f"È cambiata {_name(new)}")
    return lines


def seen(review: dict, *, target_id=None) -> dict:
    """What `describe` compares, as data: equal when the user would read nothing new."""
    def sessions(bucket):
        return [[s["id"], *(s.get(field) for field in SESSION_FIELDS)] for s in review["impact"][bucket]]

    return {
        "programs": [[p["id"], p["is_active"], p["name"] if p["id"] == target_id else None]
                     for p in review["impact"]["programs"]],
        "removed": sessions("removed"), "preserved": sessions("preserved"), "added": review["impact"]["added"],
        **{key: sorted(map(_issue, review[key])) for key in ("conflicts", "warnings", "missing_data")},
    }


def describe(seen: dict, now: dict, seen_basis: dict, basis: dict, *, target_id=None) -> list[str]:
    """One line per difference the user should read before confirming; empty when none."""
    lines, toggled = _programs(seen, now, target_id)
    lines += _sessions(seen, now, toggled)
    if seen["impact"]["added"] != now["impact"]["added"]:
        lines.append("Le sedute proposte sono cambiate")
    if seen_basis["goal"] != basis["goal"]:
        lines.append("L’obiettivo collegato è cambiato")
    if seen_basis["adopts_goal"] != basis["adopts_goal"]:
        lines.append("È cambiato l’obiettivo del programma di destinazione")
    lines += _new_issues(seen["conflicts"], now["conflicts"], "Nuovo problema")
    lines += _new_issues(seen["warnings"], now["warnings"], "Nuovo avviso")
    lines += _new_issues(seen["missing_data"], now["missing_data"], "Ora non posso controllare")
    lines = list(dict.fromkeys(lines))
    if len(lines) > MAX_LINES:
        lines = [*lines[:MAX_LINES], f"e altre {len(lines) - MAX_LINES} modifiche"]
    return lines
