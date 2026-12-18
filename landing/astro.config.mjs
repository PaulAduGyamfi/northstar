import { defineConfig } from "astro/config";

// Only an explicitly configured production origin can be indexed.
const { SITE_URL, CF_PAGES_BRANCH } = process.env;
const publish = SITE_URL && (!CF_PAGES_BRANCH || CF_PAGES_BRANCH === "main");
if (publish && new URL(SITE_URL).protocol !== "https:")
  throw new Error("Set SITE_URL to a public HTTPS origin.");

export default defineConfig({
  site: publish ? new URL(SITE_URL).origin : undefined,
  output: "static",
  build: { inlineStylesheets: "never" },
  devToolbar: { enabled: false },
});
