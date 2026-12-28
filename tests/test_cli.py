from datetime import date
from types import SimpleNamespace

import pytest

from training_plan import cli, service
from training_plan.garmin_sync import GarminSync, ScheduledWorkout


@pytest.fixture(autouse=True)
def no_dotenv(monkeypatch):
    """A developer's `.env` holds real credentials: no CLI test may read it."""
    monkeypatch.setattr(cli, "load_dotenv", lambda *args, **kwargs: None)


def _write_plan(tmp_path, content):
    path = tmp_path / "plan.yaml"
    path.write_text(content)
    return path


VALID_YAML = """sessions:
  - date: 2026-08-03
    sport: running
    title: Easy run
    steps:
      - repeat: 2
        steps:
          - type: interval
            duration_type: time
            duration_value: 10
"""


def forbidden(*args, **kwargs):
    raise AssertionError("Unexpected external call")


def test_sync_creates_only_a_passo_draft(tmp_path, capsys, monkeypatch):
    from uuid import UUID

    path = _write_plan(tmp_path, VALID_YAML)
    monkeypatch.setattr(service, "GarminSync", forbidden)
    monkeypatch.setenv("PASSO_API_URL", "http://localhost:8000")
    monkeypatch.setenv("PASSO_ACCESS_TOKEN", "test-token")
    sent = []

    def post(url, **kw):
        sent.append((url, kw))
        return SimpleNamespace(status_code=201, json=lambda: {"id": "test-draft"})

    monkeypatch.setattr(cli.requests, "post", post)
    assert cli.main(["sync", "--file", str(path)]) == 0
    url, options = sent[0]
    assert url == "http://localhost:8000/plan/drafts"
    assert options["headers"] == {"Authorization": "Bearer test-token"}
    assert options["json"]["source"] == "import"
    assert options["json"]["original_yaml"] == VALID_YAML
    assert UUID(options["json"]["request_id"])
    out = capsys.readouterr().out
    assert "/week/programs/drafts/test-draft" in out
    assert "test-token" not in out


def test_sync_without_api_configuration_points_to_app_and_mcp(tmp_path, capsys, monkeypatch):
    path = _write_plan(tmp_path, VALID_YAML)
    monkeypatch.setattr(service, "GarminSync", forbidden)
    monkeypatch.setattr(cli.requests, "post", forbidden)
    monkeypatch.delenv("PASSO_ACCESS_TOKEN", raising=False)
    assert cli.main(["sync", "--file", str(path)]) == 1
    assert "Passo app or via MCP" in capsys.readouterr().out


def test_sync_dry_run_prints_repeats_offline(tmp_path, capsys, monkeypatch):
    path = _write_plan(tmp_path, VALID_YAML)
    monkeypatch.setattr(service, "GarminSync", forbidden)
    monkeypatch.setattr(cli.requests, "post", forbidden)
    monkeypatch.setattr(cli, "load_dotenv", forbidden)
    assert cli.main(["sync", "--file", str(path), "--dry-run"]) == 0
    out = capsys.readouterr().out
    assert "2026-08-03" in out and "Easy run" in out and "2 × (interval 10min)" in out


def test_sync_rejects_legacy_direct_write_options(tmp_path):
    path = _write_plan(tmp_path, VALID_YAML)
    with pytest.raises(SystemExit) as exc:
        cli.main(["sync", "--file", str(path), "--update"])
    assert exc.value.code == 2


def test_sync_invalid_file_reports_errors_and_exits_nonzero(tmp_path, capsys):
    path = _write_plan(
        tmp_path,
        """
        sessions:
          - date: "not-a-date"
            sport: running
            title: Bad
        """,
    )

    exit_code = cli.main(["sync", "--file", str(path)])

    assert exit_code == 1
    err = capsys.readouterr().err
    assert "invalid date" in err


def _configured(monkeypatch, status, body):
    """The server answers the CLI with `body`; returns what was posted."""
    monkeypatch.setattr(service, "GarminSync", forbidden)
    monkeypatch.setenv("PASSO_API_URL", "http://localhost:8000")
    monkeypatch.setenv("PASSO_ACCESS_TOKEN", "test-token")
    sent = []

    def post(url, **kw):
        sent.append(kw["json"])
        return SimpleNamespace(status_code=status, json=lambda: body)

    monkeypatch.setattr(cli.requests, "post", post)
    return sent


BEYOND_YAML = VALID_YAML.replace("repeat: 2", "repeat: 100").replace("duration_value: 10", "duration_value: 5000")


def test_limits_that_depend_on_saved_data_are_left_to_the_server(tmp_path, capsys, monkeypatch):
    path = _write_plan(tmp_path, BEYOND_YAML)
    sent = _configured(monkeypatch, 201, {"id": "test-draft", "status": "draft", "error": None})
    assert cli.main(["sync", "--file", str(path)]) == 0
    assert sent[0]["original_yaml"] == BEYOND_YAML
    assert "test-draft" in capsys.readouterr().out


def test_a_draft_the_server_could_not_accept_shows_its_reasons(tmp_path, capsys, monkeypatch):
    path = _write_plan(tmp_path, BEYOND_YAML)
    _configured(monkeypatch, 201, {"id": "test-draft", "status": "failed", "error": {
        "message": "Controlla il file YAML", "details": ["entry #1: 'repeat' must be between 2 and 99"]}})
    assert cli.main(["sync", "--file", str(path)]) == 1
    captured = capsys.readouterr()
    assert "Controlla il file YAML" in captured.err and "between 2 and 99" in captured.err
    assert "review and activate" not in captured.out


@pytest.mark.parametrize("status,body,said", [
    (422, {"message": "Seduta 1: durata minima non valida", "details": ["sessions.0"]}, ["durata minima", "sessions.0"]),
    (413, {"message": "File troppo grande", "details": []}, ["File troppo grande"]),
    (401, {"message": "Sessione scaduta"}, ["Sessione scaduta"]),
    (502, None, ["HTTP 502"]),
])
def test_a_refusal_shows_what_the_server_said(tmp_path, capsys, monkeypatch, status, body, said):
    path = _write_plan(tmp_path, VALID_YAML)
    _configured(monkeypatch, status, body)
    assert cli.main(["sync", "--file", str(path)]) == 1
    err = capsys.readouterr().err
    assert all(text in err for text in [f"HTTP {status}", *said]), err
    assert "test-token" not in err


class FakeSync(GarminSync):
    writes = []

    def __init__(self, *args, **kwargs):
        self.logged_in = False
        self._client = SimpleNamespace(
            unschedule_workout=lambda workout_id: self.writes.append(("unschedule", workout_id)),
            delete_workout=lambda workout_id: self.writes.append(("delete", workout_id)),
        )

    def login(self):
        self.logged_in = True

    def list_scheduled_workouts(self, start, end):
        return [
            ScheduledWorkout(1, 10, date(2026, 8, 1), "running", "Easy Run"),
            ScheduledWorkout(2, 11, date(2026, 8, 2), "cycling", "Long Ride"),
        ]

    def workout_json(self, workout_id):
        return {"workoutName": {10: "Easy Run", 11: "Long Ride"}[workout_id]}


@pytest.fixture
def fake_delete(monkeypatch, capsys):
    FakeSync.writes = []
    monkeypatch.setattr(service, "GarminSync", FakeSync)
    monkeypatch.delenv("PASSO_GARMIN_READONLY", raising=False)
    monkeypatch.setattr(type(cli.sys.stdin), "isatty", lambda self: True)
    monkeypatch.setattr(type(cli.sys.stdout), "isatty", lambda self: True)
    return FakeSync


def test_delete_prompts_for_confirmation_and_aborts_on_decline(fake_delete, monkeypatch, capsys):
    monkeypatch.setattr("builtins.input", lambda prompt: "n")

    exit_code = cli.main(["delete", "--from", "2026-08-01", "--to", "2026-08-31"])

    assert exit_code == 0
    out = capsys.readouterr().out
    assert "Aborted" in out
    assert fake_delete.writes == []


def test_delete_yes_flag_still_requires_specific_interactive_confirmation(fake_delete, monkeypatch, capsys):

    def confirm(prompt):
        assert fake_delete.writes == []
        out = capsys.readouterr().out
        assert "external Garmin workouts" in out
        assert "2026-08-01 | 'Easy Run' | id=10" in out
        assert "2026-08-02 | 'Long Ride' | id=11" in out
        return "y"

    monkeypatch.setattr("builtins.input", confirm)

    exit_code = cli.main(["delete", "--from", "2026-08-01", "--to", "2026-08-31", "--yes"])

    assert exit_code == 0
    out = capsys.readouterr().out
    assert "2 succeeded" in out
    assert fake_delete.writes == [("unschedule", 1), ("delete", 10), ("unschedule", 2), ("delete", 11)]


def test_delete_filters_by_sport_and_title(fake_delete, monkeypatch, capsys):
    monkeypatch.setattr("builtins.input", lambda prompt: "y")

    exit_code = cli.main(
        ["delete", "--from", "2026-08-01", "--to", "2026-08-31", "--sport", "running", "--title-match", "easy"]
    )

    assert exit_code == 0
    out = capsys.readouterr().out
    assert "Easy Run" in out
    assert "Long Ride" not in out
    assert fake_delete.writes == [("unschedule", 1), ("delete", 10)]


def test_delete_fails_without_a_terminal_even_with_yes(fake_delete, monkeypatch, capsys):
    monkeypatch.setattr(cli.sys.stdin, "isatty", lambda: False)
    monkeypatch.setattr(service, "GarminSync", forbidden)
    assert cli.main(["delete", "--from", "2026-08-01", "--to", "2026-08-31", "--yes"]) == 1
    assert "interactive terminal" in capsys.readouterr().err
    assert fake_delete.writes == []
