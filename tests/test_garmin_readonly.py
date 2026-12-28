from unittest.mock import MagicMock

from training_plan.garmin_sync import GarminSync, _ReadOnlyGarmin


def _sync_with(inner):
    sync = GarminSync.__new__(GarminSync)
    sync._client = inner
    return sync


def test_readonly_off_returns_real_client(monkeypatch):
    monkeypatch.delenv("PASSO_GARMIN_READONLY", raising=False)
    inner = MagicMock()
    assert _sync_with(inner).client is inner


def test_readonly_simulates_writes_and_passes_reads(monkeypatch):
    monkeypatch.setenv("PASSO_GARMIN_READONLY", "1")
    inner = MagicMock()
    inner.get_activities.return_value = [{"activityId": 1}]
    client = _sync_with(inner).client
    assert isinstance(client, _ReadOnlyGarmin)
    assert client.get_activities(0, 1) == [{"activityId": 1}]
    created = client.upload_workout({"x": 1})
    assert isinstance(created["workoutId"], int)
    assert "workoutScheduleId" in client.schedule_workout(created["workoutId"], "2026-12-12")
    client.unschedule_workout(1)
    client.delete_workout(1)
    client.connectapi("/workout-service/workout", method="POST")
    inner.upload_workout.assert_not_called()
    inner.schedule_workout.assert_not_called()
    inner.unschedule_workout.assert_not_called()
    inner.delete_workout.assert_not_called()
    inner.connectapi.assert_not_called()
    client.connectapi("/workout-service/workout/types")
    # No `method`: the real `Garmin.connectapi(path, **kwargs)` is always a GET and
    # raises TypeError when handed one.
    inner.connectapi.assert_called_once_with("/workout-service/workout/types")
