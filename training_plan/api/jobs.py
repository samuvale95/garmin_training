"""Process-local polling for the database-backed Garmin reconciler."""
from __future__ import annotations

import logging
import threading
import time
from contextlib import ExitStack
from dataclasses import dataclass, field, replace
from datetime import date
from uuid import uuid4

from .. import garmin_push
from ..garmin_sync import GarminRateLimitError, GarminSyncError, garmin_readonly
from . import garmin_session
from .cache import invalidate_calendar

FINISHED_JOB_RETENTION_SECONDS = 3600
PUSH_RETRY_EVERY_S = 300
LOCK_WAIT_SECONDS = 30
logger = logging.getLogger(__name__)


class SyncUnavailable(Exception):
    def __init__(self, status, category, message, retry_after_seconds=None):
        super().__init__(message)
        self.status = status
        self.category = category
        self.retry_after_seconds = retry_after_seconds


def _connection(user_id: str) -> dict:
    try:
        connection = garmin_session.status(user_id)
    except Exception as exc:
        raise SyncUnavailable(503, "integration_unavailable", "Collegamento Garmin non disponibile") from exc
    if connection.get("cooldown_active") and connection.get("reason") == "rate_limited":
        raise SyncUnavailable(429, "rate_limited", "Garmin ha chiesto di riprovare più tardi",
                              connection.get("retry_after_seconds"))
    return connection


def check_connection(user_id: str) -> bool:
    return bool(_connection(user_id)["connected"])


def require_connection(user_id: str) -> None:
    connection = _connection(user_id)
    if connection["connected"]:
        return
    if connection.get("reason") == "integration_unavailable":
        raise SyncUnavailable(503, "integration_unavailable", "Collegamento Garmin non disponibile")
    if connection.get("cooldown_active"):
        raise SyncUnavailable(409, "auth_failed", "Attendi prima di riprovare il collegamento a Garmin",
                              connection.get("retry_after_seconds"))
    raise SyncUnavailable(409, "auth_failed", "Collega o ricollega Garmin nelle impostazioni")


@dataclass
class SyncItem:
    date: date
    sport: str
    title: str
    kind: str
    status: str = "pending"
    error: str | None = None


@dataclass
class SyncJob:
    job_id: str
    user_id: str
    items: list[SyncItem] = field(default_factory=list)
    status: str = "running"
    cancel_requested: bool = False
    failure: str | None = None
    failure_category: str | None = None
    finished_at: float | None = None
    rerun: bool = False

    @property
    def completed(self) -> int:
        return sum(item.status != "pending" for item in self.items)

    @property
    def total(self) -> int:
        return len(self.items)


class SyncJobStore:
    """Jobs report progress. The links table records reconciliation across restarts."""

    def __init__(self) -> None:
        self._jobs: dict[str, SyncJob] = {}
        self._active: dict[str, SyncJob] = {}
        self._last_retry: dict[str, float] = {}
        self._lock = threading.Lock()

    def running(self, user_id: str) -> bool:
        with self._lock:
            return user_id in self._active

    def retry(self, user_id: str) -> bool:
        with self._lock:
            now = time.monotonic()
            if now - self._last_retry.get(user_id, float("-inf")) < PUSH_RETRY_EVERY_S:
                return False
            self._last_retry[user_id] = now
        return self.start(user_id, automatic=True) is not None

    def start(self, user_id: str, *, automatic: bool = False) -> str | None:
        if not user_id:
            raise ValueError("user_id is required")
        if not automatic:
            require_connection(user_id)
        if garmin_readonly():
            if automatic:
                return None
            raise SyncUnavailable(409, "read_only", "Invio Garmin disattivato in modalità di sola lettura")
        with self._lock:
            active = self._active.get(user_id)
            if active:
                active.rerun |= automatic
                return active.job_id
        held = None
        if not automatic:
            held = ExitStack()
            try:
                acquired = held.enter_context(garmin_push.sync_lock(user_id))
            except Exception as exc:
                held.close()
                raise SyncUnavailable(503, "integration_unavailable", "Avvio invio Garmin non disponibile") from exc
            if not acquired:
                held.close()
                with self._lock:
                    active = self._active.get(user_id)
                    if active:
                        return active.job_id
                raise SyncUnavailable(409, "sync_running", "Un invio a Garmin è già in corso")
        with self._lock:
            active = self._active.get(user_id)
            if active:
                if held:
                    held.close()
                active.rerun |= automatic
                return active.job_id
            now = time.monotonic()
            self._jobs = {key: job for key, job in self._jobs.items()
                          if job.finished_at is None or now - job.finished_at < FINISHED_JOB_RETENTION_SECONDS}
            self._last_retry = {key: when for key, when in self._last_retry.items()
                                if now - when < PUSH_RETRY_EVERY_S}
            job = SyncJob(job_id=uuid4().hex, user_id=user_id)
            self._jobs[job.job_id] = job
            self._active[user_id] = job
            try:
                threading.Thread(target=self._run, args=(job, automatic, held), daemon=True).start()
            except Exception:
                if held:
                    held.close()
                del self._active[user_id]
                del self._jobs[job.job_id]
                raise SyncUnavailable(503, "integration_unavailable", "Avvio invio Garmin non disponibile")
        return job.job_id

    def _cancelled(self, job) -> bool:
        with self._lock:
            return job.cancel_requested

    def _progress(self, job, session, link, kind):
        item = SyncItem(session.date if session else link.get("garmin_date") or garmin_push._today(),
                        session.sport if session else "other",
                        session.title if session else "Seduta rimossa", kind)
        with self._lock:
            job.items.append(item)

        def finish(error):
            with self._lock:
                item.status = "failed" if error else "ok"
                item.error = error

        return finish

    def _reconcile(self, job):
        def work(sync):
            try:
                return garmin_push.reconcile(
                    job.user_id, sync, cancelled=lambda: self._cancelled(job),
                    progress=lambda *args: self._progress(job, *args))
            except GarminRateLimitError:
                raise
            except GarminSyncError as exc:
                raise SyncUnavailable(503, "integration_unavailable", "Calendario Garmin non disponibile") from exc

        with self._lock:
            start = len(job.items)
        try:
            report = garmin_session.run(job.user_id, work)
        finally:
            with self._lock:
                confirmed = any(item.status == "ok" for item in job.items[start:])
            if confirmed:
                try:
                    invalidate_calendar(job.user_id)
                except Exception:
                    logger.warning("Impossibile aggiornare la cache del calendario", exc_info=True)
        if report.stopped_early == "cancelled":
            return "cancelled", None, None
        if report.stopped_early == "rate_limited":
            return "failed", "Garmin ha chiesto di riprovare più tardi", "rate_limited"
        return "done", None, None

    def _work(self, job, automatic, held):
        if garmin_readonly():
            return "failed", "Invio Garmin disattivato in modalità di sola lettura", "read_only"
        if self._cancelled(job):
            return "cancelled", None, None
        if held:
            return self._reconcile(job)
        if automatic and not check_connection(job.user_id):
            return "done", None, None
        # The automatic pass may have been queued by a different web process while
        # another worker owns the lock. Read the new plan as soon as it releases it.
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        delay = 0.5
        while not self._cancelled(job) and time.monotonic() < deadline:
            with garmin_push.sync_lock(job.user_id) as acquired:
                if acquired:
                    return self._reconcile(job)
            remaining = deadline - time.monotonic()
            if remaining > 0:
                time.sleep(min(delay, remaining))
                delay = min(delay * 2, 5)
        if self._cancelled(job):
            return "cancelled", None, None
        return "failed", "Un invio a Garmin è già in corso", "sync_running"

    def _run(self, job, automatic, held):
        while True:
            try:
                with held or ExitStack():
                    status, failure, category = self._work(job, automatic, held)
            except (SyncUnavailable, GarminRateLimitError, GarminSyncError) as exc:
                status = "failed"
                if isinstance(exc, SyncUnavailable):
                    failure, category = str(exc), exc.category
                elif isinstance(exc, GarminRateLimitError):
                    failure, category = "Garmin ha chiesto di riprovare più tardi", "rate_limited"
                elif isinstance(exc, (garmin_session.GarminCredentialsUnavailable,
                                      garmin_session.GarminRequestFailed)):
                    failure, category = "Collegamento Garmin non disponibile", "integration_unavailable"
                else:
                    failure, category = "Ricollega Garmin nelle impostazioni", "auth_failed"
            except Exception:
                logger.exception("Garmin sync job failed")
                status, failure, category = "failed", "Invio Garmin non disponibile", "server_error"
            held = None
            if category != "read_only":
                garmin_push.record_run_error(job.user_id, failure)
            with self._lock:
                if status == "done" and job.rerun and not job.cancel_requested:
                    job.rerun = False
                    continue
                job.status, job.failure, job.failure_category = status, failure, category
                job.finished_at = time.monotonic()
                self._active.pop(job.user_id, None)
                return

    def cancel_user(self, user_id: str) -> None:
        with self._lock:
            job = self._active.get(user_id)
            if job:
                job.cancel_requested = True

    def request_cancel(self, user_id: str, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None or job.user_id != user_id:
                return False
            if job.finished_at is None:
                job.cancel_requested = True
            return True

    def get(self, user_id: str, job_id: str) -> SyncJob | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None or job.user_id != user_id:
                return None
            # Polling serializes a stable copy while a worker appends progress.
            return replace(job, items=[replace(item) for item in job.items])


job_store = SyncJobStore()
