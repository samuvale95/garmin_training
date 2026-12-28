"""A program created with the AI goes on by itself.

The whole path to the goal (phases and weekly volume, `plan_skeleton`) is saved with the
program; the detailed sessions are a rolling window, and this module appends the next one
before the written days run out. It only ever adds days after the last one already
covered: nothing done, past, edited, manual, imported or of another program is touched.

It runs when the user opens the app and on a periodic job, costs no credit, and is safe
with several processes: a lease per program keeps the model from being asked twice, and
the write happens under the planning lock against a snapshot of the calendar.
"""

from __future__ import annotations

import logging
import os
import threading
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta, timezone
from uuid import uuid4

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from . import db, llm, plan_generator, plan_rules, plan_skeleton, plan_store, planning_basis
from .plan_skeleton import SkeletonInputs, SkeletonWeek

logger = logging.getLogger(__name__)

# The next window is written when fewer days than this are still ahead.
THRESHOLD_DAYS = 10
# Under this, a renewal that has not happened is said to the user.
WARN_DAYS = 5
# How far the path of a program with no race looks.
FITNESS_HORIZON_WEEKS = 12
LEASE = timedelta(minutes=10)
RETRY_FIRST = timedelta(minutes=15)
RETRY_MAX = timedelta(hours=6)
AFTER_REFUSAL = timedelta(days=3)
# A program whose last session is older than this is not picked up again by itself.
ADOPT_DAYS = 28
# A week the rules allow less than this share of is a path that has to be redrawn.
REBUILD_BELOW = 0.85
# Weeks before the race in which the path is left alone: the taper is already set.
SETTLED_WEEKS = 3

INTERVAL_SECONDS = 3600
FIRST_DELAY_SECONDS = 60

_REFUSED = "rifiutato"


@dataclass
class Outcome:
    kind: str  # applied, proposed, waiting, not_due, paused, done, busy, failed, skipped
    plan_id: str
    end: date | None = None
    source: str | None = None


def _monday(day: date) -> date:
    return day - timedelta(days=day.weekday())


def _today() -> date:
    from .programs import _today as today

    return today()


def _query(sql: str, params: list) -> list[dict]:
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(sql, params)
        return cur.fetchall() if cur.description else []


def _one(sql: str, params: list) -> dict | None:
    rows = _query(sql, params)
    return rows[0] if rows else None


def get(user_id: str, plan_id: str) -> dict | None:
    return _one("SELECT * FROM plan_renewal WHERE user_id=%s AND plan_id=%s", [user_id, plan_id])


def _program(user_id: str, plan_id: str) -> dict | None:
    return _one("SELECT id,name,sports,is_active,goal,skeleton FROM user_training_plan WHERE user_id=%s AND id=%s",
                [user_id, plan_id])


def covered_until(user_id: str, plan_id: str) -> date | None:
    """The last day a renewed program has written sessions up to; None when not renewed."""
    row = get(user_id, plan_id)
    return row["covered_until"] if row and row["status"] in ("on", "ask") else None


# ---- which programs are renewed ------------------------------------------------------------


def on_activation(cur, user_id: str, draft: dict, plan_id: str, added: list[dict]) -> None:
    """Called inside the activation transaction, with the draft that was just published."""
    cur.execute("SELECT * FROM plan_renewal WHERE user_id=%s AND plan_id=%s FOR UPDATE", [user_id, plan_id])
    row = cur.fetchone()
    ai_program = draft.get("source") == "ai" and draft.get("kind") == "program"
    inputs = draft.get("inputs") or {}
    days = [date.fromisoformat(s["date"]) for s in added]
    if ai_program and draft["mode"] != "merge":
        end = (draft.get("generation_result") or {}).get("end")
        if end:
            days.append(date.fromisoformat(end))
        if not days:
            return
        config = {"sports": inputs.get("sports") or ["running"], "user_prompt": inputs.get("user_prompt")}
        cur.execute(
            """INSERT INTO plan_renewal(user_id,plan_id,status,config,covered_until) VALUES(%s,%s,'on',%s,%s)
               ON CONFLICT(user_id,plan_id) DO UPDATE SET status='on', config=EXCLUDED.config,
                 covered_until=EXCLUDED.covered_until, attempts=0, retry_after=NULL, last_error=NULL,
                 lease_token=NULL, lease_until=NULL, updated_at=now()""",
            [user_id, plan_id, Jsonb(config), max(days)])
    elif row and draft.get("source") != "ai" and draft["mode"] == "replace":
        # The program is now the imported one: it is followed as written.
        cur.execute("UPDATE plan_renewal SET status='off', updated_at=now() WHERE user_id=%s AND plan_id=%s",
                    [user_id, plan_id])
    elif row and draft["mode"] == "merge":
        config = dict(row["config"])
        config["sports"] = list(dict.fromkeys([*(config.get("sports") or []), *(s["sport"] for s in added)]))
        runs = [date.fromisoformat(s["date"]) for s in added if s["sport"] == plan_rules.RUNNING]
        cur.execute("""UPDATE plan_renewal SET config=%s, covered_until=%s, updated_at=now()
                       WHERE user_id=%s AND plan_id=%s""",
                    [Jsonb(config), max([row["covered_until"], *(runs if draft.get("source") != "ai" else [])]),
                     user_id, plan_id])


def adopt(user_id: str, today: date) -> None:
    """Programs created with the AI before renewal existed. Attached on their own only
    when the goal and the availability are known; otherwise the first window is a proposal."""
    rows = _query(
        # Written up to the generator's last day: a session added by hand further on does not count.
        """SELECT p.id, p.sports, p.goal, max(s.date) FILTER (WHERE s.origin='ai') AS last,
                  d.data->'inputs'->>'user_prompt' AS user_prompt,
                  EXISTS(SELECT 1 FROM program_goal l JOIN training_goal g ON g.user_id=l.user_id AND g.id=l.goal_id
                         WHERE l.user_id=p.user_id AND l.plan_id=p.id AND g.data->>'status'='active') AS linked
             FROM user_training_plan p
             JOIN plan_session s ON s.user_id=p.user_id AND s.plan_id=p.id
             LEFT JOIN LATERAL (
                  SELECT data FROM program_draft d
                   WHERE d.user_id=p.user_id AND d.status='active' AND d.data->>'source'='ai'
                     AND COALESCE(d.data->>'kind','program')='program' AND d.data->>'mode' IN ('new','replace')
                     AND d.data->'result'->>'plan_id'=p.id
                   ORDER BY d.updated_at DESC LIMIT 1) d ON TRUE
            WHERE p.user_id=%s AND p.is_active
              AND NOT EXISTS(SELECT 1 FROM plan_renewal r WHERE r.user_id=p.user_id AND r.plan_id=p.id)
              AND (d.data IS NOT NULL OR (
                    p.skeleton IS NOT NULL AND p.yaml_text='' AND p.filename IS NULL
                    AND EXISTS(SELECT 1 FROM plan_session a WHERE a.user_id=p.user_id AND a.plan_id=p.id AND a.origin='ai')
                    AND NOT EXISTS(SELECT 1 FROM plan_session i WHERE i.user_id=p.user_id AND i.plan_id=p.id
                                   AND i.origin IN ('import','mcp'))))
            GROUP BY p.user_id, p.id, p.sports, p.goal, d.data""",
        [user_id])
    if not rows:
        return
    from .programs import get_constraints

    declared = get_constraints(user_id).get("available_days") is not None
    for row in rows:
        if row["last"] is None or row["last"] < today - timedelta(days=ADOPT_DAYS):
            continue
        race = plan_generator.goal_from_dict(row["goal"])
        known = declared and (row["linked"] or (race is not None and race.race_date > today))
        config = {"sports": row["sports"] or ["running"], "user_prompt": row["user_prompt"], "adopted": True}
        _query("""INSERT INTO plan_renewal(user_id,plan_id,status,config,covered_until) VALUES(%s,%s,%s,%s,%s)
                  ON CONFLICT DO NOTHING""",
               [user_id, row["id"], "on" if known else "ask", Jsonb(config), row["last"]])


# ---- one program ---------------------------------------------------------------------------


def _pending(user_id: str, plan_id: str) -> dict | None:
    return _one("""SELECT * FROM plan_adaptation WHERE user_id=%s AND status='pending'
                   AND ops->'renewal'->>'plan_id'=%s ORDER BY created_at DESC LIMIT 1""", [user_id, plan_id])


def _set_status(user_id: str, plan_id: str, status: str) -> None:
    _query("""UPDATE plan_renewal SET status=%s, attempts=0, retry_after=NULL, last_error=NULL, updated_at=now()
              WHERE user_id=%s AND plan_id=%s""", [status, user_id, plan_id])


def _race_over(program: dict, today: date) -> bool:
    race = plan_generator.goal_from_dict(program["goal"])
    if race is None:
        stored = ((program["skeleton"] or {}).get("inputs") or {}).get("goal")
        race = plan_generator.goal_from_dict(stored)
    return race is not None and race.race_date <= today


def _due(user_id: str, plan_id: str, today: date) -> tuple[Outcome | None, dict | None, dict | None]:
    """(why nothing is to be done, renewal row, program). The first is None when due."""
    row = get(user_id, plan_id)
    if row is None or row["status"] == "off":
        return Outcome("skipped", plan_id), row, None
    program = _program(user_id, plan_id)
    if program is None:
        _query("DELETE FROM plan_renewal WHERE user_id=%s AND plan_id=%s", [user_id, plan_id])
        return Outcome("skipped", plan_id), None, None
    if not program["is_active"]:
        return Outcome("paused", plan_id), row, program
    over = _race_over(program, today)
    if row["status"] == "done":
        if over or plan_generator.goal_from_dict(program["goal"]) is None:
            return Outcome("done", plan_id), row, program
        # A new race was set on a finished program: ask before going on.
        _set_status(user_id, plan_id, "ask")
        row = {**row, "status": "ask"}
    if over:
        _set_status(user_id, plan_id, "done")
        return Outcome("done", plan_id), row, program
    race = plan_generator.goal_from_dict(program["goal"])
    if race is not None and row["covered_until"] >= race.race_date:
        return Outcome("not_due", plan_id), row, program
    pending = _pending(user_id, plan_id)
    if pending is not None:
        if today.isoformat() < pending["ops"]["renewal"]["start"]:
            return Outcome("waiting", plan_id), row, program
        # Its first day has arrived without an answer: a new one is drawn from today.
        _query("UPDATE plan_adaptation SET status='stale' WHERE user_id=%s AND id=%s", [user_id, pending["id"]])
    left = (row["covered_until"] - today).days
    if left >= THRESHOLD_DAYS:
        return Outcome("not_due", plan_id), row, program
    # A sync that used to work is behind: there is still time for it to bring the runs.
    if left >= WARN_DAYS:
        known = planning_basis.history_state(user_id, today)
        if known.stale and known.synced_before:
            return Outcome("waiting", plan_id), row, program
    return None, row, program


def _claim(user_id: str, plan_id: str, now: datetime) -> str | None:
    token = str(uuid4())
    row = _one(
        """UPDATE plan_renewal SET lease_token=%s, lease_until=%s WHERE user_id=%s AND plan_id=%s
           AND status IN ('on','ask') AND (lease_until IS NULL OR lease_until < %s)
           AND (retry_after IS NULL OR retry_after <= %s) RETURNING plan_id""",
        [token, now + LEASE, user_id, plan_id, now, now])
    return token if row else None


def _release(user_id: str, plan_id: str, token: str) -> None:
    _query("""UPDATE plan_renewal SET lease_token=NULL, lease_until=NULL
              WHERE user_id=%s AND plan_id=%s AND lease_token=%s""", [user_id, plan_id, token])


def _failed(user_id: str, plan_id: str, token: str, now: datetime, message: str) -> None:
    row = get(user_id, plan_id)
    if not row or row["lease_token"] != token:
        return
    wait = min(RETRY_FIRST * (2 ** min(row["attempts"], 10)), RETRY_MAX)
    _query("""UPDATE plan_renewal SET attempts=attempts+1, retry_after=%s, last_error=%s, updated_at=now()
              WHERE user_id=%s AND plan_id=%s""", [now + wait, message[:500], user_id, plan_id])


def renew(user_id: str, plan_id: str, *, today: date | None = None, now: datetime | None = None,
          compose=None) -> Outcome:
    today = today or _today()
    now = now or datetime.now(timezone.utc)
    why, _, _ = _due(user_id, plan_id, today)
    if why:
        return why
    token = _claim(user_id, plan_id, now)
    if token is None:
        return Outcome("busy", plan_id)
    try:
        # Read again under the lease: another process may just have finished.
        why, row, program = _due(user_id, plan_id, today)
        if why:
            return why
        for attempt in (1, 2):
            window = _next_window(user_id, row, program, today, compose)
            if window is None:
                return Outcome("not_due", plan_id)
            try:
                return _publish(user_id, row, program, window, today, token)
            except plan_store.PlanChanged:
                if attempt == 2:
                    raise
                why, row, program = _due(user_id, plan_id, today)
                if why:
                    return why
    except plan_store.PlanChanged:
        _failed(user_id, plan_id, token, now, "il calendario è cambiato mentre lo scrivevo")
    except plan_generator.GenerationFailed as exc:
        _failed(user_id, plan_id, token, now, " ".join(exc.errors))
    except Exception:
        logger.exception("Rinnovo del programma %s fallito", plan_id)
        _failed(user_id, plan_id, token, now, "errore imprevisto")
    finally:
        _release(user_id, plan_id, token)
    return Outcome("failed", plan_id)


# ---- the next window -----------------------------------------------------------------------


def _goal_key(raw: dict | None) -> tuple | None:
    race = plan_generator.goal_from_dict(raw)
    return (race.race_date, race.distance_km, race.target_time_seconds) if race else None


def _path(stored: dict | None, *, raw_goal, level: int, start: date, end: date, base: float | None,
          running_days: int | None, constraints: dict, force: bool = False) -> tuple[list[SkeletonWeek], dict]:
    """The path's weeks, kept while the goal, the level, the days available and the
    injuries hold, redrawn from `start` otherwise. Past weeks are never rewritten."""
    stored = stored or {}
    old = [SkeletonWeek.from_dict(week) for week in stored.get("weeks") or []]
    inputs = stored.get("inputs") or {}
    fit = planning_basis.signature(constraints)
    same = (_goal_key(inputs.get("goal")) == _goal_key(raw_goal) and inputs.get("effective_level") == level
            and inputs.get("fit", fit) == fit)
    covered = {week.monday for week in old}
    needed = [_monday(start) + timedelta(weeks=k) for k in range((_monday(end) - _monday(start)).days // 7 + 1)]
    if same and not force and all(monday in covered for monday in needed):
        return old, stored
    kept = [week for week in old if week.monday < _monday(start)]
    building = 0
    for week in reversed(kept):
        if week.lighter:
            break
        building += 1
    redrawn = plan_skeleton.build_skeleton(SkeletonInputs(
        start=_monday(start), effective_level=level, recent_weekly_minutes=base,
        recent_running_days=running_days, goal=plan_generator.goal_from_dict(raw_goal),
        horizon_weeks=FITNESS_HORIZON_WEEKS, lighter_offset=building % plan_skeleton.LIGHTER_EVERY))
    # Injury care counts from the first week of the whole path, not from the redraw.
    origin = old[0].monday if old else _monday(start)
    weeks = [*kept, *planning_basis.fit(redrawn, constraints, origin)[0]]
    return weeks, {**stored, "inputs": {"goal": raw_goal, "effective_level": level, "fit": fit},
                   "weeks": [week.to_dict() for week in weeks]}


def _minutes_by_week(sessions: list[dict]) -> dict[date, float]:
    out: dict[date, float] = {}
    for item in sessions:
        session = plan_generator.session_from_dict(item)
        minutes = plan_generator._running_minutes(session)
        if minutes:
            out[_monday(session.date)] = out.get(_monday(session.date), 0.0) + minutes
    return out


def _daily(days, planned: list[dict], today: date, start: date, known) -> dict[date, float]:
    """Running minutes by day before the window, read as `_seed` reads the weeks."""
    tracked = known.connected or any(day.sessions > 0 or day.run_minutes > 0 for day in days)
    cut = date.min if not tracked else (known.known_until or date.min) if known.stale else today
    out = {day.day: day.run_minutes for day in days if day.day <= cut and day.run_minutes > 0}
    for item in planned:
        if cut.isoformat() < item["date"] < start.isoformat():
            session = plan_generator.session_from_dict(item)
            out[session.date] = out.get(session.date, 0.0) + plan_generator._running_minutes(session)
    return out


def _seed(context, days, planned: list[dict], today: date, start: date, known):
    """What the written weeks before the window count for. With training in the history,
    what was actually run (plus what is still planned before the window); without any --
    no watch, nothing connected -- the program's own weeks, or it could never grow.
    Days a stopped sync has not reported count as planned: no data is not a skipped run."""
    tracked = known.connected or any(day.sessions > 0 or day.run_minutes > 0 for day in days)
    before = [s for s in planned if s["date"] < start.isoformat()]
    if tracked:
        cut = (known.known_until or date.min) if known.stale else today
        weeks: dict[date, float] = {}
        for day in days:
            if day.day <= cut:
                weeks[_monday(day.day)] = weeks.get(_monday(day.day), 0.0) + day.run_minutes
        unreported = [s for s in before if s["date"] > cut.isoformat()]
        for monday, minutes in _minutes_by_week(unreported).items():
            weeks[monday] = weeks.get(monday, 0.0) + minutes
        longest = context.recent_longest_run
        if known.stale:
            since = (start - timedelta(weeks=plan_rules.LONGEST_RUN_WEEKS)).isoformat()
            longest = max([longest or 0.0, *(plan_generator._running_minutes(plan_generator.session_from_dict(s))
                                             for s in unreported if s["date"] >= since)]) or None
    else:
        weeks = _minutes_by_week(before)
        since = (start - timedelta(weeks=plan_rules.LONGEST_RUN_WEEKS)).isoformat()
        longest = max((plan_generator._running_minutes(plan_generator.session_from_dict(s))
                       for s in before if s["date"] >= since), default=0.0) or None
    weeks = {monday: minutes for monday, minutes in weeks.items()
             if monday >= _monday(start) - timedelta(weeks=plan_rules.RECENT_WEEKS)}
    return replace(context, done_weeks=weeks, recent_longest_run=longest)


def _last_full_week(stored: dict | None, own: list[dict], covered: date, race: date | None):
    """(minutes, longest run) of the latest whole, ordinary week written: what a program
    holds to while it does not know what was run."""
    ordinary = {week["monday"] for week in (stored or {}).get("weeks") or []
                if not week["lighter"] and week["phase"] not in (plan_skeleton.PHASE_TAPER, plan_skeleton.PHASE_RACE)}
    by_week: dict[date, list[float]] = {}
    for item in own:
        session = plan_generator.session_from_dict(item)
        minutes = plan_generator._running_minutes(session)
        if minutes and session.date != race:
            by_week.setdefault(_monday(session.date), []).append(minutes)
    for monday in sorted(by_week, reverse=True):
        if monday.isoformat() in ordinary and monday + timedelta(days=6) <= covered:
            return round(sum(by_week[monday])), round(max(by_week[monday]))
    return None, None


def _held(week: plan_generator.WindowWeek, hold: int, longest: int, level: int) -> plan_generator.WindowWeek:
    """No more than the last week known to fit; lighter and taper weeks stay lighter."""
    if week.race is not None:
        return week
    ratio = (plan_skeleton.LIGHTER_RATIO[level - 1] if week.skeleton.lighter
             else plan_skeleton.BEFORE_RACE_RATIO if week.skeleton.phase == plan_skeleton.PHASE_TAPER else 1)
    target = min(week.target, round(hold * ratio))
    reason = week.target_reason
    if target < week.target:
        reason += f" Fermo a {target} minuti finché non ricevo le tue corse."
    return replace(week, target=target, long_run_max=min(week.long_run_max, longest), target_reason=reason)


@dataclass
class _Next:
    start: date
    end: date
    sessions: list[dict]
    skeleton: dict
    seen: dict
    source: str
    level: int
    # Set while the runs are not arriving: the volume held, and what to tell the user.
    hold: int | None = None
    hold_long: int | None = None
    note: str | None = None


def _repeated(window: plan_generator.Window, own: list[dict], written: list) -> list:
    """The latest week of the program's other sports, repeated: without a model there is
    nothing better to write than what the athlete was already doing."""
    others = [s for s in own if s["sport"] != plan_rules.RUNNING and s["sport"] in window.sports
              and s["date"] < window.start.isoformat()]
    if not others:
        return []
    last = _monday(date.fromisoformat(max(s["date"] for s in others)))
    pattern = [plan_generator.session_from_dict(s) for s in others
               if _monday(date.fromisoformat(s["date"])) == last]
    most = window.limit("max_sessions_per_day")
    out: list = []
    for week in window.weeks:
        for session in pattern:
            day = week.monday + timedelta(days=session.date.weekday())
            if not window.start <= day <= window.end or window.room(day) < plan_generator._day_minutes(session):
                continue
            if most is not None and window.occupied(day)[0] + sum(s.date == day for s in [*written, *out]) >= most:
                continue
            out.append(replace(session, date=day))
    return out


def _next_window(user_id: str, row: dict, program: dict, today: date, compose) -> _Next | None:
    from . import athlete
    from .programs import validate_sessions

    plan_id, config = row["plan_id"], row["config"]
    race = plan_generator.goal_from_dict(program["goal"])
    start = max(row["covered_until"], today) + timedelta(days=1)
    end = plan_generator.window_dates(today, race)[1]
    if start > end:
        return None

    basis = planning_basis.load(user_id, today, write=True)
    days, constraints, known = basis.days, basis.constraints, basis.history
    seen = plan_store.snapshot(user_id, start, end)
    own = plan_store.list_sessions(user_id, plan_id=plan_id)
    others = [s for s in plan_store.list_sessions(user_id, only_active=True) if s["plan_id"] != plan_id]
    context = _seed(basis.recorded, days, [*own, *others], today, start, known)
    level = context.effective_level
    recent = [v for monday, v in context.done_weeks.items()
              if _monday(start) - timedelta(weeks=plan_rules.BUILD_WEEKS) <= monday < _monday(start)]
    base = max(filter(None, [context.recent_weekly_minutes, *recent]), default=None)
    path_args = dict(raw_goal=program["goal"], level=level, start=start, end=end, base=base,
                     running_days=basis.running_days, constraints=constraints)
    weeks, skeleton = _path(program["skeleton"], **path_args)
    sports = tuple(config.get("sports") or program["sports"] or [plan_rules.RUNNING])
    hold = hold_long = None
    if known.stale:
        hold, hold_long = config.get("hold"), config.get("hold_long")
        if not hold:
            hold, hold_long = _last_full_week(program["skeleton"], own, row["covered_until"],
                                              race.race_date if race else None)

    def window_for(weeks) -> plan_generator.Window:
        window = plan_generator.build_window(
            today=today, skeleton=weeks, context=context, days=days, goal=race, constraints=constraints,
            bands=basis.bands, start=start, end=end, prior=_daily(days, [*own, *others], today, start, known),
            # Everything already written stays, this program's included: the window only adds.
            stored=[{**s, "locked": True} for s in [*own, *others]])
        if hold:
            window.weeks = [_held(w, hold, hold_long, level) for w in window.weeks]
        window.sports = sports
        return window

    window = window_for(weeks)
    behind = any(w.whole and not w.skeleton.lighter and w.target < w.skeleton.target_minutes * REBUILD_BELOW
                 for w in window.weeks[:1])
    # "Behind" means training missed; with the runs not arriving nobody knows that.
    if behind and not known.stale and (race is None or (race.race_date - start).days >= SETTLED_WEEKS * 7):
        weeks, skeleton = _path(skeleton, force=True, **path_args)
        window = window_for(weeks)

    sessions, source = None, plan_generator.SOURCE_AI
    room = any(w.to_plan >= plan_generator.MIN_EASY_MINUTES for w in window.weeks)
    if (room or sports != (plan_rules.RUNNING,)) and (compose is not None or llm.configured()):
        try:
            sessions = plan_generator.ask_model(
                window, compose or llm.compose_plan, mode="rebuild", sports=list(sports),
                user_prompt=config.get("user_prompt"),
                user_context={"availability": constraints, "goal": program["goal"],
                              "athlete_profile": athlete.generation_context(user_id)},
            ).sessions
        except Exception:
            logger.warning("Modello non disponibile per il rinnovo di %s", plan_id, exc_info=True)
    if sessions is None:
        source = plan_generator.SOURCE_RULES
        sessions = plan_generator.compose_rules(window)
        extra = _repeated(window, own, sessions)
        if extra and not plan_generator.check([*sessions, *extra], window):
            sessions = [*sessions, *extra]

    proposed = [*sessions, *window.fixed]
    if not proposed and not window.locked:
        raise plan_generator.GenerationFailed(["La disponibilità dichiarata non lascia spazio a nuove sedute."])
    data = [plan_generator.session_to_dict(s) for s in sorted(proposed, key=lambda s: s.date)]
    note = (f"{known.missing}: per questo non ho né aumentato né ridotto il volume."
            if known.stale else None)
    return _Next(start, end, validate_sessions(data) if data else [], skeleton, seen, source, level,
                 hold, hold_long, note)


def _publish(user_id: str, row: dict, program: dict, window: _Next, today: date, token: str) -> Outcome:
    from . import history, levels, programs

    plan_id = row["plan_id"]
    mode = history.load_profile(user_id)["adaptation_mode"] or levels.default_adaptation_mode(window.level)
    ask = row["status"] == "ask" or mode == "proposta" or row["config"].get("ask_next")
    payload = {
        "plan_id": plan_id, "start": window.start.isoformat(), "end": window.end.isoformat(),
        "covered_until": row["covered_until"].isoformat(), "sessions": window.sessions,
        "skeleton": window.skeleton, "expected": window.seen,
        "hold": window.hold, "hold_long": window.hold_long, "note": window.note,
    }
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        programs._lock(cur)
        cur.execute("SELECT lease_token FROM plan_renewal WHERE user_id=%s AND plan_id=%s FOR UPDATE",
                    [user_id, plan_id])
        current = cur.fetchone()
        if not current or current["lease_token"] != token:
            # The lease ran out and another process took over: its window is the one.
            return Outcome("busy", plan_id)
        undo = {}
        if ask:
            cur.execute("""UPDATE plan_renewal SET attempts=0, retry_after=NULL, last_error=NULL, updated_at=now()
                           WHERE user_id=%s AND plan_id=%s""", [user_id, plan_id])
        else:
            undo = {"renewal": apply_locked(cur, user_id, payload, today)}
        _record(cur, user_id, today, program, payload, undo, "pending" if ask else "applied", window.source)
    if not ask:
        programs.calendar_changed(user_id)
    return Outcome("proposed" if ask else "applied", plan_id, window.end, window.source)


def _record(cur, user_id: str, today: date, program: dict, payload: dict, undo: dict, status: str,
            source: str) -> None:
    """The renewal as an adaptation: the same card to accept or undo, the same notification."""
    start, end = (date.fromisoformat(payload[k]) for k in ("start", "end"))
    span = f"dal {start.day}/{start.month} al {end.day}/{end.month}"
    ready = "Ho aggiunto" if status == "applied" else "Sono pronte"
    message = f"{ready} le prossime settimane di «{program['name']}», {span}."
    if payload.get("note"):
        message += f" {payload['note']}"
    events = [{"key": f"rinnovo:{payload['plan_id']}:{payload['end']}", "kind": "rinnovo",
               "day": today.isoformat(), "message": message}]
    by_day: dict[str, list[str]] = {}
    for session in payload["sessions"]:
        by_day.setdefault(session["date"], []).append(session["title"])
    changes = [{"date": day, "before": [], "after": titles, "reason": "Nuove settimane del programma"}
               for day, titles in sorted(by_day.items())]
    cur.execute(
        """INSERT INTO plan_adaptation (id,user_id,day,status,events,changes,conflicts,ops,undo,source)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        [str(uuid4()), user_id, today, status, Jsonb(events), Jsonb(changes), Jsonb([]),
         Jsonb({"renewal": payload}), Jsonb(undo), source])


def apply_locked(cur, user_id: str, payload: dict, today: date) -> dict:
    """Append the window. The caller holds the planning lock. Returns what undo needs."""
    from . import programs
    from .plan_adaptation import _content

    plan_id = payload["plan_id"]
    start, end = date.fromisoformat(payload["start"]), date.fromisoformat(payload["end"])
    cur.execute("SELECT * FROM plan_renewal WHERE user_id=%s AND plan_id=%s FOR UPDATE", [user_id, plan_id])
    row = cur.fetchone()
    cur.execute("SELECT 1 FROM user_training_plan WHERE user_id=%s AND id=%s AND is_active", [user_id, plan_id])
    if (not cur.fetchone() or not row or row["status"] not in ("on", "ask")
            or row["covered_until"].isoformat() != payload["covered_until"]
            or plan_store._snapshot(cur, user_id, start, end) != payload["expected"]):
        raise plan_store.PlanChanged(user_id)
    cur.execute("SELECT date,sport FROM plan_session WHERE user_id=%s AND plan_id=%s AND date BETWEEN %s AND %s",
                [user_id, plan_id, start, end])
    taken = {(item["date"].isoformat(), item["sport"]) for item in cur.fetchall()}
    added = []
    for session in payload["sessions"]:
        if session["date"] < today.isoformat() or (session["date"], session["sport"]) in taken:
            continue
        created = plan_store._insert_session(cur, user_id, session, origin="ai", plan_id=plan_id)
        added.append({"id": created["id"], "content": _content(created)})
    config = {key: value for key, value in row["config"].items()
              if key not in ("ask_next", "adopted", "hold", "hold_long")}
    config.update({key: payload[key] for key in ("hold", "hold_long") if payload.get(key)})
    cur.execute("""UPDATE plan_renewal SET status='on', config=%s, covered_until=%s, attempts=0,
                   retry_after=NULL, last_error=NULL, updated_at=now() WHERE user_id=%s AND plan_id=%s""",
                [Jsonb(config), end, user_id, plan_id])
    cur.execute("UPDATE user_training_plan SET skeleton=%s, updated_at=now() WHERE user_id=%s AND id=%s",
                [Jsonb(payload["skeleton"]), user_id, plan_id])
    programs._refresh_sports(cur, user_id, plan_id)
    return {"plan_id": plan_id, "covered_until": payload["covered_until"], "end": payload["end"], "added": added}


def refused_locked(cur, user_id: str, payload: dict, now: datetime) -> None:
    """A proposal turned down. To the first question of an old program the answer is final;
    otherwise the next weeks are proposed again in a few days."""
    cur.execute("SELECT status,config FROM plan_renewal WHERE user_id=%s AND plan_id=%s FOR UPDATE",
                [user_id, payload["plan_id"]])
    row = cur.fetchone()
    if not row:
        return
    if row["status"] == "ask" and row["config"].get("adopted"):
        cur.execute("UPDATE plan_renewal SET status='off', updated_at=now() WHERE user_id=%s AND plan_id=%s",
                    [user_id, payload["plan_id"]])
    else:
        cur.execute("""UPDATE plan_renewal SET retry_after=%s, last_error=%s, updated_at=now()
                       WHERE user_id=%s AND plan_id=%s""",
                    [now + AFTER_REFUSAL, _REFUSED, user_id, payload["plan_id"]])


def undo_locked(cur, user_id: str, undo: dict, now: datetime) -> None:
    """Take the appended sessions back, only while they are exactly as written."""
    from . import programs
    from .plan_adaptation import _content

    cur.execute("SELECT config,covered_until FROM plan_renewal WHERE user_id=%s AND plan_id=%s FOR UPDATE",
                [user_id, undo["plan_id"]])
    row = cur.fetchone()
    if not row or row["covered_until"].isoformat() != undo["end"]:
        raise plan_store.PlanChanged(user_id)
    completed = programs._completed_ids(cur, user_id)
    for item in undo["added"]:
        current = plan_store._locked_session(cur, user_id, item["id"])
        if current["locked"] or item["id"] in completed or _content(current) != item["content"]:
            raise plan_store.PlanChanged(user_id)
    for item in undo["added"]:
        cur.execute("DELETE FROM plan_session WHERE user_id=%s AND id=%s", [user_id, item["id"]])
    # Turned down once: from now on the next weeks are asked, not applied.
    config = {**row["config"], "ask_next": True}
    cur.execute("""UPDATE plan_renewal SET config=%s, covered_until=%s, retry_after=%s, last_error=%s,
                   updated_at=now() WHERE user_id=%s AND plan_id=%s""",
                [Jsonb(config), undo["covered_until"], now + AFTER_REFUSAL, _REFUSED, user_id, undo["plan_id"]])


# ---- every program -------------------------------------------------------------------------


def renew_user(user_id: str, *, today: date | None = None, now: datetime | None = None,
               compose=None) -> list[Outcome]:
    today = today or _today()
    now = now or datetime.now(timezone.utc)
    adopt(user_id, today)
    rows = _query("SELECT plan_id FROM plan_renewal WHERE user_id=%s AND status<>'off' ORDER BY plan_id", [user_id])
    out = []
    for row in rows:
        try:
            out.append(renew(user_id, row["plan_id"], today=today, now=now, compose=compose))
        except Exception:
            logger.exception("Rinnovo del programma %s fallito", row["plan_id"])
            out.append(Outcome("failed", row["plan_id"]))
    return out


def run_due(*, today: date | None = None, now: datetime | None = None, compose=None) -> list[Outcome]:
    users = _query("SELECT DISTINCT user_id FROM user_training_plan WHERE is_active ORDER BY user_id", [])
    out = []
    for row in users:
        try:
            out += renew_user(row["user_id"], today=today, now=now, compose=compose)
        except Exception:
            logger.exception("Rinnovo dei programmi fallito per un utente")
    return out


# ---- what the user is told -----------------------------------------------------------------


def status(user_id: str, today: date | None = None) -> dict[str, dict]:
    """By program id: whether it goes on by itself, how far it is written, and what to say
    when few days are left."""
    today = today or _today()
    rows = _query(
        """SELECT r.plan_id, r.status, r.covered_until, r.last_error, p.name, p.is_active, p.goal,
                  EXISTS(SELECT 1 FROM plan_adaptation a WHERE a.user_id=r.user_id AND a.status='pending'
                         AND a.ops->'renewal'->>'plan_id'=r.plan_id) AS pending
             FROM plan_renewal r JOIN user_training_plan p ON p.user_id=r.user_id AND p.id=r.plan_id
            WHERE r.user_id=%s""",
        [user_id])
    out = {}
    missing = planning_basis.history_state(user_id, today).missing if rows else None
    for row in rows:
        race = plan_generator.goal_from_dict(row["goal"])
        state = "paused" if not row["is_active"] and row["status"] in ("on", "ask") else row["status"]
        left = (row["covered_until"] - today).days
        message = None
        reaches_race = race is not None and row["covered_until"] >= race.race_date
        if state in ("on", "ask") and left < WARN_DAYS and not reaches_race:
            when = f"finisce tra {left} giorni" if left > 1 else "finisce domani" if left == 1 else "è finito"
            head = f"Il calendario di «{row['name']}» {when}"
            if row["pending"]:
                message = f"{head}: conferma le prossime settimane."
            elif row["last_error"] == _REFUSED:
                message = f"{head}: te le ripropongo fra pochi giorni."
            elif row["last_error"]:
                message = (f"{head} e non sono riuscito a scrivere le prossime settimane. "
                           "Riprovo da solo; controlla la disponibilità.")
        if missing and state in ("on", "ask"):
            warning = (f"{missing}: non so cosa hai fatto, quindi non aumento né riduco il volume. "
                       "Controlla il collegamento.")
            message = f"{message} {warning}" if message else warning
        out[row["plan_id"]] = {
            "status": state, "detailed_until": row["covered_until"].isoformat(),
            "race_date": race.race_date.isoformat() if race else None, "message": message,
        }
    return out


def notice(user_id: str, today: date | None = None) -> str | None:
    messages = [item["message"] for item in status(user_id, today).values() if item["message"]]
    return " ".join(messages) or None


# ---- the path before there is a program -----------------------------------------------------


def _pace(band) -> str:
    return f"{band.faster // 60}:{band.faster % 60:02d}-{band.slower // 60}:{band.slower % 60:02d}"


def preview(user_id: str, asked: dict, *, today: date | None = None) -> dict:
    """The path and the first week a program would have, from the rules alone: nothing is
    written, no model is called and no credit is used. What `asked` does not say is read
    from what is saved, as a draft does."""
    from .programs import PlanningError

    today = today or _today()
    race = None
    if asked.get("race_date"):
        race = plan_generator.goal_from_dict({**asked, "race_date": str(asked["race_date"])})
        if race is None or race.race_date <= today:
            raise PlanningError("Per una gara servono distanza e una data futura.")
    basis = planning_basis.load(user_id, today, asked=asked)
    if not planning_basis.day_caps(basis.constraints):
        raise PlanningError("Con questa disponibilità non c'è posto per una corsa: servono almeno "
                            f"{plan_generator.MIN_EASY_MINUTES} minuti in un giorno.")
    notes = ["È un'anteprima calcolata con le regole: le sedute del programma possono essere diverse."]
    if basis.source == planning_basis.SOURCE_DECLARED:
        notes.append("Senza uno storico recente parto dal volume e dalla frequenza che hai indicato.")
    if basis.history.missing:
        notes.append(f"{basis.history.missing}: parto dagli ultimi dati che ho, senza ridurre il volume.")
    weeks, clipped = planning_basis.path(basis, race, today + timedelta(days=1), horizon_weeks=FITNESS_HORIZON_WEEKS)
    if clipped:
        notes.append("Il volume è limitato dal tempo che hai nei giorni disponibili.")
    if basis.constraints.get("injured"):
        notes.append("Con un infortunio indicato, niente sedute di qualità nelle prime quattro settimane. "
                     "Se hai dolore senti un professionista.")
    bands = basis.bands
    if bands is None:
        notes.append("Senza uno storico o un tempo recente le sedute sono a durata, senza ritmi.")

    others = [{**s, "locked": True} for s in plan_store.list_sessions(user_id, only_active=True)]
    window = plan_generator.build_window(today=today, skeleton=weeks, context=basis.context, stored=others,
                                         days=basis.days, bands=bands, goal=race, constraints=basis.constraints)
    try:
        sessions = [*plan_generator.compose_rules(window), *window.fixed]
    except plan_generator.GenerationFailed:
        sessions = list(window.fixed)
        notes.append("Non riesco a proporre la prima settimana dentro questi limiti.")
    return {
        "level": basis.level,
        "basis": basis.source,
        "race_date": race.race_date if race else None,
        "paces": {"easy": _pace(bands.easy), "threshold": _pace(bands.threshold), "fast": _pace(bands.fast)}
        if bands else None,
        "paces_source": basis.bands_source,
        "weeks": [week.to_dict() for week in weeks],
        "first_week": [plan_generator.session_to_dict(s) for s in sorted(sessions, key=lambda s: s.date)
                       if s.date < window.start + timedelta(days=7)],
        "notes": notes,
    }


# ---- the periodic job ----------------------------------------------------------------------


def start_background() -> threading.Event | None:
    """Hourly renewal inside the API process: it needs no system timer, and several
    processes are safe. `PASSO_PLAN_RENEWAL=off` turns it off. Returns the stop event."""
    if os.getenv("PASSO_PLAN_RENEWAL", "").strip().lower() == "off":
        return None
    stop = threading.Event()

    def loop() -> None:
        wait = FIRST_DELAY_SECONDS
        while not stop.wait(wait):
            wait = INTERVAL_SECONDS
            try:
                run_due()
            except Exception:
                logger.exception("Giro di rinnovo fallito")

    threading.Thread(target=loop, name="passo-plan-renewal", daemon=True).start()
    return stop


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    results = run_due()
    print(", ".join(f"{kind}={sum(r.kind == kind for r in results)}" for kind in sorted({r.kind for r in results}))
          or "nessun programma da rinnovare")


if __name__ == "__main__":
    main()
