-- Optional, separate from the normal deployment. One run, at most eight counters.
CREATE TABLE IF NOT EXISTS headline_study (
  headline TEXT NOT NULL CHECK(headline IN ('A', 'B')),
  goal TEXT NOT NULL CHECK(goal IN ('visit', 'demo_open', 'waitlist_open', 'signup')),
  n INTEGER NOT NULL CHECK(n >= 0),
  PRIMARY KEY (headline, goal)
) WITHOUT ROWID;
