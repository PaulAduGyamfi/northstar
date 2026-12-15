// Copies the manifest and the HTML pages next to the compiled scripts, so dist/ is the folder
// Paul loads in chrome://extensions ("Load unpacked"). No bundler: tsc writes the scripts.
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";

const from = new URL("../static/", import.meta.url);
const to = new URL("../dist/", import.meta.url);
await mkdir(to, { recursive: true });
for (const name of await readdir(from)) await copyFile(new URL(name, from), new URL(name, to));

// MV3 content scripts declared in manifest.json run as classic scripts, not ES modules.
// Strip TypeScript's empty `export {};` footer from each content script so Chrome loads it cleanly.
for (const name of ["udemy-content.js", "ai-project-content.js"]) {
  const script = new URL(name, to);
  const js = await readFile(script, "utf8");
  await writeFile(script, js.replace(/^export \{\};\r?\n?/m, ""));
}

// Share the app's mark, variable fonts and their licences without remote assets.
for (const asset of [
  "public/northstar.svg",
  "public/apple-touch-icon.png",
  "app/fonts/inter-latin-wght-normal.woff2",
  "app/fonts/jakarta.woff2",
  "app/fonts/OFL.txt",
  "app/fonts/Jakarta-OFL.txt",
]) {
  await copyFile(
    new URL(`../../web/${asset}`, import.meta.url),
    new URL(asset.split("/").pop(), to),
  );
}
