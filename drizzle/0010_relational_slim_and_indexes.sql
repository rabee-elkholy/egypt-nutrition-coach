CREATE TABLE IF NOT EXISTS coaching_food_days (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  complete INTEGER NOT NULL DEFAULT 0,
  energy REAL NOT NULL DEFAULT 0,
  protein REAL,
  planned_energy REAL,
  adherence INTEGER,
  source TEXT NOT NULL DEFAULT 'entries',
  plan_id TEXT,
  updated_at TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS coaching_flex_events (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS coaching_open_workout_sessions (
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  date TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (user_id, session_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_food_days_user_date ON coaching_food_days(user_id, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_flex_events_user_date ON coaching_flex_events(user_id, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_open_workout_sessions_user_date ON coaching_open_workout_sessions(user_id, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_food_entries_user_date_active ON coaching_food_entries(user_id, date DESC) WHERE deleted = 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_workout_logs_user_date_active ON coaching_workout_logs(user_id, date DESC) WHERE deleted = 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sessions_user_date_desc ON coaching_sessions(user_id, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_activity_logs_user_date_desc ON coaching_activity_logs(user_id, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_cardio_logs_user_date_desc ON coaching_cardio_logs(user_id, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_cases_user_date_desc ON coaching_cases(user_id, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_feedback_user_date_desc ON coaching_feedback(user_id, date DESC);
