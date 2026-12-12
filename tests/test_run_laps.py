from datetime import date

from training_plan import run_laps, workout_analysis
from training_plan.api import schemas


def _lap(i, dist, dur, hr, kind=None, wkt=None):
    d = {"lapIndex": i, "distance": dist, "duration": dur, "averageHR": hr, "maxHR": hr + 8,
         "averageSpeed": dist / dur}
    if kind:
        d["intensityType"] = kind
    if wkt is not None:
        d["wktStepIndex"] = wkt
    return d


STRUCTURED = {"lapDTOs": [
    _lap(1, 2000, 720, 130, "WARMUP", 0),
    _lap(2, 1000, 240, 168, "INTERVAL", 1),
    _lap(3, 200, 90, 150, "RECOVERY", 2),
    _lap(4, 1000, 236, 172, "INTERVAL", 1),
    _lap(5, 200, 90, 155, "RECOVERY", 2),
    _lap(6, 1500, 540, 135, "COOLDOWN", 3),
]}
ZONES = [
    {"zoneNumber": 1, "secsInZone": 600, "zoneLowBoundary": 100},
    {"zoneNumber": 2, "secsInZone": 900, "zoneLowBoundary": 120},
    {"zoneNumber": 3, "secsInZone": 300, "zoneLowBoundary": 140},
    {"zoneNumber": 4, "secsInZone": 400.5, "zoneLowBoundary": 160},
    {"zoneNumber": 5, "secsInZone": 0, "zoneLowBoundary": 175},
]


class _Client:
    def __init__(self, splits=None, zones=None, boom=False):
        self.splits, self.zones, self.boom = splits, zones, boom

    def get_activity_splits(self, _id):
        if self.boom:
            raise RuntimeError("down")
        return self.splits

    def get_activity_hr_in_timezones(self, _id):
        if self.boom:
            raise RuntimeError("down")
        return self.zones


class _Sync:
    def __init__(self, client):
        self.client = client


def test_parse_laps_intensity_and_pace():
    laps = run_laps.parse_laps(STRUCTURED)
    assert [l["intensity"] for l in laps] == ["warmup", "active", "rest", "active", "rest", "cooldown"]
    assert laps[1]["avg_pace_sec"] == 240 and laps[1]["avg_pace_formatted"] == "4:00/km"
    assert laps[1]["avg_hr"] == 168


def test_parse_laps_missing_or_garbage_is_none():
    assert run_laps.parse_laps(None) is None
    assert run_laps.parse_laps({}) is None
    assert run_laps.parse_laps({"lapDTOs": [{"duration": 0}, "x"]}) is None


def test_zone_mapping_and_bounds():
    z = run_laps.parse_hr_zones(ZONES)
    assert [x["zone"] for x in z] == [1, 2, 3, 4, 5]
    assert z[3]["seconds"] == 400.5 and z[3]["low_bpm"] == 160 and z[3]["high_bpm"] == 174
    assert z[0]["high_bpm"] == 119 and z[4]["high_bpm"] is None


def test_zones_missing_zone_filled_and_empty_is_none():
    z = run_laps.parse_hr_zones([ZONES[1], ZONES[2]])
    assert len(z) == 5 and z[0]["seconds"] == 0
    assert run_laps.parse_hr_zones(None) is None
    assert run_laps.parse_hr_zones([]) is None
    assert run_laps.parse_hr_zones([{"zoneNumber": 1, "secsInZone": 0}]) is None


def test_repeats_structured_with_recovery():
    laps = run_laps.parse_laps(STRUCTURED)
    reps = run_laps.detect_repeats(laps, "Corsa")
    assert [r["n"] for r in reps] == [1, 2]
    assert reps[0]["recovery_s"] == 90 and reps[1]["avg_hr"] == 172 and reps[1]["avg_pace_sec"] == 236


def test_no_repeats_for_plain_km_laps():
    plain = {"lapDTOs": [_lap(i, 1000, 330, 150) for i in range(1, 6)]}
    laps = run_laps.parse_laps(plain)
    assert len(laps) == 5
    assert run_laps.detect_repeats(laps, "Corsa lenta") is None


def test_repeats_by_title_when_intensity_known_but_unstructured():
    laps = run_laps.parse_laps({"lapDTOs": [_lap(1, 400, 90, 170, "ACTIVE"), _lap(2, 400, 92, 172, "ACTIVE")]})
    assert run_laps.detect_repeats(laps, "Corsa") is None
    assert len(run_laps.detect_repeats(laps, "Ripetute 2x400")) == 2


def test_fetch_ok_missing_and_failing():
    out = run_laps.fetch(_Sync(_Client(STRUCTURED, ZONES)), 1, "x")
    assert len(out["laps"]) == 6 and len(out["repeats"]) == 2 and len(out["hr_time_in_zones"]) == 5
    out = run_laps.fetch(_Sync(_Client(None, None)), 1)
    assert out == {"laps": None, "repeats": None, "hr_time_in_zones": None}
    out = run_laps.fetch(_Sync(_Client(boom=True)), 1)
    assert out == {"laps": None, "repeats": None, "hr_time_in_zones": None}


def _result(**kw):
    return workout_analysis.WorkoutAnalysisResult(
        activity_id=1, date=date(2026, 5, 1), title="T", sport="running", duration_min=40, distance_km=8,
        avg_pace_formatted="5:00/km", avg_hr=150, verdict_status="ottimo", headline="h",
        summary_deterministic="s", **kw)


def test_schema_backwards_compatible_nulls():
    out = schemas.WorkoutAnalysisResponse.from_model(_result())
    d = out.model_dump()
    assert d["laps"] is None and d["repeats"] is None and d["hr_time_in_zones"] is None
    assert d["segments"] == []


def test_schema_with_fields():
    laps = run_laps.parse_laps(STRUCTURED)
    res = _result(laps=laps, repeats=run_laps.detect_repeats(laps), hr_time_in_zones=run_laps.parse_hr_zones(ZONES))
    d = schemas.WorkoutAnalysisResponse.from_model(res).model_dump()
    assert len(d["laps"]) == 6 and d["laps"][0]["intensity"] == "warmup"
    assert d["repeats"][0]["recovery_s"] == 90
    assert d["hr_time_in_zones"][3]["low_bpm"] == 160
