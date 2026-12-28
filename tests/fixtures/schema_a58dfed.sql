-- Schema as the API startup left it before the database-first refactor (commit a58dfed):
-- every statement its `ensure_schema` calls run on an empty database, in order.
-- Frozen on purpose: tests/test_migration.py upgrades from here.

CREATE TABLE IF NOT EXISTS food_entry (
  id           BIGSERIAL PRIMARY KEY,
  user_id      TEXT NOT NULL,
  date         TEXT NOT NULL,
  logged_at    TEXT NOT NULL,
  source       TEXT NOT NULL,
  description  TEXT,
  kcal         DOUBLE PRECISION,
  carb_g       DOUBLE PRECISION,
  protein_g    DOUBLE PRECISION,
  fat_g        DOUBLE PRECISION,
  confidence   TEXT,
  corrected    BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_food_entry_user_date ON food_entry(user_id, date);
ALTER TABLE food_entry ADD COLUMN IF NOT EXISTS thumbnail BYTEA;
ALTER TABLE food_entry ADD COLUMN IF NOT EXISTS portion DOUBLE PRECISION NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS food_confirmation (
 user_id TEXT NOT NULL,request_id UUID NOT NULL,entry_id BIGINT NOT NULL,
 payload_hash TEXT NOT NULL,PRIMARY KEY(user_id,request_id)
);

CREATE TABLE IF NOT EXISTS user_plan (
  user_id      TEXT PRIMARY KEY,
  yaml_text    TEXT NOT NULL,
  sessions     JSONB NOT NULL,
  filename     TEXT,
  imported_at  TEXT NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The race the plan is written for: {race_date, distance_km, name, target_time_seconds}.
-- Nullable, and added separately from the table above so an existing row keeps working
-- -- a plan without a goal is the normal case, not a broken one.
ALTER TABLE user_plan ADD COLUMN IF NOT EXISTS goal JSONB;

-- Multi-plan support: allows multiple named plans (e.g. Running, Strength, Triathlon),
-- each with its own sports list, status, skeleton and goal.
CREATE TABLE IF NOT EXISTS user_training_plan (
  user_id      TEXT NOT NULL,
  id           TEXT NOT NULL DEFAULT 'default',
  name         TEXT NOT NULL DEFAULT 'Piano Principale',
  sports       JSONB NOT NULL DEFAULT '["running"]'::jsonb,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  goal         JSONB,
  skeleton     JSONB,
  yaml_text    TEXT NOT NULL DEFAULT '',
  filename     TEXT,
  imported_at  TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_user_training_plan_active ON user_training_plan(user_id, is_active);

-- The race named without a plan behind it yet: `user_plan.goal` needs a plan row to hang
-- off, and a live Garmin-calendar-only account has none. Same shape as that column,
-- its own table so a goal can exist before -- or after -- a plan does. `save_plan`
-- carries a row from here into the new plan and clears it (see routes_plan.py); nothing
-- else reads this table once a plan exists.
-- The generated plan's skeleton, `{inputs, weeks}` (see `plan_skeleton.py`): stored so the
-- progression builds from one generation to the next instead of re-basing each time.
ALTER TABLE user_plan ADD COLUMN IF NOT EXISTS skeleton JSONB;

CREATE TABLE IF NOT EXISTS user_goal (
  user_id      TEXT PRIMARY KEY,
  goal         JSONB NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS narrative_cache (
  namespace    TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  cache_key    TEXT NOT NULL,
  narrative    JSONB NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (namespace, user_id, cache_key)
);
CREATE INDEX IF NOT EXISTS idx_narrative_cache_lookup ON narrative_cache(namespace, user_id, cache_key);

INSERT INTO user_training_plan (user_id, id, name, sports, is_active, goal, skeleton, yaml_text, filename, imported_at)
               SELECT user_id, 'default', 'Piano Principale', '["running"]'::jsonb, TRUE, goal, skeleton, yaml_text, filename, imported_at
               FROM user_plan
               ON CONFLICT (user_id, id) DO NOTHING;

CREATE TABLE IF NOT EXISTS garmin_credentials (
  user_id    TEXT PRIMARY KEY,
  blob       BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS strava_credentials (
  user_id    TEXT PRIMARY KEY,
  blob       BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wellness_day (
    user_id           TEXT NOT NULL,
    day               DATE NOT NULL,
    readiness_score   SMALLINT,
    readiness_level   TEXT,
    sleep_total_min   SMALLINT,
    sleep_deep_min    SMALLINT,
    sleep_light_min   SMALLINT,
    sleep_rem_min     SMALLINT,
    sleep_awake_min   SMALLINT,
    sleep_score       SMALLINT,
    hrv_ms            SMALLINT,
    resting_hr        SMALLINT,
    stress_avg        SMALLINT,
    body_battery      SMALLINT,
    steps             INTEGER,
    weight_kg         REAL,
    vo2max            REAL,
    acute_load        REAL,
    acwr              REAL,
    fetched_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS activity (
    user_id         TEXT NOT NULL,
    source          TEXT NOT NULL,
    activity_id     BIGINT NOT NULL,
    day             DATE NOT NULL,
    sport           TEXT,
    title           TEXT,
    distance_km     REAL,
    duration_min    REAL,
    avg_hr          SMALLINT,
    max_hr          SMALLINT,
    avg_cadence     REAL,
    avg_power       REAL,
    elevation_gain  REAL,
    summary         JSONB,
    start_time      TIMESTAMPTZ,
    external_id     TEXT,
    -- The Garmin activity this row records a second time; NULL means canonical.
    duplicate_of    BIGINT,
    fetched_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, source, activity_id)
);

CREATE INDEX IF NOT EXISTS activity_day_idx ON activity (user_id, day);

CREATE TABLE IF NOT EXISTS activity_stream (
    user_id      TEXT NOT NULL,
    source       TEXT NOT NULL,
    activity_id  BIGINT NOT NULL,
    samples      INTEGER NOT NULL,
    header       JSONB NOT NULL,
    blob         BYTEA NOT NULL,
    raw_bytes    INTEGER NOT NULL,
    packed_bytes INTEGER NOT NULL,
    fetched_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, source, activity_id)
);

-- Per-user state derived from the history: the highest level reached (never lowered,
-- see levels.py) and the plan-adaptation preference (NULL: the level's default).
CREATE TABLE IF NOT EXISTS athlete_profile (
    user_id          TEXT PRIMARY KEY,
    reached_level    SMALLINT NOT NULL DEFAULT 1,
    reached_at       TIMESTAMPTZ,
    adaptation_mode  TEXT,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS backfill_progress (
    user_id     TEXT NOT NULL,
    task        TEXT NOT NULL,
    cursor      TEXT,
    done        BOOLEAN NOT NULL DEFAULT FALSE,
    note        TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, task)
);

ALTER TABLE activity ADD COLUMN IF NOT EXISTS start_time TIMESTAMPTZ;
ALTER TABLE activity ADD COLUMN IF NOT EXISTS external_id TEXT;
ALTER TABLE activity ADD COLUMN IF NOT EXISTS duplicate_of BIGINT;
-- The calories the source reported, and which source: `garmin` (the watch's figure) or
-- `strava` (a ride's kilojoules standing in for kilocalories). NULL is estimated when read.
ALTER TABLE activity ADD COLUMN IF NOT EXISTS calories REAL;
ALTER TABLE activity ADD COLUMN IF NOT EXISTS calories_source TEXT;
-- Where a Garmin activity's heart rate came from: `chest_strap`, `wrist`, or `unknown`
-- when the summary did not say. NULL is not looked up yet.
ALTER TABLE activity ADD COLUMN IF NOT EXISTS hr_source TEXT;
ALTER TABLE activity_stream ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'strava';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
        WHERE i.indrelid = 'activity_stream'::regclass AND i.indisprimary AND a.attname = 'source'
    ) THEN
        ALTER TABLE activity_stream DROP CONSTRAINT IF EXISTS activity_stream_pkey;
        ALTER TABLE activity_stream ADD PRIMARY KEY (user_id, source, activity_id);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS plan_session (
    user_id      TEXT NOT NULL,
    id           UUID NOT NULL DEFAULT gen_random_uuid(),
    date         DATE NOT NULL,
    position     INTEGER NOT NULL DEFAULT 0,
    sport        TEXT NOT NULL,
    title        TEXT NOT NULL,
    description  TEXT,
    steps        JSONB NOT NULL,
    origin       TEXT NOT NULL,
    locked       BOOLEAN NOT NULL DEFAULT FALSE,
    plan_id      TEXT NOT NULL DEFAULT 'default',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS plan_session_day_idx ON plan_session (user_id, date, position);
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS plan_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'flexible';
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS min_duration_minutes REAL DEFAULT NULL;
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS short_variant JSONB DEFAULT NULL;
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS is_short_active BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS pool_length_m REAL DEFAULT NULL;
CREATE INDEX IF NOT EXISTS plan_session_plan_idx ON plan_session (user_id, plan_id);

ALTER TABLE user_plan ADD COLUMN IF NOT EXISTS sessions_migrated BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS planning_context_revision (
 user_id TEXT PRIMARY KEY, revision BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS program_draft (
 user_id TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
 status TEXT NOT NULL DEFAULT 'draft', data JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,id)
);
CREATE TABLE IF NOT EXISTS training_goal (
 user_id TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
 data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(user_id,id)
);
CREATE TABLE IF NOT EXISTS training_goal_version (
 user_id TEXT NOT NULL, goal_id TEXT NOT NULL, revision INTEGER NOT NULL,
 data JSONB NOT NULL, recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,goal_id,revision)
);
CREATE TABLE IF NOT EXISTS training_goal_evaluation (
 user_id TEXT NOT NULL, id TEXT NOT NULL, goal_id TEXT NOT NULL,
 goal_revision INTEGER NOT NULL, data JSONB NOT NULL, evaluated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,id)
);
CREATE TABLE IF NOT EXISTS program_goal_migration (
 user_id TEXT NOT NULL,plan_id TEXT NOT NULL,PRIMARY KEY(user_id,plan_id)
);
CREATE TABLE IF NOT EXISTS program_goal (
 user_id TEXT NOT NULL, plan_id TEXT NOT NULL, goal_id TEXT NOT NULL,
 is_primary BOOLEAN NOT NULL DEFAULT TRUE, PRIMARY KEY(user_id,plan_id,goal_id)
);
CREATE TABLE IF NOT EXISTS planning_constraints (
 user_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 1,
 data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION passo_planning_write_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(730297432560);
 RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION passo_planning_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE uid TEXT;
BEGIN
 IF TG_OP = 'DELETE' THEN uid := OLD.user_id; ELSE uid := NEW.user_id; END IF;
 INSERT INTO planning_context_revision(user_id,revision) VALUES(uid,1)
 ON CONFLICT(user_id) DO UPDATE SET revision = planning_context_revision.revision + 1;
 RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS passo_write_lock ON user_training_plan;

CREATE TRIGGER passo_write_lock BEFORE INSERT OR UPDATE OR DELETE ON user_training_plan FOR EACH STATEMENT EXECUTE FUNCTION passo_planning_write_lock();

DROP TRIGGER IF EXISTS passo_changed ON user_training_plan;

CREATE TRIGGER passo_changed AFTER INSERT OR UPDATE OR DELETE ON user_training_plan FOR EACH ROW EXECUTE FUNCTION passo_planning_changed();

DROP TRIGGER IF EXISTS passo_write_lock ON plan_session;

CREATE TRIGGER passo_write_lock BEFORE INSERT OR UPDATE OR DELETE ON plan_session FOR EACH STATEMENT EXECUTE FUNCTION passo_planning_write_lock();

DROP TRIGGER IF EXISTS passo_changed ON plan_session;

CREATE TRIGGER passo_changed AFTER INSERT OR UPDATE OR DELETE ON plan_session FOR EACH ROW EXECUTE FUNCTION passo_planning_changed();

DROP TRIGGER IF EXISTS passo_write_lock ON user_plan;

CREATE TRIGGER passo_write_lock BEFORE INSERT OR UPDATE OR DELETE ON user_plan FOR EACH STATEMENT EXECUTE FUNCTION passo_planning_write_lock();

DROP TRIGGER IF EXISTS passo_changed ON user_plan;

CREATE TRIGGER passo_changed AFTER INSERT OR UPDATE OR DELETE ON user_plan FOR EACH ROW EXECUTE FUNCTION passo_planning_changed();

DROP TRIGGER IF EXISTS passo_write_lock ON user_goal;

CREATE TRIGGER passo_write_lock BEFORE INSERT OR UPDATE OR DELETE ON user_goal FOR EACH STATEMENT EXECUTE FUNCTION passo_planning_write_lock();

DROP TRIGGER IF EXISTS passo_changed ON user_goal;

CREATE TRIGGER passo_changed AFTER INSERT OR UPDATE OR DELETE ON user_goal FOR EACH ROW EXECUTE FUNCTION passo_planning_changed();

DROP TRIGGER IF EXISTS passo_write_lock ON training_goal;

CREATE TRIGGER passo_write_lock BEFORE INSERT OR UPDATE OR DELETE ON training_goal FOR EACH STATEMENT EXECUTE FUNCTION passo_planning_write_lock();

DROP TRIGGER IF EXISTS passo_changed ON training_goal;

CREATE TRIGGER passo_changed AFTER INSERT OR UPDATE OR DELETE ON training_goal FOR EACH ROW EXECUTE FUNCTION passo_planning_changed();

DROP TRIGGER IF EXISTS passo_write_lock ON program_goal;

CREATE TRIGGER passo_write_lock BEFORE INSERT OR UPDATE OR DELETE ON program_goal FOR EACH STATEMENT EXECUTE FUNCTION passo_planning_write_lock();

DROP TRIGGER IF EXISTS passo_changed ON program_goal;

CREATE TRIGGER passo_changed AFTER INSERT OR UPDATE OR DELETE ON program_goal FOR EACH ROW EXECUTE FUNCTION passo_planning_changed();

DROP TRIGGER IF EXISTS passo_write_lock ON planning_constraints;

CREATE TRIGGER passo_write_lock BEFORE INSERT OR UPDATE OR DELETE ON planning_constraints FOR EACH STATEMENT EXECUTE FUNCTION passo_planning_write_lock();

DROP TRIGGER IF EXISTS passo_changed ON planning_constraints;

CREATE TRIGGER passo_changed AFTER INSERT OR UPDATE OR DELETE ON planning_constraints FOR EACH ROW EXECUTE FUNCTION passo_planning_changed();

DROP TRIGGER IF EXISTS passo_write_lock ON activity;

CREATE TRIGGER passo_write_lock BEFORE INSERT OR UPDATE OR DELETE ON activity FOR EACH STATEMENT EXECUTE FUNCTION passo_planning_write_lock();

DROP TRIGGER IF EXISTS passo_changed ON activity;

CREATE TRIGGER passo_changed AFTER INSERT OR UPDATE OR DELETE ON activity FOR EACH ROW EXECUTE FUNCTION passo_planning_changed();

UPDATE program_draft SET status='failed', revision=revision+1,
          data=data || '{"error":"Elaborazione interrotta dal riavvio. Puoi riprovare.","job_token":null}'::jsonb,
          updated_at=now() WHERE status='generating' AND updated_at < now() - interval '15 minutes';

INSERT INTO training_goal(user_id,id,data)
          SELECT user_id,'legacy-' || md5(id), goal || jsonb_build_object(
            'type','race','name',coalesce(goal->>'name','Obiettivo gara'),
            'sports','["running"]'::jsonb,'priority','primary','status','active',
            'review_interval_days',28)
          FROM user_training_plan p WHERE goal IS NOT NULL
          AND NOT EXISTS(SELECT 1 FROM program_goal_migration m WHERE m.user_id=p.user_id AND m.plan_id=p.id)
          AND NOT EXISTS(SELECT 1 FROM program_goal l WHERE l.user_id=p.user_id AND l.plan_id=p.id)
          ON CONFLICT(user_id,id) DO NOTHING;

INSERT INTO program_goal(user_id,plan_id,goal_id)
          SELECT user_id,id,'legacy-' || md5(id) FROM user_training_plan p WHERE goal IS NOT NULL
          AND NOT EXISTS(SELECT 1 FROM program_goal_migration m WHERE m.user_id=p.user_id AND m.plan_id=p.id)
          AND NOT EXISTS(SELECT 1 FROM program_goal l WHERE l.user_id=p.user_id AND l.plan_id=p.id)
          ON CONFLICT DO NOTHING;

INSERT INTO program_goal_migration(user_id,plan_id)
          SELECT user_id,id FROM user_training_plan ON CONFLICT DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS program_goal_one_primary ON program_goal(user_id,plan_id) WHERE is_primary;

INSERT INTO training_goal(user_id,id,data)
          SELECT user_id,'legacy-standalone',goal || jsonb_build_object(
            'type','race','name',coalesce(goal->>'name','Obiettivo gara'),
            'sports','["running"]'::jsonb,'priority','primary','status','active',
            'review_interval_days',28) FROM user_goal ON CONFLICT DO NOTHING;

INSERT INTO training_goal_version(user_id,goal_id,revision,data)
          SELECT user_id,id,revision,data FROM training_goal ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS checkin (
    user_id     TEXT NOT NULL,
    date        DATE NOT NULL,
    effort      TEXT,
    body        TEXT NOT NULL,
    pain_area   TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, date)
);

CREATE TABLE IF NOT EXISTS move_decision (
    user_id      TEXT NOT NULL,
    session_id   TEXT NOT NULL,
    new_date     DATE NOT NULL,
    choice       TEXT NOT NULL,
    warnings     JSONB NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS move_decision_user_idx ON move_decision (user_id, created_at);

CREATE TABLE IF NOT EXISTS plan_adaptation (
    id          UUID PRIMARY KEY,
    user_id     TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    day         DATE NOT NULL,
    status      TEXT NOT NULL,
    events      JSONB NOT NULL,
    changes     JSONB NOT NULL,
    conflicts   JSONB NOT NULL,
    ops         JSONB NOT NULL,
    undo        JSONB NOT NULL,
    source      TEXT
);
CREATE INDEX IF NOT EXISTS plan_adaptation_user_idx ON plan_adaptation (user_id, created_at);

CREATE TABLE IF NOT EXISTS interaction_events (
    id           BIGSERIAL PRIMARY KEY,
    user_id      TEXT NOT NULL,
    session_id   TEXT NOT NULL,
    event_type   TEXT NOT NULL,
    target       TEXT,
    path         TEXT,
    occurred_at  TIMESTAMPTZ NOT NULL,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    metadata     JSONB NOT NULL DEFAULT '{}'::jsonb,
    viewport     TEXT,
    app_version  TEXT
);
CREATE INDEX IF NOT EXISTS interaction_events_user_time ON interaction_events (user_id, occurred_at);
CREATE INDEX IF NOT EXISTS interaction_events_type_time ON interaction_events (event_type, occurred_at);
CREATE INDEX IF NOT EXISTS interaction_events_target ON interaction_events (target);

CREATE TABLE IF NOT EXISTS interaction_sessions (
    session_id   TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL,
    started_at   TIMESTAMPTZ NOT NULL,
    ended_at     TIMESTAMPTZ NOT NULL,
    standalone   BOOLEAN,
    user_agent   TEXT,
    event_count  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS interaction_sessions_user ON interaction_sessions (user_id, started_at);

CREATE OR REPLACE VIEW ux_weekly_frustration AS
SELECT
    date_trunc('week', occurred_at)::date AS week,
    event_type,
    target,
    path,
    count(*) AS events,
    count(DISTINCT session_id) AS sessions,
    count(DISTINCT user_id) AS users,
    mode() WITHIN GROUP (ORDER BY metadata->>'reason') AS top_reason
FROM interaction_events
WHERE event_type IN ('tap_disabled', 'rage_tap', 'dead_tap')
GROUP BY 1, 2, 3, 4;

CREATE OR REPLACE VIEW ux_flow_funnel AS
SELECT
    date_trunc('week', occurred_at)::date AS week,
    target AS flow,
    count(*) FILTER (WHERE event_type = 'flow_start') AS starts,
    count(*) FILTER (WHERE event_type = 'flow_complete') AS completes,
    count(*) FILTER (WHERE event_type = 'flow_abandon') AS abandons,
    round(
        count(*) FILTER (WHERE event_type = 'flow_abandon')::numeric
        / NULLIF(count(*) FILTER (WHERE event_type IN ('flow_complete', 'flow_abandon')), 0),
        2
    ) AS abandon_rate,
    mode() WITHIN GROUP (ORDER BY metadata->>'step') FILTER (WHERE event_type = 'flow_abandon') AS top_abandon_step
FROM interaction_events
WHERE event_type IN ('flow_start', 'flow_complete', 'flow_abandon')
GROUP BY 1, 2;

-- Hesitation: for every screen_view, the time until the first tap (of any kind) on that
-- screen, i.e. before the session's next screen_view. NULL = left without tapping.
CREATE OR REPLACE VIEW ux_screen_hesitation AS
WITH numbered AS (
    SELECT
        session_id, event_type, target, occurred_at,
        sum(CASE WHEN event_type = 'screen_view' THEN 1 ELSE 0 END)
            OVER (PARTITION BY session_id ORDER BY occurred_at, id) AS view_no
    FROM interaction_events
),
per_view AS (
    SELECT
        session_id, view_no,
        min(occurred_at) FILTER (WHERE event_type = 'screen_view') AS viewed_at,
        max(target) FILTER (WHERE event_type = 'screen_view') AS screen,
        min(occurred_at) FILTER (WHERE event_type IN ('tap', 'tap_disabled', 'dead_tap')) AS first_tap_at
    FROM numbered
    WHERE view_no > 0
    GROUP BY session_id, view_no
)
SELECT
    date_trunc('week', viewed_at)::date AS week,
    screen,
    count(*) AS views,
    count(*) FILTER (WHERE first_tap_at IS NULL) AS views_without_tap,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_tap_at - viewed_at) * 1000)
        AS median_ms_to_first_tap,
    percentile_cont(0.9) WITHIN GROUP (ORDER BY extract(epoch FROM first_tap_at - viewed_at) * 1000)
        AS p90_ms_to_first_tap
FROM per_view
WHERE viewed_at IS NOT NULL
GROUP BY 1, 2;

CREATE OR REPLACE VIEW ux_screen_usage AS
SELECT
    date_trunc('week', occurred_at)::date AS week,
    target AS screen,
    count(*) FILTER (WHERE event_type = 'screen_view') AS views,
    count(*) FILTER (WHERE event_type = 'tab_change' AND metadata->>'method' = 'tap') AS tab_changes_tap,
    count(*) FILTER (WHERE event_type = 'tab_change' AND metadata->>'method' = 'swipe') AS tab_changes_swipe,
    count(DISTINCT session_id) AS sessions
FROM interaction_events
WHERE event_type IN ('screen_view', 'tab_change')
GROUP BY 1, 2;

CREATE OR REPLACE VIEW ux_api_health AS
SELECT
    date_trunc('week', occurred_at)::date AS week,
    target AS endpoint,
    count(*) FILTER (WHERE event_type = 'api_error') AS errors,
    count(*) FILTER (WHERE event_type = 'api_error' AND metadata->>'status' = '0') AS network_failures,
    count(*) FILTER (WHERE event_type = 'slow_response') AS slow,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY (metadata->>'ms')::numeric) AS median_ms,
    mode() WITHIN GROUP (ORDER BY metadata->>'status') AS top_status
FROM interaction_events
WHERE event_type IN ('api_error', 'slow_response')
GROUP BY 1, 2;

-- How long each screen takes to show its content, and how often the user gives up
-- first. `screen_ready` with `skeleton = false` painted from cache; a `load_abandon` is
-- a screen left (or the app backgrounded) while its skeleton was still up.
CREATE OR REPLACE VIEW ux_screen_load AS
SELECT
    date_trunc('week', occurred_at)::date AS week,
    target AS screen,
    count(*) FILTER (WHERE event_type = 'screen_ready') AS loads,
    count(*) FILTER (WHERE event_type = 'load_abandon') AS abandoned,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY (metadata->>'ms')::numeric)
        FILTER (WHERE event_type = 'screen_ready' AND metadata->>'skeleton' = 'true') AS median_ms,
    percentile_cont(0.95) WITHIN GROUP (ORDER BY (metadata->>'ms')::numeric)
        FILTER (WHERE event_type = 'screen_ready' AND metadata->>'skeleton' = 'true') AS p95_ms,
    count(*) FILTER (WHERE event_type = 'screen_ready' AND metadata->>'skeleton' = 'false') AS from_cache
FROM interaction_events
WHERE event_type IN ('screen_ready', 'load_abandon')
GROUP BY 1, 2;

-- Share of taps whose target is a fallback (`tag` or `tag:text`) rather than a
-- `data-track` name (`screen.element`): the annotation gap still to close. Goal < 10%.
CREATE OR REPLACE VIEW ux_tracking_coverage AS
SELECT
    date_trunc('week', occurred_at)::date AS week,
    count(*) AS taps,
    count(*) FILTER (WHERE target IS NULL OR target LIKE '%:%' OR target NOT LIKE '%.%') AS fallback_taps,
    round(
        count(*) FILTER (WHERE target IS NULL OR target LIKE '%:%' OR target NOT LIKE '%.%')::numeric
        / NULLIF(count(*), 0),
        3
    ) AS fallback_share
FROM interaction_events
WHERE event_type IN ('tap', 'tap_disabled', 'dead_tap')
GROUP BY 1;

CREATE TABLE IF NOT EXISTS agent_runs (
    id           BIGSERIAL PRIMARY KEY,
    agent        TEXT NOT NULL,
    trigger      TEXT NOT NULL,
    status       TEXT NOT NULL,
    started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at  TIMESTAMPTZ,
    steps        INTEGER NOT NULL DEFAULT 0,
    llm_calls    INTEGER NOT NULL DEFAULT 0,
    cost_usd     NUMERIC(10, 4) NOT NULL DEFAULT 0,
    output       JSONB NOT NULL DEFAULT '{}'::jsonb,
    error        TEXT
);
CREATE INDEX IF NOT EXISTS agent_runs_agent_time ON agent_runs (agent, started_at DESC);

CREATE TABLE IF NOT EXISTS agent_proposals (
    id             BIGSERIAL PRIMARY KEY,
    agent          TEXT NOT NULL,
    run_id         BIGINT REFERENCES agent_runs(id) ON DELETE SET NULL,
    fingerprint    TEXT NOT NULL,
    category       TEXT NOT NULL,
    title          TEXT NOT NULL,
    problem        TEXT NOT NULL,
    evidence       JSONB NOT NULL,
    severity       TEXT NOT NULL,
    confidence     NUMERIC(3, 2) NOT NULL,
    proposal       TEXT NOT NULL,
    impact         TEXT,
    effort         TEXT,
    status         TEXT NOT NULL DEFAULT 'nuova',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at     TIMESTAMPTZ,
    decision_note  TEXT
);
CREATE INDEX IF NOT EXISTS agent_proposals_status ON agent_proposals (status, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_memory (
    agent        TEXT NOT NULL,
    fingerprint  TEXT NOT NULL,
    kind         TEXT NOT NULL,
    note         TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (agent, fingerprint)
);

CREATE TABLE IF NOT EXISTS agent_settings (
    id                  BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    enabled             BOOLEAN NOT NULL DEFAULT FALSE,
    daily_budget_usd    NUMERIC(10, 2) NOT NULL DEFAULT 0.50,
    monthly_budget_usd  NUMERIC(10, 2) NOT NULL DEFAULT 5.00,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO agent_settings (id) VALUES (TRUE) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS app_admins (
    email     TEXT PRIMARY KEY,
    added_by  TEXT,
    added_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS garmin_link (
    user_id       TEXT NOT NULL,
    session_id    UUID NOT NULL,
    workout_id    BIGINT,
    scheduled_id  BIGINT,
    garmin_date   DATE,
    pushed_hash   TEXT,
    status        TEXT NOT NULL DEFAULT 'pending',
    error         TEXT,
    attempts      INTEGER NOT NULL DEFAULT 0,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, session_id)
);

CREATE TABLE IF NOT EXISTS api_cache_snapshot (
    namespace  TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    cache_key  TEXT NOT NULL,
    value      BYTEA NOT NULL,
    stored_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (namespace, user_id, cache_key)
);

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

CREATE TABLE IF NOT EXISTS ai_credit_use (
    id          BIGSERIAL PRIMARY KEY,
    user_id     TEXT NOT NULL,
    kind        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'reserved',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    charged_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ai_credit_use_user_kind ON ai_credit_use(user_id, kind, created_at);

CREATE TABLE IF NOT EXISTS account_deletion_audit (
    id               BIGSERIAL PRIMARY KEY,
    deleted_user_id  TEXT NOT NULL,
    was_admin        BOOLEAN NOT NULL DEFAULT FALSE,
    rows_deleted     JSONB NOT NULL DEFAULT '{}'::jsonb,
    deleted_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
