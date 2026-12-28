"""Actions on the Garmin calendar, some of which hit a Passo session.

The database is the source of truth: the session changes first, through the same domain
service as the Piano screens, and Garmin follows with the same pass the push runs. A
workout Passo matched but did not create still needs the user's confirmation before
anything is written, and a session changes only if that confirmation names it. Which
entries are sessions is read under the user's lock, which is taken here.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date as date_type

from . import garmin_push, plan_store, programs
from .garmin_sync import (
    DeleteResult,
    GarminMutationError,
    GarminSyncError,
    RescheduleResult,
    ScheduledWorkout,
    has_passo_marker,
)

logger = logging.getLogger(__name__)

MOVE_PENDING = "Spostata in Passo. Garmin da aggiornare: lo completo al prossimo invio."
MOVE_PENDING_MATCHED = ("Spostata in Passo. Garmin da aggiornare: controlla che la vecchia data "
                        "non sia rimasta nel calendario.")
DELETE_PENDING = "Seduta tolta dal piano di Passo. Garmin da aggiornare: lo completo al prossimo invio."
DELETE_PENDING_MATCHED = ("Seduta tolta dal piano di Passo. Garmin da aggiornare: controlla se il workout "
                          "è ancora nel calendario.")
NOT_DELETED = "Garmin non ha confermato l’eliminazione. Riprova."
ALREADY_THERE = "L’allenamento è già in calendario quel giorno. Aggiorna il calendario."
NAME_TO_DELETE = "La seduta collegata viene tolta anche dal piano di Passo: confermalo per continuare."
NAME_TO_MOVE = "La seduta collegata si sposta anche nel piano di Passo: confermalo per continuare."
# Answers about what the user asked for, not about Garmin being out of reach.
REFUSALS = {"external_workout", "passo_session", "workout_changed", "sync_running", "read_only"}


@dataclass
class Outcome:
    result: DeleteResult | RescheduleResult
    session_id: str | None = None
    pending: bool = False
    warning: str | None = None


def _owned(user_id: str, session_id: str, checked, tokens) -> bool:
    if checked.definition is None:  # gone from the library: only the record can tell
        return garmin_push.made_by_passo(user_id, session_id)
    workout = checked.source or checked.destination
    return any(has_passo_marker(checked.definition, token) for token in tokens.get(workout.workout_id, ()))


def _unreachable(exc: Exception) -> bool:
    return isinstance(exc, GarminSyncError) and not (
        isinstance(exc, GarminMutationError) and exc.category in REFUSALS)


def _locked(user_id: str, workouts: list[ScheduledWorkout], work: Callable):
    """Run `work(linked)` with the lock held. A refusal carries the sessions involved."""
    with garmin_push.sync_lock(user_id) as acquired:
        if not acquired:
            raise GarminMutationError(409, "sync_running", "Un invio a Garmin è già in corso")
        linked = garmin_push.linked_sessions(user_id, workouts)
        try:
            return work(linked)
        except GarminMutationError as exc:
            exc.linked = linked
            raise


def _require_named(workouts, linked, confirmed: set[str], external: set[int], message: str) -> None:
    """Refuse unless the confirmation names every session about to change."""
    missing = [w for w in workouts
               if linked.get(w.scheduled_workout_id) and linked[w.scheduled_workout_id] not in confirmed]
    if missing:
        error = GarminMutationError(409, "passo_session", message, workouts=missing)
        error.external = external
        raise error


def _direct(user_id: str, workouts: list[ScheduledWorkout], open_sync: Callable, apply: Callable):
    """No session involved: the change is Garmin's alone."""
    workout_ids = {workout.workout_id for workout in workouts}

    def work(sync):
        garmin_push.claim_legacy(user_id, workout_ids, sync)
        return apply(sync, garmin_push.ownership_tokens(user_id, workout_ids))

    return open_sync(user_id, work)


def move(user_id: str, workout: ScheduledWorkout, new_date: date_type, confirm_external_ids: list[int],
         confirm_session_ids: list[str], open_sync: Callable) -> Outcome:
    def run(linked):
        session_id = linked.get(workout.scheduled_workout_id)
        if session_id:
            return _move_session(user_id, session_id, workout, new_date, confirm_external_ids,
                                 set(confirm_session_ids), linked, open_sync)
        return Outcome(_direct(user_id, [workout], open_sync, lambda sync, tokens: sync.reschedule_workout(
            workout, new_date, confirm_external_ids=confirm_external_ids, managed_tokens=tokens,
            track=garmin_push.move_tracker(user_id, sync))))

    return _locked(user_id, [workout], run)


def _move_session(user_id, session_id, workout, new_date, confirm_external_ids, confirmed, linked, open_sync):
    programs.check_move_date(user_id, session_id, new_date)
    written = matched = pending = False

    def write():
        nonlocal written
        programs.update_session(user_id, session_id, {"date": new_date.isoformat()}, notify=False,
                                require_active=True)
        written = True

    def work(sync):
        nonlocal matched, pending
        garmin_push.check_users_move(user_id, session_id, sync, workout, new_date)
        garmin_push.claim_legacy(user_id, {workout.workout_id}, sync)
        tokens = garmin_push.ownership_tokens(user_id, {workout.workout_id})
        ours = garmin_push.move_arrivals(user_id)
        checked, = sync._preflight_workouts([workout], confirm_external_ids, tokens,
                                            move_dates={workout.scheduled_workout_id: new_date}, ours=ours)
        # The entry the user picked up is gone: what is on the new day must not take its place.
        if (checked.source is None and checked.destination.scheduled_workout_id != workout.scheduled_workout_id
                and not ours(workout, checked.destination)):
            raise GarminMutationError(409, "workout_changed", ALREADY_THERE)
        matched = not _owned(user_id, session_id, checked, tokens)
        if matched:  # the user's workout: confirmed, so move that very entry and follow it
            _require_named([workout], linked, confirmed, {workout.scheduled_workout_id}, NAME_TO_MOVE)
            write()
            track = garmin_push.confirmed_move_tracker(user_id, session_id, sync)
            pending = not sync._move_verified_workout(workout, checked, new_date, track=track).success
            settled = checked.source or checked.destination
            if checked.source is None or checked.source.date == new_date:  # nothing to write
                track(settled, checked.definition, new_date, None).moved(settled.scheduled_workout_id)
        else:
            write()
            garmin_push.expect_removal(user_id, session_id)
        pending = bool(garmin_push.align(user_id, sync, {session_id})) or pending

    try:
        open_sync(user_id, work)
    except Exception as exc:
        if not written:
            if not (_unreachable(exc) and garmin_push.made_by_passo(user_id, session_id)):
                raise
            write()
            garmin_push.expect_removal(user_id, session_id)
        logger.warning("Garmin da aggiornare dopo uno spostamento", exc_info=True)
        pending = True

    warning = (MOVE_PENDING_MATCHED if matched else MOVE_PENDING) if pending else None
    return Outcome(DeleteResult(workout, success=True), session_id, pending, warning)


def _removed(user_id: str, results: list[DeleteResult]) -> None:
    garmin_push.close_direct_moves(user_id, {r.workout.scheduled_workout_id for r in results if r.success})


def delete(user_id: str, workouts: list[ScheduledWorkout], confirm_external_ids: list[int],
           confirm_session_ids: list[str], open_sync: Callable) -> list[Outcome]:
    """Every check comes before the first write, for the whole selection."""

    def run(linked):
        if linked:
            return _delete_sessions(user_id, workouts, linked, confirm_external_ids,
                                    set(confirm_session_ids), open_sync)
        results = _direct(user_id, workouts, open_sync, lambda sync, tokens: sync.delete_all(
            workouts, confirm_external_ids=confirm_external_ids, managed_tokens=tokens,
            passo_entries=garmin_push.passo_entries(user_id, {w.workout_id for w in workouts})))
        _removed(user_id, results)
        return [Outcome(result) for result in results]

    return _locked(user_id, workouts, run)


def _delete_sessions(user_id, workouts, linked, confirm_external_ids, confirmed, open_sync):
    session_ids = set(linked.values())
    results: dict[int, DeleteResult] = {w.scheduled_workout_id: DeleteResult(w, success=True) for w in workouts}
    written = False
    pending: set[str] = set()
    # Entries Passo did not create: deleted one by one, as confirmed.
    direct: list[ScheduledWorkout] = []

    def write():
        nonlocal written
        programs.delete_sessions(user_id, session_ids, require_active=True,
                                 before_delete=lambda cur: garmin_push.expect_removals(cur, user_id, session_ids))
        written = True

    def work(sync):
        nonlocal direct, pending
        ids = {w.workout_id for w in workouts}
        garmin_push.claim_legacy(user_id, ids, sync)
        tokens = garmin_push.ownership_tokens(user_id, ids)
        checks = sync._preflight_workouts(workouts, confirm_external_ids, tokens)
        direct = []
        for workout, checked in zip(workouts, checks):
            session_id = linked.get(workout.scheduled_workout_id)
            if not (session_id and _owned(user_id, session_id, checked, tokens)):
                direct.append(workout)
        _require_named(workouts, linked, confirmed, {w.scheduled_workout_id for w in direct}, NAME_TO_DELETE)
        write()
        if direct:
            garmin_push.finish_users_moves(user_id, session_ids, sync,
                                           {w.scheduled_workout_id for w in workouts})
            direct_ids = {w.workout_id for w in direct}
            done = sync.delete_all(
                direct, confirm_external_ids=[i for i in confirm_external_ids if i in direct_ids],
                managed_tokens=tokens, passo_entries=garmin_push.passo_entries(user_id, direct_ids))
            _removed(user_id, done)
            results.update((workout.scheduled_workout_id, result) for workout, result in zip(direct, done))
            direct = []
        pending = garmin_push.align(user_id, sync, session_ids)

    try:
        open_sync(user_id, work)
    except Exception as exc:
        if not written:
            all_ours = all(
                w.scheduled_workout_id in linked
                and garmin_push.made_by_passo(user_id, linked[w.scheduled_workout_id]) for w in workouts)
            if not (_unreachable(exc) and all_ours):
                raise
            _require_named(workouts, linked, confirmed, set(), NAME_TO_DELETE)
            write()
        logger.warning("Garmin da aggiornare dopo un'eliminazione", exc_info=True)
        pending = set(session_ids)
        for workout in direct:
            results[workout.scheduled_workout_id] = DeleteResult(workout, success=False, error=NOT_DELETED)

    outcomes = []
    for workout in workouts:
        result = results[workout.scheduled_workout_id]
        session_id = linked.get(workout.scheduled_workout_id)
        late = session_id in pending if session_id else False
        warning = DELETE_PENDING if late else None
        if session_id and not result.success:  # gone from Passo, but the push leaves this entry alone
            result, late, warning = DeleteResult(result.workout, success=True), True, DELETE_PENDING_MATCHED
        outcomes.append(Outcome(result, session_id, late, warning))
    return outcomes
