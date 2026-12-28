from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from uuid import uuid4

import requests
from datetime import date, datetime

from dotenv import load_dotenv

from . import service
from .garmin_sync import GarminMutationError, GarminSyncError, garmin_readonly
from .models import RepeatBlock, SessionStep, TrainingSession
from .parser import MAX_YAML_BYTES, TrainingPlanValidationError, parse_plan_text


def _format_pace(seconds_per_km: int) -> str:
    return f"{seconds_per_km // 60}:{seconds_per_km % 60:02d}"


def _step_summary(steps: list[SessionStep]) -> str:
    if not steps:
        return "no structured steps"
    parts = []
    for step in steps:
        if isinstance(step, RepeatBlock):
            parts.append(f"{step.reps} × ({_step_summary(step.steps)})")
            continue
        unit = {"time": "min", "distance": "km", "reps": " reps"}[step.duration_type]
        part = f"{step.type} {step.duration_value:g}{unit}"
        if step.target_pace:
            slower = _format_pace(step.target_pace.slower_sec_per_km)
            faster = _format_pace(step.target_pace.faster_sec_per_km)
            part += f" @ {faster}-{slower}/km"
        parts.append(part)
    return ", ".join(parts)


def _print_dry_run(sessions: list[TrainingSession]) -> None:
    for session in sessions:
        print(f"[DRY RUN] {session.date} | {session.sport} | {session.title} | {_step_summary(session.steps)}")


def _prompt_mfa() -> str:
    return input("Garmin MFA code: ").strip()


def _login(args: argparse.Namespace) -> int:
    """Verify credentials on their own, so auth problems don't surface mid-import."""
    try:
        service.verify_login(prompt_mfa=_prompt_mfa)
    except GarminSyncError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    print("Login OK - session token cached, later runs will not need to log in again.")
    return 0


def _body(response):
    try:
        return response.json()
    except ValueError:
        return None


def _print_refusal(summary: str, error) -> None:
    """The server's own words: `{"message": ..., "details": [...]}`."""
    print(summary, file=sys.stderr)
    if not isinstance(error, dict):
        return
    details = error.get("details")
    for line in [error.get("message"), *(details if isinstance(details, list) else [])]:
        if line:
            print(line, file=sys.stderr)


def _sync(args: argparse.Namespace) -> int:
    path = Path(args.file)
    try:
        with path.open("rb") as file:
            data = file.read(MAX_YAML_BYTES + 1)
        if len(data) > MAX_YAML_BYTES:
            raise TrainingPlanValidationError(["File too large (maximum 2 MB)."])
        yaml_text = data.decode("utf-8")
        # Shape only. Which limits apply depends on what the account has saved, and only
        # the server knows that: a value it could accept is not refused here.
        parsed = parse_plan_text(yaml_text, lambda session: True)
        if not parsed.sessions:
            raise TrainingPlanValidationError(["The file must contain at least one session."])
    except (OSError, UnicodeError):
        print("Could not read the file as UTF-8 YAML.", file=sys.stderr)
        return 1
    except TrainingPlanValidationError as exc:
        for error in exc.errors:
            print(error, file=sys.stderr)
        return 1
    _print_dry_run(parsed.sessions)
    if args.dry_run:
        print("Shape check only: Passo checks the limits when the draft is created.")
        return 0
    base = os.getenv("PASSO_API_URL", "").rstrip("/")
    token = os.getenv("PASSO_ACCESS_TOKEN")
    if not (base and token):
        print("Import the YAML in the Passo app or via MCP. To create a draft here, set "
              "PASSO_API_URL and PASSO_ACCESS_TOKEN.")
        return 1
    try:
        response = requests.post(
            f"{base}/plan/drafts",
            headers={"Authorization": f"Bearer {token}"},
            json={"name": path.stem[:200] or "Imported plan", "source": "import", "kind": "program",
                  "original_yaml": yaml_text, "request_id": str(uuid4()), "inputs": {"file_name": path.name}},
            timeout=30,
            allow_redirects=False,
        )
        if response.status_code != 201:
            _print_refusal(f"Passo rejected the draft (HTTP {response.status_code}).", _body(response))
            return 1
        draft = response.json()
        draft_id = draft["id"]
    except (requests.RequestException, ValueError, KeyError, TypeError):
        print("Unable to create the Passo draft. Retry or import via the app or MCP.", file=sys.stderr)
        return 1
    if draft.get("status") == "failed":
        _print_refusal(f"Draft {draft_id} was saved with errors and cannot be activated.", draft.get("error"))
        return 1
    print(f"Draft {draft_id}. Open /week/programs/drafts/{draft_id} in Passo to review and activate.")
    return 0


def _parse_date(value: str) -> date:
    return datetime.strptime(value, "%Y-%m-%d").date()


def _list(args: argparse.Namespace) -> int:
    try:
        workouts = service.list_workouts(_parse_date(args.frm), _parse_date(args.to), prompt_mfa=_prompt_mfa)
    except GarminSyncError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    if not workouts:
        print("No scheduled workouts found in that range.")
        return 0

    for workout in workouts:
        print(f"{workout.date} | {workout.sport} | {workout.title} | id={workout.scheduled_workout_id}")
    return 0


def _delete(args: argparse.Namespace) -> int:
    if garmin_readonly():
        print("Garmin writes are disabled in read-only mode.", file=sys.stderr)
        return 1
    if not (sys.stdin.isatty() and sys.stdout.isatty()):
        print("Deleting Garmin workouts requires an interactive terminal.", file=sys.stderr)
        return 1
    try:
        preview = service.preview_deletion(
            _parse_date(args.frm),
            _parse_date(args.to),
            sport=args.sport,
            title_match=args.title_match,
            prompt_mfa=_prompt_mfa,
        )
    except GarminSyncError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    if not preview.selected:
        print("No workouts match the given filters. Nothing to delete.")
        return 0

    try:
        results = _confirm_deletion(preview)
    except GarminSyncError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    if results is None:
        return 0

    succeeded = 0
    for result in results:
        workout = result.workout
        if result.success:
            succeeded += 1
            print(f"OK   deleted {workout.date} | {workout.sport} | {workout.title}")
        else:
            print(
                f"FAIL {workout.date} | {workout.sport} | {workout.title} | {result.error}",
                file=sys.stderr,
            )

    failed = len(results) - succeeded
    print(f"\n{succeeded} succeeded, {failed} failed")
    return 1 if failed else 0


def _confirm_deletion(preview: service.DeletionPreview):
    # A standalone Garmin login cannot verify the user-bound Passo ownership token.
    try:
        return service.apply_deletion(preview)
    except GarminMutationError as exc:
        if exc.category != "external_workout" or not exc.workouts:
            raise
        external = exc.workouts
    print("Confirm deletion of these external Garmin workouts:")
    for workout in external:
        print(f"  {workout.date} | {workout.title!r} | id={workout.workout_id}")
    try:
        answer = input("Proceed with deletion? [y/N] ").strip().lower()
    except (EOFError, KeyboardInterrupt):
        answer = ""
    if answer != "y":
        print("Aborted. Nothing was deleted.")
        return None
    return service.apply_deletion(preview, confirm_external_ids=sorted({w.workout_id for w in external}))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="import_training_plan", description="Import a training plan into Garmin Connect")
    subparsers = parser.add_subparsers(dest="command", required=True)

    login_parser = subparsers.add_parser(
        "login", help="Verify credentials and cache a session token (cheapest way to test auth)"
    )
    login_parser.set_defaults(func=_login)

    sync_parser = subparsers.add_parser("sync", help="Validate YAML and create a draft in Passo")
    sync_parser.add_argument("--file", required=True, help="Path to the training-plan YAML file")
    sync_parser.add_argument("--dry-run", action="store_true", help="Check the shape and preview the file locally")
    sync_parser.set_defaults(func=_sync)

    list_parser = subparsers.add_parser("list", help="List existing Garmin Connect calendar workouts")
    list_parser.add_argument("--from", dest="frm", required=True, help="Start date (YYYY-MM-DD)")
    list_parser.add_argument("--to", required=True, help="End date (YYYY-MM-DD)")
    list_parser.set_defaults(func=_list)

    delete_parser = subparsers.add_parser("delete", help="Delete a selected subset of existing calendar workouts")
    delete_parser.add_argument("--from", dest="frm", required=True, help="Start date (YYYY-MM-DD)")
    delete_parser.add_argument("--to", required=True, help="End date (YYYY-MM-DD)")
    delete_parser.add_argument("--sport", help="Only select workouts of this sport")
    delete_parser.add_argument("--title-match", help="Only select workouts whose title contains this text (case-insensitive)")
    delete_parser.add_argument("--yes", action="store_true", help="Legacy option. Interactive confirmation is required.")
    delete_parser.set_defaults(func=_delete)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command != "sync":
        load_dotenv()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
