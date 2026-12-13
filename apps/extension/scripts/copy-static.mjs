// Copies the manifest and the HTML pages next to the compiled scripts, so dist/ is the folder
// Paul loads in chrome://extensions ("Load unpacked"). No bundler: tsc writes the scripts.
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";

const from = new URL("../static/", import.meta.url);
const to = new URL("../dist/", import.meta.url);
await mkdir(to, { recursive: true });
for (const name of await readdir(from)) await copyFile(new URL(name, from), new URL(name, to));

// MV3 content scripts declared in manifest.json run as classic scripts, not ES modules.
// Strip TypeScript's empty `export {};` footer from dist/udemy-content.js so Chrome loads it cleanly.
const contentScript = new URL("udemy-content.js", to);
const js = await readFile(contentScript, "utf8");
await writeFile(contentScript, js.replace(/^export \{\};\r?\n?/m, ""));
