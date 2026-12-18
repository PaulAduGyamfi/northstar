import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { query, render } from "../scripts/dashboard.mjs";

test("the private report counts signups in UTC, fills empty days and never exports addresses", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync("migrations/0001_waitlist.sql", "utf8"));
  const run = (sql) => db.prepare(sql).all();
  assert.match(render(run, new Date("2026-11-08T12:00Z")), /Total signups<\/span><strong>0/);
  db.exec(`INSERT INTO waitlist VALUES ('a@example.com','2026-10-04T22:00:00Z'),
    ('b@example.com','2026-10-31T22:00:00Z'), ('c@example.com','2026-11-02T00:00:00Z'),
    ('d@example.com','2026-11-08T01:00:00Z')`);
  const html = render(run, new Date("2026-11-08T12:00Z"));
  assert.doesNotMatch(query, /email|select\s+\*/i);
  assert.doesNotMatch(html, /@example|<script|NaN|Infinity/);
  assert.match(html, /Total signups<\/span><strong>4/);
  assert.match(html, /Last 7 days<\/span><strong>2/);
  assert.match(html, /Previous 7 days<\/span><strong>1/);
  assert.match(html, /2026-11-07, 0 signups/);
  assert.match(html, /2026-11-08, 1 signup/);
});

test("the optional headline comparison uses new signups and avoids division by zero", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync("migrations/0001_waitlist.sql", "utf8"));
  db.exec(readFileSync("scripts/study.sql", "utf8"));
  const run = (sql) => db.prepare(sql).all();
  db.exec("INSERT INTO headline_study VALUES ('B','visit',20), ('B','signup',3)");
  assert.doesNotMatch(render(run), /Headline study/);
  const report = render(run, new Date(), true);
  assert.match(report, /15.0%/);
  assert.doesNotMatch(report, /NaN|Infinity/);
});
