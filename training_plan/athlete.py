"""What the athlete tells the app about themselves, how they want it to behave, and the
two read-only summaries the profile header shows (personal records, year stats).

Four things, one module, because they share one screen and one table pattern:

**Athlete data** (`athlete_data`) -- the onboarding answers: birth year, height, weight,
sex, experience, runs per week, past injuries. Declared, never measured: the history is
the authority on what the athlete *does*, this is only what they *say*. Nothing here
overrides a Garmin figure. Where it is read today: the AI draft generation gets it as
context (`programs.generate_draft`). Where it is deliberately *not* read: the heart-rate
zones -- `routes_coach._zones` refuses age-formula zones on purpose (an age-predicted max
HR carries an error wider than the bands it defines). If that decision is ever revisited,
`max_hr_estimate` below is the one place that turns a birth year into a number.

**Settings** (`user_settings`) -- one JSONB document per user, merged over `DEFAULTS` on
read so a setting added later needs no migration and an absent row is simply "defaults".

**Personal records** -- best 5 km / 10 km / half / marathon. A best effort recorded by the
source (`summary.best_efforts`, Strava's shape: `{distance: metres, elapsed_time: s}`)
wins when present; otherwise the fastest whole run whose distance is within ±3% of the
target. "Fastest" is by pace, not raw time: a 4.86 km run would otherwise beat a 5.12 km
one just for being shorter. Today no sync writes `best_efforts` (Garmin's list endpoint
has none and the Strava backfill keeps only a few summary fields), so every record comes
from the ±3% rule until one does.

**Year stats** -- running km and runs this calendar year, and the streak of consecutive
ISO weeks with at least one run, ending this week or last (a week that has not had its
run *yet* does not break the streak on a Monday morning).

Pure selection/aggregation functions are separate from the SQL so they are testable
without a database, the same split `levels.py` and `history.daily_training` use.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import date as date_type
from datetime import timedelta
from typing import Any, Iterable, Sequence

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from . import admins, db
from .intensity import RUNNING_SPORTS

SCHEMA = """
CREATE TABLE IF NOT EXISTS athlete_data (
    user_id        TEXT PRIMARY KEY,
    birth_year     SMALLINT,
    height_cm      REAL,
    weight_kg      REAL,
    sex            TEXT,
    experience     TEXT,
    runs_per_week  SMALLINT,
    injuries       JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_settings (
    user_id     TEXT PRIMARY KEY,
    settings    JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS strava_oauth_state (
    user_id     TEXT NOT NULL,
    state_hash  BYTEA NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, state_hash)
);
"""

SEXES = ("uomo", "donna", "non_dico")
EXPERIENCES = ("iniziato", "1_3_anni", "3_piu")
INJURIES = ("caviglia_achille", "ginocchio", "polpaccio", "anca_schiena", "piede")

# Added later, additively. A caller that does not know them leaves them as they are.
_PLANNING_COLUMNS = (("weekly_minutes", "REAL"), ("recent_distance_km", "REAL"), ("recent_seconds", "INTEGER"),
                     ("recent_date", "DATE"))
_PLANNING_FIELDS = tuple(name for name, _ in _PLANNING_COLUMNS)
_DATA_FIELDS = ("birth_year", "height_cm", "weight_kg", "sex", "experience", "runs_per_week", "injuries",
                *_PLANNING_FIELDS)


def ensure_schema() -> None:
    with db.connect() as conn:
        conn.execute(SCHEMA)
        for name, kind in _PLANNING_COLUMNS:
            # Looked up first: ALTER asks for ownership even when the column is there.
            if not conn.execute("SELECT 1 FROM pg_attribute WHERE attrelid = 'athlete_data'::regclass "
                                "AND attname = %s AND NOT attisdropped", [name]).fetchone():
                conn.execute(f"ALTER TABLE athlete_data ADD COLUMN IF NOT EXISTS {name} {kind}")
        if db.can_manage_relation(conn, "strava_oauth_state"):
            conn.execute("CREATE INDEX IF NOT EXISTS strava_oauth_state_expiry_idx ON strava_oauth_state (expires_at)")
        admins.restrict_api_tables(conn, "athlete_data", "user_settings", "strava_oauth_state")


# ---- athlete data -------------------------------------------------------------------------


def get_data(user_id: str) -> dict[str, Any] | None:
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(f"SELECT {', '.join(_DATA_FIELDS)}, updated_at FROM athlete_data WHERE user_id = %s", [user_id])
        row = cur.fetchone()
    return _data_out(row) if row else None


class ProfileChanged(Exception):
    """The profile is no longer the one the caller read before writing."""


_UNCHECKED: Any = object()


def save_data(user_id: str, data: dict[str, Any], *, expected_updated_at: Any = _UNCHECKED) -> dict[str, Any]:
    """Full replace (PUT semantics): every field is written, absent ones as NULL -- except
    the planning ones, kept when not given. `data` has already been validated at the HTTP
    boundary (`schemas.AthleteDataIn`).

    With `expected_updated_at` (the version the caller read, None for "no profile yet") the
    write happens only if that is still the stored one, checked and written in one
    statement; otherwise `ProfileChanged` and nothing is touched."""
    values = [Jsonb(sorted(set(data.get(f) or []))) if f == "injuries" else data.get(f) for f in _DATA_FIELDS]
    updates = ", ".join(f"{f} = EXCLUDED.{f}" for f in _DATA_FIELDS if f not in _PLANNING_FIELDS or f in data)
    returning = f"RETURNING {', '.join(_DATA_FIELDS)}, updated_at"
    insert = f"""INSERT INTO athlete_data (user_id, {', '.join(_DATA_FIELDS)})
                 VALUES (%s, {', '.join(['%s'] * len(_DATA_FIELDS))})
                 ON CONFLICT (user_id) DO"""
    if expected_updated_at is _UNCHECKED:
        sql, params = f"{insert} UPDATE SET {updates}, updated_at = now() {returning}", [user_id, *values]
    elif expected_updated_at is None:
        sql, params = f"{insert} NOTHING {returning}", [user_id, *values]
    else:
        written = [(f, v) for f, v in zip(_DATA_FIELDS, values) if f not in _PLANNING_FIELDS or f in data]
        sql = (f"UPDATE athlete_data SET {', '.join(f'{f} = %s' for f, _ in written)}, updated_at = now() "
               f"WHERE user_id = %s AND updated_at = %s {returning}")
        params = [*(v for _, v in written), user_id, expected_updated_at]
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(sql, params)
        row = cur.fetchone()
    if row is None:
        raise ProfileChanged()
    return _data_out(row)


def save_unversioned(user_id: str, data: dict[str, Any]) -> dict[str, Any]:
    """For a client that does not say what it read (a page from before the versions): it
    cannot know whether something newer is stored, so it may only create the profile, or
    send back what is already there. Anything else raises `ProfileChanged`."""
    try:
        return save_data(user_id, data, expected_updated_at=None)
    except ProfileChanged:
        stored = get_data(user_id)
        if stored is not None and all(
            stored[f] == (sorted(set(value or [])) if f == "injuries" else value) for f, value in data.items()
        ):
            return stored
        raise


def _data_out(row: dict[str, Any]) -> dict[str, Any]:
    injuries = row.get("injuries") or []
    if isinstance(injuries, str):
        injuries = json.loads(injuries)
    return {**{f: row.get(f) for f in _DATA_FIELDS}, "injuries": list(injuries), "updated_at": row.get("updated_at")}


def max_hr_estimate(birth_year: int | None, today: date_type) -> int | None:
    """Tanaka (208 - 0.7 x age). Not used for zones -- see the module docstring -- and
    kept here so that, if it ever is, the formula lives in one place."""
    if not birth_year:
        return None
    age = today.year - birth_year
    return round(208 - 0.7 * age) if 10 <= age <= 100 else None


def generation_context(user_id: str) -> dict[str, Any] | None:
    """The declared facts plan generation may use as constraints: weekly runs, injuries,
    experience. None when the athlete has not answered, or on any read failure -- a
    missing profile must never stop a plan from being generated."""
    try:
        data = get_data(user_id)
    except Exception:  # noqa: BLE001
        return None
    if not data:
        return None
    picked = {k: data[k] for k in ("runs_per_week", "injuries", "experience") if data.get(k)}
    return picked or None


# ---- settings -----------------------------------------------------------------------------

DEFAULTS: dict[str, Any] = {
    "units": "km",
    "theme": "auto",
    "language": "it",
    "haptics": True,
    "display_name": None,
    "zone_overrides": {"hr_upper_bpm": None, "pace_upper_sec_per_km": None},
    "notifications": {
        "reminder": True,
        "checkin": True,
        "weekly_summary": True,
        "plan_changes": True,
        "reminder_time": "07:30",
    },
}


def merge_settings(stored: dict[str, Any] | None, patch: dict[str, Any] | None = None) -> dict[str, Any]:
    """Merge settings and preserve independent notification and zone values."""
    out = json.loads(json.dumps(DEFAULTS))
    for layer in (stored or {}, patch or {}):
        for key, value in layer.items():
            if key not in DEFAULTS:
                continue
            if key in ("notifications", "zone_overrides"):
                if not isinstance(value, dict):
                    continue
                for sub, sub_value in value.items():
                    if sub in DEFAULTS[key] and (sub_value is not None or key == "zone_overrides"):
                        out[key][sub] = sub_value
            elif value is not None or key == "display_name":
                out[key] = value
    out["language"] = "it"
    return out


def get_settings(user_id: str) -> dict[str, Any]:
    with db.connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT settings FROM user_settings WHERE user_id = %s", [user_id])
        row = cur.fetchone()
    return merge_settings(row[0] if row else None)


def update_settings(user_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    """Read-merge-write under a row lock, so two PATCHes of different toggles both land."""
    with db.connect() as conn, conn.transaction(), conn.cursor() as cur:
        cur.execute(
            "INSERT INTO user_settings (user_id) VALUES (%s) ON CONFLICT (user_id) DO NOTHING", [user_id]
        )
        cur.execute("SELECT settings FROM user_settings WHERE user_id = %s FOR UPDATE", [user_id])
        merged = merge_settings(cur.fetchone()[0], patch)
        cur.execute(
            "UPDATE user_settings SET settings = %s, updated_at = now() WHERE user_id = %s", [Jsonb(merged), user_id]
        )
    return merged


# ---- personal records ---------------------------------------------------------------------

# Key -> target distance in km.
RECORD_DISTANCES: dict[str, float] = {"5k": 5.0, "10k": 10.0, "half": 21.0975, "marathon": 42.195}
# A whole run counts for a distance when it is within this share of it.
RECORD_TOLERANCE = 0.03
# A source best effort counts for a distance when it is this close (they are exact splits).
BEST_EFFORT_TOLERANCE = 0.005


@dataclass(frozen=True)
class PersonalRecord:
    distance: float  # km: the run's measured distance, or the target for a best effort
    time_s: int
    date: date_type
    activity_id: int
    source: str  # "best_effort" | "activity"


def _best_efforts(row: dict[str, Any]) -> list[tuple[float, float]]:
    """(km, seconds) pairs from the row's `best_efforts`, ignoring anything malformed."""
    raw = row.get("best_efforts")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            return []
    out = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        metres = item.get("distance")
        seconds = item.get("elapsed_time", item.get("moving_time"))
        if isinstance(metres, (int, float)) and isinstance(seconds, (int, float)) and metres > 0 and seconds > 0:
            out.append((metres / 1000.0, float(seconds)))
    return out


def select_records(runs: Iterable[dict[str, Any]]) -> dict[str, PersonalRecord | None]:
    """Each target's record from rows with `activity_id, day, distance_km, duration_min`
    and optionally `best_efforts`. Ties go to the earlier run (the record was set first)."""
    runs = sorted(runs, key=lambda r: (r["day"], r["activity_id"]))
    records: dict[str, PersonalRecord | None] = {}
    for key, target in RECORD_DISTANCES.items():
        best_effort: PersonalRecord | None = None
        for row in runs:
            for km, seconds in _best_efforts(row):
                if abs(km - target) <= target * BEST_EFFORT_TOLERANCE and (
                    best_effort is None or seconds < best_effort.time_s
                ):
                    best_effort = PersonalRecord(target, round(seconds), row["day"], int(row["activity_id"]), "best_effort")
        if best_effort is not None:
            records[key] = best_effort
            continue

        best: tuple[float, PersonalRecord] | None = None
        for row in runs:
            km, minutes = row.get("distance_km"), row.get("duration_min")
            if not km or not minutes or km <= 0 or minutes <= 0:
                continue
            # The epsilon keeps exactly ±3% in: 5.15 - 5.0 is 0.15000000000000036 in floats.
            if abs(km - target) > target * RECORD_TOLERANCE + 1e-9:
                continue
            pace = minutes * 60.0 / km
            if best is None or pace < best[0]:
                best = (pace, PersonalRecord(round(float(km), 2), round(minutes * 60), row["day"], int(row["activity_id"]), "activity"))
        records[key] = best[1] if best else None
    return records


def record_candidates(user_id: str) -> list[dict[str, Any]]:
    """Canonical runs long enough to count for the shortest target, all time."""
    shortest = min(RECORD_DISTANCES.values()) * (1 - RECORD_TOLERANCE)
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "SELECT activity_id, day, distance_km, duration_min, summary->'best_efforts' AS best_efforts "
            "FROM activity WHERE user_id = %s AND duplicate_of IS NULL AND sport = ANY(%s) "
            "  AND distance_km >= %s AND duration_min > 0",
            [user_id, list(RUNNING_SPORTS), shortest],
        )
        return cur.fetchall()


def personal_records(user_id: str) -> dict[str, PersonalRecord | None]:
    return select_records(record_candidates(user_id))


# ---- year stats ---------------------------------------------------------------------------


@dataclass(frozen=True)
class YearStats:
    year: int
    km: float
    runs: int
    streak_weeks: int


def week_start(day: date_type) -> date_type:
    return day - timedelta(days=day.weekday())


def streak_weeks(run_weeks: Iterable[date_type], today: date_type) -> int:
    """Consecutive ISO weeks with at least one run, ending this week -- or last week, when
    this one has no run yet. `run_weeks` are any dates; only their week matters."""
    weeks = {week_start(d) for d in run_weeks}
    current = week_start(today)
    if current not in weeks:
        current -= timedelta(days=7)
    count = 0
    while current in weeks:
        count += 1
        current -= timedelta(days=7)
    return count


def year_stats(year_runs: Sequence[dict[str, Any]], run_weeks: Iterable[date_type], today: date_type) -> YearStats:
    km = sum(float(r.get("distance_km") or 0.0) for r in year_runs)
    return YearStats(year=today.year, km=round(km, 1), runs=len(year_runs), streak_weeks=streak_weeks(run_weeks, today))


def profile_stats(user_id: str, today: date_type) -> YearStats:
    start = date_type(today.year, 1, 1)
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "SELECT day, distance_km FROM activity WHERE user_id = %s AND duplicate_of IS NULL "
            "AND sport = ANY(%s) AND day BETWEEN %s AND %s",
            [user_id, list(RUNNING_SPORTS), start, today],
        )
        year_runs = cur.fetchall()
        # date_trunc('week') is the ISO Monday, the same week `week_start` computes.
        cur.execute(
            "SELECT DISTINCT date_trunc('week', day)::date AS week FROM activity "
            "WHERE user_id = %s AND duplicate_of IS NULL AND sport = ANY(%s) AND day <= %s",
            [user_id, list(RUNNING_SPORTS), today],
        )
        weeks = [row["week"] for row in cur.fetchall()]
    return year_stats(year_runs, weeks, today)
