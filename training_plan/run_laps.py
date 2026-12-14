"""Laps, repeats and real time-in-HR-zones for one run, from Garmin.

Pure parsers over the Garmin payloads (`get_activity_splits` -> `lapDTOs`,
`get_activity_hr_in_timezones` -> list of zones) plus one fetcher that never raises:
a missing payload is `None`, so the screen falls back to km splits / client bands.
"""

from __future__ import annotations

import logging
from typing import Any

logger = logging.getLogger(__name__)

_INTENSITY = {
    "ACTIVE": "active",
    "INTERVAL": "active",
    "REST": "rest",
    "RECOVERY": "rest",
    "WARMUP": "warmup",
    "COOLDOWN": "cooldown",
}
_REPEAT_WORDS = ("ripetut", "interval", "fartlek", "repeat")


def _num(v: Any) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f == f and f not in (float("inf"), float("-inf")) else None


def _fmt_pace(sec: int | None) -> str | None:
    return None if not sec else f"{sec // 60}:{sec % 60:02d}/km"


def parse_laps(splits: Any) -> list[dict[str, Any]] | None:
    """Garmin `lapDTOs` -> flat lap dicts; None when there are no usable laps."""
    raw = splits.get("lapDTOs") if isinstance(splits, dict) else None
    if not isinstance(raw, list):
        return None
    laps: list[dict[str, Any]] = []
    for i, lap in enumerate(x for x in raw if isinstance(x, dict)):
        dist, dur = _num(lap.get("distance")), _num(lap.get("duration"))
        if not dur or dur <= 0:
            continue
        speed = _num(lap.get("averageSpeed"))
        if speed is None and dist:
            speed = dist / dur
        pace = int(round(1000 / speed)) if speed and speed > 0 else None
        hr = _num(lap.get("averageHR"))
        mhr = _num(lap.get("maxHR"))
        key = str(lap.get("intensityType") or "").upper()
        laps.append({
            "index": int(_num(lap.get("lapIndex")) or i + 1),
            "intensity": _INTENSITY.get(key),
            "distance_m": round(dist, 1) if dist is not None else None,
            "duration_s": round(dur, 1),
            "avg_pace_sec": pace,
            "avg_pace_formatted": _fmt_pace(pace),
            "avg_hr": int(round(hr)) if hr else None,
            "max_hr": int(round(mhr)) if mhr else None,
            "structured": lap.get("wktStepIndex") is not None,
        })
    return laps or None


def parse_hr_zones(payload: Any) -> list[dict[str, Any]] | None:
    """Garmin hr-in-timezones -> 5 zones with seconds and bounds; None if absent/empty."""
    if not isinstance(payload, list):
        return None
    by_zone: dict[int, dict[str, Any]] = {}
    for z in payload:
        if not isinstance(z, dict):
            continue
        n = _num(z.get("zoneNumber"))
        if n is None or not 1 <= int(n) <= 5:
            continue
        by_zone[int(n)] = {
            "zone": int(n),
            "seconds": max(0.0, _num(z.get("secsInZone")) or 0.0),
            "low_bpm": int(_num(z.get("zoneLowBoundary")) or 0) or None,
            "high_bpm": None,
        }
    if not by_zone or sum(z["seconds"] for z in by_zone.values()) <= 0:
        return None
    zones = [by_zone.get(n, {"zone": n, "seconds": 0.0, "low_bpm": None, "high_bpm": None}) for n in range(1, 6)]
    for a, b in zip(zones, zones[1:]):  # upper bound of a zone = lower bound of the next, minus 1
        if b["low_bpm"]:
            a["high_bpm"] = b["low_bpm"] - 1
    return zones


def detect_repeats(laps: list[dict[str, Any]] | None, title: str = "") -> list[dict[str, Any]] | None:
    """Active intervals (with the recovery that follows) for a structured / ripetute run.

    Needs at least two active laps. Other runs return None: their laps stay plain laps.
    """
    if not laps:
        return None
    active = [l for l in laps if l["intensity"] == "active"]
    structured = any(l.get("structured") for l in laps) or any(
        l["intensity"] in ("rest", "warmup", "cooldown") for l in laps
    )
    named = any(w in (title or "").lower() for w in _REPEAT_WORDS)
    if len(active) < 2 or not (structured or named):
        return None
    out = []
    for n, lap in enumerate(active, 1):
        nxt = next((l for l in laps if l["index"] == lap["index"] + 1), None)
        rest = nxt if nxt and nxt["intensity"] == "rest" else None
        out.append({
            "n": n,
            "distance_m": lap["distance_m"],
            "duration_s": lap["duration_s"],
            "avg_pace_sec": lap["avg_pace_sec"],
            "avg_pace_formatted": lap["avg_pace_formatted"],
            "avg_hr": lap["avg_hr"],
            "recovery_s": rest["duration_s"] if rest else None,
            "recovery_distance_m": rest["distance_m"] if rest else None,
        })
    return out


def fetch(sync: Any, activity_id: int, title: str = "") -> dict[str, Any]:
    """{laps, repeats, hr_time_in_zones}; each None when Garmin has nothing. Never raises."""
    client = sync.client
    laps = zones = None
    try:
        laps = parse_laps(client.get_activity_splits(activity_id))
    except Exception:  # noqa: BLE001 - laps are an enrichment, the analysis stands without
        logger.warning("laps unavailable for %s", activity_id, exc_info=True)
    try:
        zones = parse_hr_zones(client.get_activity_hr_in_timezones(activity_id))
    except Exception:  # noqa: BLE001
        logger.warning("hr zones unavailable for %s", activity_id, exc_info=True)
    return {"laps": laps, "repeats": detect_repeats(laps, title), "hr_time_in_zones": zones}
