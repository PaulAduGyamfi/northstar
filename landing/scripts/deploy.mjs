// Direct upload from landing/. Keep account-specific bindings out of the repository.
import { execFileSync } from "node:child_process";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";

const config = JSON.parse(readFileSync("wrangler.template.json", "utf8"));
const site = process.argv[2] || process.env.SITE_URL;
if (
  !site ||
  !URL.canParse(site) ||
  new URL(site).protocol !== "https:" ||
  new URL(site).href !== `${new URL(site).origin}/`
) {
  throw new Error("Pass your HTTPS origin to npm run deploy. See README.md.");
}
process.env.SITE_URL = site;
process.env.CF_PAGES_BRANCH = "main";
const run = (script, ...args) =>
  execFileSync(process.execPath, [script, ...args], { stdio: "inherit" });
const wrangler = "node_modules/wrangler/bin/wrangler.js";
run(process.env.npm_execpath, "run", "build");

const binding = config.d1_databases[0];
const database = JSON.parse(
  execFileSync(process.execPath, [wrangler, "d1", "info", binding.database_name, "--json"], {
    encoding: "utf8",
  }),
);
if (database.name !== binding.database_name || !database.uuid)
  throw new Error("Missing waitlist database");
binding.database_id = database.uuid;
config.vars = { PUBLIC_ORIGIN: new URL(site).origin };
if (process.env.HEADLINE_STUDY === "1") config.vars.HEADLINE_STUDY = "1";
// Pages reads wrangler.json from the working directory. Never overwrite an existing file.
writeFileSync("wrangler.json", JSON.stringify(config), { flag: "wx" });
try {
  run(wrangler, "d1", "migrations", "apply", "WAITLIST", "--remote");
  run(wrangler, "pages", "deploy", "dist", "--project-name", config.name, "--branch", "main");
} finally {
  unlinkSync("wrangler.json");
}
