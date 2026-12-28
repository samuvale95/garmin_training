"""The one place that decides whether a stored session's steps can be read.

Earlier releases stored any text as step type and unit and copied the old JSON array as it
was. A session that fails here is shown without its steps (`plan_store._out`) and is not
sent to Garmin; its row is left as written. The runbook counts the same rows in SQL
(docs/RILASCIO_DB_FIRST.md): change the two together.
"""

from __future__ import annotations

import logging
import math
from typing import Any

from .models import MAX_SAVED_REPETITIONS, SUPPORTED_DURATION_TYPES, SUPPORTED_STEP_TYPES

logger = logging.getLogger(__name__)

WARNING = "Non riesco a leggere le fasi di questa seduta. Aggiungile di nuovo oppure eliminala."
_CEILING = 1_000_000_000
_logged: set[tuple[str, str]] = set()


def _number(value: Any) -> bool:
    return (isinstance(value, (int, float)) and not isinstance(value, bool)
            and abs(value) <= _CEILING and math.isfinite(value))


def _pair(value: Any, keys: tuple[str, str]) -> bool:
    return isinstance(value, dict) and set(value) == set(keys) and all(_number(value[k]) for k in keys)


def _step_problem(step: Any) -> str | None:
    if step.get("type") not in SUPPORTED_STEP_TYPES:
        return "tipo"
    if step.get("duration_type") not in SUPPORTED_DURATION_TYPES:
        return "unita"
    if not _number(step.get("duration_value")) or step["duration_value"] < 0:
        return "durata"
    pace = step.get("target_pace")
    if pace is not None and not (_pair(pace, ("slower_sec_per_km", "faster_sec_per_km"))
                                 and all(v > 0 and v == int(v) for v in pace.values())):
        return "passo"
    if any(step.get(k) is not None and not _pair(step[k], ("low", "high"))
           for k in ("target_power", "target_hr", "target_cadence")):
        return "target"
    if any(not isinstance(step.get(k), (str, type(None))) for k in ("note", "exercise", "stroke", "equipment")):
        return "testo"
    return None


def _steps_problem(steps: Any, *, inside_block: bool = False) -> str | None:
    if steps is None:
        return None
    if not isinstance(steps, list):
        return "forma"
    for item in steps:
        if not isinstance(item, dict):
            return "forma"
        if "reps" not in item:
            problem = _step_problem(item)
        elif inside_block or type(item["reps"]) is not int or not 1 <= item["reps"] <= MAX_SAVED_REPETITIONS:
            problem = "ripetizioni"
        else:
            problem = _steps_problem(item.get("steps"), inside_block=True)
        if problem:
            return problem
    return None


def variant_problem(variant: Any) -> str | None:
    if variant is None:
        return None
    if (not isinstance(variant, dict) or not isinstance(variant.get("title"), str)
            or not isinstance(variant.get("description"), (str, type(None)))):
        return "versione-breve"
    return _steps_problem(variant.get("steps"))


def problem(steps: Any, short_variant: Any, session_id: Any = None) -> str | None:
    """A short code for what cannot be read, or None. Logged once per session and process,
    with the row id and the code only."""
    found = _steps_problem(steps) or variant_problem(short_variant)
    if found and session_id is not None and (key := (str(session_id), found)) not in _logged:
        _logged.add(key)
        logger.warning("Seduta %s con fasi illeggibili (%s)", *key)
    return found
