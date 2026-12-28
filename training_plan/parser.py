from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from typing import Any, Callable

import math

import yaml

from . import exercises
from .models import (
    DEFAULT_PACE_TOLERANCE_SECONDS,
    MAX_STEP_REPS,
    SWIM_EQUIPMENT,
    SWIM_EQUIPMENT_ALIASES,
    SWIM_STROKE_ALIASES,
    SWIM_STROKES,
    TargetRange,
    MAX_REPETITIONS,
    MAX_SAVED_REPETITIONS,
    MIN_REPETITIONS,
    NAMED_DISTANCES_KM,
    SUPPORTED_DURATION_TYPES,
    SUPPORTED_SPORTS,
    SUPPORTED_STEP_TYPES,
    PaceTarget,
    RaceGoal,
    RepeatBlock,
    SessionStep,
    ShortVariant,
    Step,
    TrainingSession,
)

_PACE_RE = re.compile(r"^(\d{1,3}):([0-5]\d)$")

# A rejected file is echoed back to whoever sent it: each quoted value and the whole list
# stay short, or a 2 MB title repeated once per step would become a 100 MB answer.
MAX_ERRORS = 100
MAX_ECHO = 80


def _show(value: Any) -> str:
    text = repr(value)
    return text if len(text) <= MAX_ECHO else text[:MAX_ECHO] + "…"


class TrainingPlanValidationError(Exception):
    """Raised when one or more session entries in a training-plan file are invalid."""

    def __init__(self, errors: list[str]):
        self.errors = errors
        super().__init__("\n".join(errors))


def _entry_label(index: int, raw_entry: dict[str, Any]) -> str:
    title = raw_entry.get("title") if isinstance(raw_entry, dict) else None
    return f"entry #{index + 1}" + (f" ({_show(title)})" if title else "")


def _validate_date(index: int, raw_entry: dict[str, Any], errors: list[str]) -> date | None:
    raw_date = raw_entry.get("date")
    if raw_date is None:
        errors.append(f"{_entry_label(index, raw_entry)}: missing required field 'date'")
        return None
    try:
        return datetime.strptime(str(raw_date), "%Y-%m-%d").date()
    except ValueError:
        errors.append(
            f"{_entry_label(index, raw_entry)}: invalid date {_show(raw_date)}, expected format YYYY-MM-DD"
        )
        return None


def _validate_sport(index: int, raw_entry: dict[str, Any], errors: list[str]) -> str | None:
    sport = raw_entry.get("sport")
    if sport is None:
        errors.append(f"{_entry_label(index, raw_entry)}: missing required field 'sport'")
        return None
    if sport not in SUPPORTED_SPORTS:
        errors.append(
            f"{_entry_label(index, raw_entry)}: invalid sport {_show(sport)}, expected one of {SUPPORTED_SPORTS}"
        )
        return None
    return sport


def _validate_title(index: int, raw_entry: dict[str, Any], errors: list[str]) -> str | None:
    title = raw_entry.get("title")
    if not title:
        errors.append(f"{_entry_label(index, raw_entry)}: missing required field 'title'")
        return None
    return str(title)


def _parse_pace_token(token: str) -> int:
    """Parse a single 'M:SS' pace into seconds per kilometre. Raises ValueError."""
    match = _PACE_RE.match(token.strip())
    if not match:
        raise ValueError(f"invalid pace {_show(token.strip())}, expected format M:SS (minutes per km)")
    minutes, seconds = int(match.group(1)), int(match.group(2))
    total = minutes * 60 + seconds
    if total <= 0:
        raise ValueError(f"invalid pace {_show(token.strip())}, must be greater than zero")
    return total


def parse_target_pace(raw: Any, *, saved: bool = False) -> PaceTarget:
    """Parse a 'target_pace' value into a PaceTarget. Raises ValueError if malformed.

    Accepts a single pace ("5:00", widened by DEFAULT_PACE_TOLERANCE_SECONDS in each
    direction since Garmin expects a range) or an explicit range ("5:30-5:00").
    """
    if not isinstance(raw, str):
        raise ValueError(f"invalid target_pace {_show(raw)}, expected a string like '5:00' or '5:30-5:00'")

    tokens = raw.split("-")
    if len(tokens) > 2:
        raise ValueError(f"invalid target_pace {_show(raw)}, expected a single pace or a 'M:SS-M:SS' range")

    try:
        parsed = [_parse_pace_token(token) for token in tokens]
    except ValueError as exc:
        raise ValueError(f"invalid target_pace {_show(raw)}: {exc}") from exc

    if len(parsed) == 1:
        centre = parsed[0]
        return PaceTarget(
            slower_sec_per_km=centre + DEFAULT_PACE_TOLERANCE_SECONDS,
            faster_sec_per_km=centre - DEFAULT_PACE_TOLERANCE_SECONDS,
        )

    first, second = parsed
    if first == second and not saved:
        raise ValueError(f"invalid target_pace {_show(raw)}, the two bounds must differ")
    # Accept either order in the file; slower pace is the larger seconds-per-km.
    return PaceTarget(slower_sec_per_km=max(first, second), faster_sec_per_km=min(first, second))


def _validate_step(label: str, raw_step: Any, errors: list[str], saved: bool = False) -> Step | None:
    step_type = raw_step.get("type") if isinstance(raw_step, dict) else None
    duration_type = raw_step.get("duration_type") if isinstance(raw_step, dict) else None
    duration_value = raw_step.get("duration_value") if isinstance(raw_step, dict) else None
    # Shorthand for strength steps: `reps: 6` means duration_type reps, value 6.
    if isinstance(raw_step, dict) and "reps" in raw_step and duration_type is None and duration_value is None:
        duration_type, duration_value = "reps", raw_step.get("reps")
    # Shorthand for swimming: `meters: 100` is a 0.1 km distance step.
    if isinstance(raw_step, dict) and "meters" in raw_step and duration_type is None and duration_value is None:
        metres = raw_step.get("meters")
        duration_type = "distance"
        duration_value = metres / 1000 if isinstance(metres, (int, float)) and not isinstance(metres, bool) else metres

    if step_type not in SUPPORTED_STEP_TYPES:
        errors.append(f"{label}: invalid or missing 'type', expected one of {SUPPORTED_STEP_TYPES}")
        return None
    if duration_type not in SUPPORTED_DURATION_TYPES:
        errors.append(
            f"{label}: invalid or missing 'duration_type', expected one of {SUPPORTED_DURATION_TYPES}"
        )
        return None
    if not isinstance(duration_value, (int, float)) or isinstance(duration_value, bool) or not math.isfinite(duration_value) or duration_value < 0 or (duration_value == 0 and not saved):
        errors.append(f"{label}: 'duration_value' must be a positive number")
        return None
    if duration_type == "reps" and not saved and (duration_value != int(duration_value) or duration_value > MAX_STEP_REPS):
        errors.append(f"{label}: repetitions must be a whole number between 1 and {MAX_STEP_REPS}")
        return None

    exercise = None
    raw_exercise = raw_step.get("exercise")
    if raw_exercise is not None:
        found = exercises.resolve(str(raw_exercise))
        if found is None and not saved:
            hint = exercises.suggestions(str(raw_exercise))
            errors.append(
                f"{label}: unknown exercise {_show(raw_exercise)}"
                + (f", did you mean {', '.join(hint)}?" if hint else " (use a Garmin catalogue name such as PULL_UP)")
            )
            return None
        exercise = found.key if found else str(raw_exercise)

    target_pace = None
    raw_target_pace = raw_step.get("target_pace")
    if raw_target_pace is not None:
        try:
            target_pace = parse_target_pace(raw_target_pace, saved=saved)
        except ValueError as exc:
            errors.append(f"{label}: {exc}")
            return None

    note = raw_step.get("note") or raw_step.get("label")
    if note is not None:
        note = str(note).strip() or None

    targets = {}
    for key, unit in (("target_power", "W"), ("target_hr", "bpm"), ("target_cadence", "rpm")):
        if raw_step.get(key) is not None:
            band = _parse_range(raw_step.get(key), saved)
            if band is None:
                errors.append(f"{label}: invalid {key} {_show(raw_step.get(key))}, expected a number or a range like '150-175' ({unit})")
                return None
            targets[key] = band

    stroke = _choice(raw_step.get("stroke"), SWIM_STROKES, SWIM_STROKE_ALIASES)
    if raw_step.get("stroke") is not None and stroke is None:
        errors.append(f"{label}: unknown stroke {_show(raw_step.get('stroke'))}, expected one of {', '.join(SWIM_STROKES)} (or libero, dorso, rana, farfalla, misti)")
        return None
    equipment = _choice(raw_step.get("equipment"), SWIM_EQUIPMENT, SWIM_EQUIPMENT_ALIASES)
    if raw_step.get("equipment") is not None and equipment is None:
        errors.append(f"{label}: unknown equipment {_show(raw_step.get('equipment'))}, expected one of {', '.join(SWIM_EQUIPMENT)} (or pinne, palette, tavoletta, pull buoy)")
        return None

    return Step(
        type=step_type,
        duration_type=duration_type,
        duration_value=float(duration_value),
        target_pace=target_pace,
        note=note,
        exercise=exercise,
        stroke=stroke,
        equipment=equipment,
        **targets,
    )


def _parse_range(raw: Any, saved: bool = False) -> TargetRange | None:
    """150 (widened by 5% each way, Garmin wants a band) or "150-175"."""
    if isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        if not math.isfinite(raw) or raw <= 0:
            return None
        return TargetRange(low=round(raw * 0.95), high=round(raw * 1.05))
    parts = str(raw).replace("–", "-").split("-")
    try:
        values = [float(part) for part in parts]
    except ValueError:
        return None
    if len(values) == 1:
        return _parse_range(values[0])
    if len(values) != 2 or not all(map(math.isfinite, values)) or min(values) < 0 or (min(values) == 0 and not saved):
        return None
    return TargetRange(low=min(values), high=max(values))


def _choice(raw: Any, keys: dict, aliases: dict) -> str | None:
    if raw is None:
        return None
    text = str(raw).strip().lower()
    if text in keys:
        return text
    text = aliases.get(text, text.replace(" ", "_"))
    return text if text in keys else None


def _validate_repeat_block(label: str, raw_block: dict[str, Any], errors: list[str], saved: bool = False) -> RepeatBlock | None:
    """A `repeat:`/`steps:` mapping as a `RepeatBlock`, or None (having recorded why).

    A block's own steps are validated exactly like top-level ones -- only nesting a
    block inside a block is refused, since `RepeatBlock` is one level deep by design.
    """
    reps = raw_block.get("repeat")
    if not isinstance(reps, int) or isinstance(reps, bool) or not (1 if saved else MIN_REPETITIONS) <= reps <= (MAX_SAVED_REPETITIONS if saved else MAX_REPETITIONS):
        errors.append(
            f"{label}: 'repeat' must be a whole number between {MIN_REPETITIONS} and {MAX_REPETITIONS}"
        )
        return None

    raw_steps = raw_block.get("steps")
    if not isinstance(raw_steps, list) or not raw_steps:
        errors.append(f"{label}: a repeat block needs a non-empty 'steps' list")
        return None

    steps: list[Step] = []
    for step_index, raw_step in enumerate(raw_steps):
        step_label = f"{label}, step #{step_index + 1}"
        if isinstance(raw_step, dict) and "repeat" in raw_step:
            errors.append(f"{step_label}: repeat blocks cannot be nested inside one another")
            continue
        step = _validate_step(step_label, raw_step, errors, saved)
        if step is not None:
            steps.append(step)

    return RepeatBlock(reps=reps, steps=steps) if steps else None


def _validate_steps(index: int, raw_entry: dict[str, Any], errors: list[str], saved: bool = False) -> list[SessionStep]:
    steps: list[SessionStep] = []
    raw_steps = raw_entry.get("steps", [])
    if not isinstance(raw_steps, list):
        errors.append(f"{_entry_label(index, raw_entry)}: steps must be a list")
        return steps
    for step_index, raw_step in enumerate(raw_steps):
        # A repeat block is told apart from a step by its 'repeat' key: a step never
        # has one, and a block has no 'type'/'duration_*' of its own.
        if isinstance(raw_step, dict) and "repeat" in raw_step:
            label = f"{_entry_label(index, raw_entry)}, block #{step_index + 1}"
            block = _validate_repeat_block(label, raw_step, errors, saved)
            if block is not None:
                steps.append(block)
            continue

        label = f"{_entry_label(index, raw_entry)}, step #{step_index + 1}"
        step = _validate_step(label, raw_step, errors, saved)
        if step is not None:
            steps.append(step)
    return steps


def _validate_goal(raw: dict[str, Any], errors: list[str]) -> RaceGoal | None:
    """The optional top-level `goal:` block, validated as strictly as a session is.

    A goal the file states wrongly is an error, not something to guess at: a race date
    that doesn't parse would otherwise silently become "no goal", and every screen
    downstream would quietly render the no-goal state instead of saying what is wrong.
    """
    raw_goal = raw.get("goal")
    if raw_goal is None:
        return None
    if not isinstance(raw_goal, dict):
        errors.append(f"goal: expected a mapping of fields, got {type(raw_goal).__name__}")
        return None

    goal_errors: list[str] = []

    race_date: date | None = None
    raw_date = raw_goal.get("race_date")
    if raw_date is None:
        goal_errors.append("goal: 'race_date' is required")
    elif isinstance(raw_date, date):
        race_date = raw_date
    else:
        try:
            race_date = date.fromisoformat(str(raw_date))
        except ValueError:
            goal_errors.append(f"goal: 'race_date' must be YYYY-MM-DD, got {_show(raw_date)}")

    distance_km: float | None = None
    raw_distance = raw_goal.get("distance_km", raw_goal.get("distance"))
    if raw_distance is None:
        goal_errors.append("goal: 'distance_km' is required")
    elif isinstance(raw_distance, str) and raw_distance.strip().lower() in NAMED_DISTANCES_KM:
        distance_km = NAMED_DISTANCES_KM[raw_distance.strip().lower()]
    else:
        try:
            distance_km = float(raw_distance)
        except (TypeError, ValueError, OverflowError):
            named = ", ".join(sorted(NAMED_DISTANCES_KM))
            goal_errors.append(f"goal: 'distance_km' must be a number or one of {named}, got {_show(raw_distance)}")
        else:
            if not math.isfinite(distance_km) or distance_km <= 0:
                goal_errors.append(f"goal: 'distance_km' must be positive, got {distance_km}")
                distance_km = None

    target_seconds: int | None = None
    raw_target = raw_goal.get("target_time")
    if raw_target is not None:
        target_seconds = _parse_target_time(raw_target)
        if target_seconds is None:
            goal_errors.append(f"goal: 'target_time' must be H:MM:SS or MM:SS, got {_show(raw_target)}")

    # The enriched export used to write the stored field name, in seconds.
    seconds = raw_goal.get("target_time_seconds")
    if raw_target is None and seconds is not None:
        if type(seconds) is int and seconds > 0:
            target_seconds = seconds
        else:
            goal_errors.append(f"goal: 'target_time_seconds' must be a whole number of seconds, got {_show(seconds)}")

    elevation_gain: float | None = None
    raw_gain = raw_goal.get("elevation_gain_m")
    if raw_gain is not None:
        if isinstance(raw_gain, (int, float)) and not isinstance(raw_gain, bool) and 0 <= raw_gain <= 100_000:
            elevation_gain = float(raw_gain)
        else:
            goal_errors.append(f"goal: 'elevation_gain_m' must be a number of metres, zero or more, got {_show(raw_gain)}")

    raw_name = raw_goal.get("name")
    if raw_name is not None and not isinstance(raw_name, str):
        goal_errors.append(f"goal: 'name' must be text, got {type(raw_name).__name__}")
        raw_name = None

    errors.extend(goal_errors)
    if goal_errors or race_date is None or distance_km is None:
        return None

    return RaceGoal(
        race_date=race_date,
        distance_km=distance_km,
        name=raw_name.strip() if isinstance(raw_name, str) and raw_name.strip() else None,
        target_time_seconds=target_seconds,
        elevation_gain_m=elevation_gain,
    )


def _parse_target_time(raw: Any) -> int | None:
    """`H:MM:SS` or `MM:SS` as seconds, or None when it is neither.

    A bare number is rejected on purpose: "180" is three minutes to one reader and three
    hours to another, and a goal time guessed wrong is a pace target guessed wrong.
    """
    parts = str(raw).strip().split(":")
    if len(parts) not in (2, 3) or not all(part.isdigit() for part in parts):
        return None
    values = [int(part) for part in parts]
    if any(v > 59 for v in values[1:]):
        return None
    if len(values) == 2:
        minutes, seconds = values
        return (minutes * 60 + seconds) or None
    hours, minutes, seconds = values
    return (hours * 3600 + minutes * 60 + seconds) or None


@dataclass
class ParsedPlan:
    """A plan file's two halves. `goal` is None for the many plans that don't state one."""

    sessions: list[TrainingSession]
    goal: RaceGoal | None = None


def _parse_entry(index: int, raw_entry: dict[str, Any], saved: bool) -> tuple[TrainingSession | None, list[str]]:
    """One item of the `sessions` list, or its problems. `saved` reads the values the
    write limits refuse but a stored session can hold."""
    entry_errors: list[str] = []
    entry_date = _validate_date(index, raw_entry, entry_errors)
    sport = _validate_sport(index, raw_entry, entry_errors)
    title = _validate_title(index, raw_entry, entry_errors)
    steps = _validate_steps(index, raw_entry, entry_errors, saved)

    priority = "key" if raw_entry.get("key") is True or str(raw_entry.get("priority", "")).lower() == "key" else "flexible"
    raw_min = raw_entry.get("min_duration_minutes")
    min_duration = float(raw_min) if isinstance(raw_min, (int, float)) and not isinstance(raw_min, bool) else None

    if raw_min is not None and (min_duration is None or not math.isfinite(min_duration)
                                or min_duration < 0 or (min_duration == 0 and not saved)):
        entry_errors.append(f"{_entry_label(index, raw_entry)}: invalid min_duration_minutes")
    raw_priority = raw_entry.get("priority")
    if raw_priority is not None and str(raw_priority).lower() not in ("key", "flexible"):
        entry_errors.append(f"{_entry_label(index, raw_entry)}: invalid priority")

    short_variant = None
    raw_sv = raw_entry.get("short_variant")
    if isinstance(raw_sv, dict):
        sv_title = str(raw_sv.get("title") or f"{title} (ridotta)")
        sv_desc = raw_sv.get("description") or raw_sv.get("note")
        sv_steps = _validate_steps(index, raw_sv, entry_errors, saved)
        short_variant = ShortVariant(
            title=sv_title,
            description=str(sv_desc) if sv_desc else None,
            steps=sv_steps,
        )

    elif raw_sv is not None:
        entry_errors.append(f"{_entry_label(index, raw_entry)}: short_variant must be a mapping")

    is_short_active = raw_entry.get("is_short_active", False)
    if not isinstance(is_short_active, bool) or (is_short_active and short_variant is None):
        entry_errors.append(f"{_entry_label(index, raw_entry)}: invalid is_short_active")

    pool_length = None
    raw_pool = raw_entry.get("pool_length", raw_entry.get("pool_length_m"))
    if raw_pool is not None:
        text = str(raw_pool).strip().lower().removesuffix("m").strip()
        try:
            pool_length = float(text)
        except ValueError:
            pool_length = None
        if pool_length is None or not (0 < pool_length if saved else 10 <= pool_length <= 100):
            entry_errors.append(f"{_entry_label(index, raw_entry)}: invalid pool_length {_show(raw_pool)}, expected the pool in metres (25, 50, ...)")

    if entry_errors:
        return None, entry_errors
    return TrainingSession(
        date=entry_date,
        sport=sport,
        title=title,
        description=raw_entry.get("description"),
        steps=steps,
        priority=priority,
        min_duration_minutes=min_duration,
        short_variant=short_variant,
        is_short_active=is_short_active,
        pool_length_m=pool_length,
    ), []


def parse_sessions(
    raw_sessions: list[Any], lines: list[int] | None = None,
    already_saved: Callable[[TrainingSession], bool] | None = None,
) -> tuple[list[TrainingSession], list[str]]:
    """The plan file's `sessions` list, validated: the sessions that passed, and every
    entry's problems. Shared by the file import and the plan generator, which asks the
    model for exactly this shape so its answer is checked by the same code. `lines` are
    the file lines the entries start on, added to their errors when known.
    `already_saved` says the user has that very session: it is then taken as it is, though
    today's limits would refuse it."""
    errors: list[str] = []
    sessions: list[TrainingSession] = []
    if len(raw_sessions) > MAX_SESSIONS:
        return [], [f"Il file può contenere al massimo {MAX_SESSIONS} sedute"]

    def where(position: int) -> str:
        return f" (riga {lines[position]})" if lines and position < len(lines) else ""

    for index, raw_entry in enumerate(raw_sessions):
        if not isinstance(raw_entry, dict):
            errors.append(f"entry #{index + 1}: expected a mapping of fields, got {type(raw_entry).__name__}{where(index)}")
            continue

        session, entry_errors = _parse_entry(index, raw_entry, saved=False)
        if entry_errors and already_saved is not None:
            kept, kept_errors = _parse_entry(index, raw_entry, saved=True)
            if not kept_errors and already_saved(kept):
                session, entry_errors = kept, []

        errors.extend(error + where(index) for error in entry_errors)
        if entry_errors:
            if len(errors) >= MAX_ERRORS:
                del errors[MAX_ERRORS:]
                break
            continue

        sessions.append(session)
    return sessions, errors


MAX_YAML_BYTES = 2_000_000
MAX_SESSIONS = 2000
MAX_YAML_NODES = 200_000
MAX_YAML_DEPTH = 32


class TrainingPlanTooLarge(TrainingPlanValidationError):
    """The document exceeds a size limit (HTTP 413), as opposed to being wrong (422)."""


def _at(mark) -> str:
    return f" alla riga {mark.line + 1}" if mark is not None else ""


def _too_many_nodes(mark) -> TrainingPlanTooLarge:
    return TrainingPlanTooLarge(
        [f"File troppo grande: più di {MAX_YAML_NODES} elementi, alias compresi{_at(mark)}"])


def _too_deep(mark) -> TrainingPlanValidationError:
    return TrainingPlanValidationError([f"Struttura YAML oltre {MAX_YAML_DEPTH} livelli{_at(mark)}"])


def _check_events(text: str) -> None:
    """Bound what is written in the file before anything is built from it."""
    depth = 0
    for count, event in enumerate(yaml.parse(text, Loader=yaml.SafeLoader), 1):
        if isinstance(event, yaml.CollectionStartEvent):
            depth += 1
        elif isinstance(event, yaml.CollectionEndEvent):
            depth -= 1
        if count > MAX_YAML_NODES:
            raise _too_many_nodes(event.start_mark)
        if depth > MAX_YAML_DEPTH:
            raise _too_deep(event.start_mark)


def _check_expansion(root) -> None:
    """Bound what the document becomes once every alias is followed."""
    cached: dict = {}
    visiting: set = set()

    def size(node, depth):
        if node in visiting:
            raise TrainingPlanValidationError([f"Alias YAML ricorsivo non ammesso{_at(node.start_mark)}"])
        if depth > MAX_YAML_DEPTH:
            raise _too_deep(node.start_mark)
        if node not in cached:
            visiting.add(node)
            if isinstance(node, yaml.MappingNode):
                children = [child for pair in node.value for child in pair]
            elif isinstance(node, yaml.SequenceNode):
                children = node.value
            else:
                children = []
            sizes = [size(child, depth + 1) for child in children]
            scalar_bytes = len(node.value.encode("utf-8")) if isinstance(node, yaml.ScalarNode) else 0
            cached[node] = (1 + sum(n for n, _, _ in sizes),
                            1 + max((d for _, d, _ in sizes), default=0),
                            scalar_bytes + sum(b for _, _, b in sizes))
            visiting.remove(node)
        count, height, expanded_bytes = cached[node]
        if count > MAX_YAML_NODES:
            raise _too_many_nodes(node.start_mark)
        if expanded_bytes > MAX_YAML_BYTES:
            raise TrainingPlanTooLarge(
                [f"File troppo grande: gli alias espansi superano 2 MB{_at(node.start_mark)}"])
        if depth + height > MAX_YAML_DEPTH:
            raise _too_deep(node.start_mark)
        return count, height, expanded_bytes

    size(root, 0)


def _session_lines(root) -> list[int]:
    if not isinstance(root, yaml.MappingNode):
        return []
    for key, value in root.value:
        if getattr(key, "value", None) == "sessions" and isinstance(value, yaml.SequenceNode):
            if len(value.value) > MAX_SESSIONS:
                raise TrainingPlanTooLarge([
                    f"Il file può contenere al massimo {MAX_SESSIONS} sedute"
                    f"{_at(value.value[MAX_SESSIONS].start_mark)}"
                ])
            return [item.start_mark.line + 1 for item in value.value]
    return []


def _load_document(text: str) -> tuple[Any, list[int]]:
    """The document as plain data, with the line each session starts on."""
    _check_events(text)
    loader = yaml.SafeLoader(text)
    try:
        root = loader.get_single_node()
        if root is None:
            return {}, []
        _check_expansion(root)
        lines = _session_lines(root)
        try:
            return loader.construct_document(root), lines
        except yaml.YAMLError:
            raise
        except Exception as exc:
            # PyYAML's constructors raise whatever the bad tag trips over (KeyError,
            # AttributeError, IndexError...), all of them the file's fault.
            raise TrainingPlanValidationError(["File YAML non valido: un valore non è leggibile"]) from exc
    finally:
        loader.dispose()


def parse_plan_text(text: str, already_saved: Callable[[TrainingSession], bool] | None = None) -> ParsedPlan:
    """Parse an exchange document with bounded size, depth and alias expansion."""
    try:
        if len(text.encode("utf-8")) > MAX_YAML_BYTES:
            raise TrainingPlanTooLarge(["File troppo grande (massimo 2 MB)"])
        raw, lines = _load_document(text)
        if not isinstance(raw, dict) or not isinstance(raw.get("sessions"), list):
            raise TrainingPlanValidationError(["Il file deve contenere una lista sessions"])
        sessions, errors = parse_sessions(raw["sessions"], lines, already_saved)
        goal = _validate_goal(raw, errors)
    except (yaml.YAMLError, ValueError, TypeError, OverflowError, RecursionError) as exc:
        mark = getattr(exc, "problem_mark", None)
        raise TrainingPlanValidationError([f"File YAML non valido{_at(mark)}"]) from exc
    if errors:
        raise TrainingPlanValidationError(errors[:MAX_ERRORS])
    return ParsedPlan(sessions=sessions, goal=goal)


def parse_plan_document(path: str | Path) -> ParsedPlan:
    with Path(path).open("rb") as file:
        data = file.read(MAX_YAML_BYTES + 1)
    if len(data) > MAX_YAML_BYTES:
        raise TrainingPlanTooLarge(["File troppo grande (massimo 2 MB)"])
    try:
        return parse_plan_text(data.decode("utf-8"))
    except UnicodeDecodeError as exc:
        raise TrainingPlanValidationError(["Il file deve essere codificato in UTF-8"]) from exc


def parse_training_plan(path: str | Path) -> list[TrainingSession]:
    """Just the sessions -- what the CLI and the sync path want, neither of which has
    anything to do with a race date."""
    return parse_plan_document(path).sessions


# ---- the other direction ----------------------------------------------------------------


def _pace_token(sec_per_km: int) -> str:
    return f"{sec_per_km // 60}:{sec_per_km % 60:02d}"


def _number(value: float) -> float | int:
    return int(value) if float(value).is_integer() else value


def _step_out(step: Step) -> dict[str, Any]:
    out: dict[str, Any] = {
        "type": step.type,
        "duration_type": step.duration_type,
        "duration_value": _number(step.duration_value),
    }
    if step.target_pace is not None:
        # Always the explicit range: a single pace is widened on the way in, so writing
        # the range back is the only form that re-imports to exactly the same target.
        out["target_pace"] = (
            f"{_pace_token(step.target_pace.slower_sec_per_km)}-{_pace_token(step.target_pace.faster_sec_per_km)}"
        )
    if step.note:
        out["note"] = step.note
    if step.exercise:
        out["exercise"] = step.exercise
    for key in ("target_power", "target_hr", "target_cadence"):
        band = getattr(step, key)
        if band is not None:
            out[key] = f"{_number(band.low)}-{_number(band.high)}"
    if step.stroke:
        out["stroke"] = step.stroke
    if step.equipment:
        out["equipment"] = step.equipment
    return out


def _hms(seconds: int) -> str:
    hours, rest = divmod(seconds, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}"


def goal_entry(goal: RaceGoal) -> dict[str, Any]:
    """The `goal:` block of a plan file."""
    return {
        "race_date": goal.race_date.isoformat(),
        "distance_km": _number(goal.distance_km),
        **({"name": goal.name} if goal.name else {}),
        **({"target_time": _hms(goal.target_time_seconds)} if goal.target_time_seconds else {}),
        **({"elevation_gain_m": _number(goal.elevation_gain_m)} if goal.elevation_gain_m is not None else {}),
    }


def _steps_out(steps: list[SessionStep]) -> list[dict[str, Any]]:
    return [
        {"repeat": step.reps, "steps": [_step_out(s) for s in step.steps]}
        if isinstance(step, RepeatBlock) else _step_out(step)
        for step in steps
    ]


def session_entry(session: TrainingSession) -> dict[str, Any]:
    """One item of a plan file's `sessions` list."""
    entry: dict[str, Any] = {"date": session.date.isoformat(), "sport": session.sport, "title": session.title}
    if session.description:
        entry["description"] = session.description
    if session.priority != "flexible":
        entry["priority"] = session.priority
    if session.min_duration_minutes is not None:
        entry["min_duration_minutes"] = _number(session.min_duration_minutes)
    if session.steps:
        entry["steps"] = _steps_out(session.steps)
    if session.short_variant is not None:
        entry["short_variant"] = {
            "title": session.short_variant.title,
            **({"description": session.short_variant.description} if session.short_variant.description else {}),
            "steps": _steps_out(session.short_variant.steps),
        }
    if session.is_short_active:
        entry["is_short_active"] = True
    if session.pool_length_m is not None:
        entry["pool_length"] = _number(session.pool_length_m)
    return entry


def serialize_plan(sessions: list[TrainingSession], goal: RaceGoal | None = None) -> str:
    """A plan as YAML that `parse_plan_document` reads back to the same sessions and goal.

    What makes the file the export as well as the import: a plan edited in the app,
    added to by `/coach/plan` or written by the AI can always be taken out, read, kept or
    moved elsewhere in the same format it came in.
    """
    document: dict[str, Any] = {}
    if goal is not None:
        document["goal"] = goal_entry(goal)
    document["sessions"] = [session_entry(session) for session in sessions]
    return yaml.safe_dump(document, allow_unicode=True, sort_keys=False)
