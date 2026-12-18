import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Group in D1. Neither the query response nor the offline file contains individual records.
export const query = "SELECT date(created_at) AS day, COUNT(*) AS n FROM waitlist GROUP BY 1";
const asset = (file) =>
  readFileSync(new URL(`../public/assets/${file}`, import.meta.url), "base64");
function read(sql) {
  const json = execFileSync(
    process.execPath,
    [
      "node_modules/wrangler/bin/wrangler.js",
      "d1",
      "execute",
      "northstar-waitlist",
      "--remote",
      "--json",
      "--command",
      sql,
    ],
    { encoding: "utf8" },
  );
  const [result] = JSON.parse(json);
  if (!result?.success) throw new Error("Could not read the aggregate report");
  return result.results;
}

function studyReport(run) {
  const rows = run("SELECT headline, goal, n FROM headline_study");
  const variants = ["A", "B"].map((arm) => {
    const value = (goal) => Number(rows.find((r) => r.headline === arm && r.goal === goal)?.n ?? 0);
    const visits = value("visit");
    const joined = value("signup");
    const rate =
      joined > visits ? "Review" : visits ? `${((100 * joined) / visits).toFixed(1)}%` : "—";
    return `<tr><th scope="row">${arm}</th><td>${visits}</td><td>${value("demo_open")}</td>
      <td>${value("waitlist_open")}</td><td>${joined}</td><td>${rate}</td></tr>`;
  });
  return `<section><h2 id="study">Headline study</h2>
  <div class="scroll"><table aria-labelledby="study"><thead><tr><th>Version</th><th>Visits</th>
  <th>Demo</th><th>Form</th><th>New</th><th>Rate</th></tr></thead>
  <tbody>${variants.join("")}</tbody></table></div>
  <p>All enrolled sessions. A says “on autopilot.” B says “on your terms.” Rate is new signups per recorded visit. Missing events can skew the comparison.</p></section>`;
}

export function render(run, now = new Date(), study = false) {
  const daily = new Map(run(query).map(({ day, n }) => [day, Number(n)]));
  const days = Array.from({ length: 14 }, (_, i) => {
    const day = new Date(now.getTime() - (13 - i) * 86400000).toISOString().slice(0, 10);
    return { day, n: daily.get(day) ?? 0 };
  });
  const total = [...daily.values()].reduce((sum, n) => sum + n, 0);
  const sum = (rows) => rows.reduce((s, row) => s + row.n, 0);
  const last = sum(days.slice(7));
  const previous = sum(days.slice(0, 7));
  const max = Math.max(1, ...days.map((d) => d.n));
  const metrics = [
    ["Total signups", total],
    ["Today", days[13].n],
    ["Last 7 days", last],
    ["Previous 7 days", previous],
  ];
  const change = last - previous;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
<title>Northstar · Waitlist</title><style>
@font-face{font-family:Inter;src:url(data:font/woff2;base64,${asset("inter.woff2")})}
${readFileSync(new URL("dashboard.css", import.meta.url), "utf8")}
</style></head><body><main><header><div class="brand"><img width="32" alt="" src="data:image/svg+xml;base64,${asset("northstar.svg")}">Northstar</div>
<time>Private snapshot · ${now.toISOString().slice(0, 16).replace("T", " ")} UTC</time></header>
<h1>Waitlist growth</h1><div class="metrics">${metrics.map(([label, n]) => `<article><span>${label}</span><strong>${n}</strong></article>`).join("")}</div>
<section><h2>Daily signups <span>${change > 0 ? "+" : ""}${change} vs. previous 7 days</span></h2>
<ol>${days.map(({ day, n }) => `<li class="${n ? "" : "zero"}" aria-label="${day}, ${n} signup${n === 1 ? "" : "s"}" title="${day}">${n}<i style="height:${(n / max) * 72}%"></i><small>${day.slice(-2)}</small></li>`).join("")}</ol>
<p>${days[0].day} – ${days[13].day} · Today is still in progress.</p></section>
${study ? studyReport(run) : ""}
<p>Each address counts once. Totals include any test entries still on the list. Run <code>npm run dashboard${study ? " -- --study" : ""}</code> to refresh.</p>
</main></body></html>`;
}

if (import.meta.main) {
  const report = render(read, new Date(), process.argv.includes("--study"));
  // Keep snapshots outside both the Vite dev root and the Pages upload directory.
  const directory = join(homedir(), ".northstar", "landing-reports");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, "waitlist.html");
  writeFileSync(file, report, { mode: 0o600 });
  console.log(`Open ${file} in your browser. Keep this snapshot private.`);
}
