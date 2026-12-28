from datetime import date

import pytest

from training_plan import plan_generator, plan_rules, planning_basis, programs


@pytest.mark.parametrize(
    ("general", "expected_weekday", "expected_weekend"),
    [(30, 30, 30), (100, 45, 80)],
    ids=["general-cap-is-lower", "day-cap-is-lower"],
)
def test_daily_limit_uses_the_smaller_cap(general, expected_weekday, expected_weekend):
    monday = date(2026, 12, 21)
    sunday = date(2026, 12, 27)
    stored = {"max_daily_minutes": general, "weekday_minutes": 45, "weekend_minutes": 80}
    constraints = {
        "max_daily_minutes": general,
        "available_days": [0, 6],
        "day_minutes": {0: stored["weekday_minutes"], 6: stored["weekend_minutes"]},
    }
    window = plan_generator.Window(
        today=monday, start=monday, end=sunday,
        context=plan_rules.RuleContext(1, 150, 120, monday),
        weeks=[], bands=None, constraints=constraints,
    )

    assert programs._day_cap(stored, monday.weekday()) == expected_weekday
    assert programs._day_cap(stored, sunday.weekday()) == expected_weekend
    assert planning_basis.day_caps(constraints) == {0: expected_weekday, 6: expected_weekend}
    assert window.daily_limit(monday) == expected_weekday
    assert window.daily_limit(sunday) == expected_weekend
