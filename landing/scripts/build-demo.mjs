import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

// Read the browser components directly from this checkout. No Next app, web node_modules,
// server environment, authenticated client or backend is part of the marketing build.
const landing = process.cwd();
const web = join(landing, "../apps/web");
const local = (name) => join(landing, "src/sandbox", name);

export async function demoAssets() {
  const result = await build({
    absWorkingDir: landing,
    entryPoints: { workspace: local("app.jsx") },
    bundle: true,
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    minify: true,
    write: false,
    outdir: "dist/demo",
    publicPath: "/demo",
    legalComments: "inline",
    loader: {
      ".module.css": "local-css",
      ".png": "file",
      ".woff2": "file",
      ".svg": "file",
      ".webp": "file",
    },
    alias: {
      "@web": web,
      "next/link": local("navigation.jsx"),
      "next/navigation": local("navigation.jsx"),
    },
    plugins: [
      {
        name: "isolated-sample-workspace",
        setup(builder) {
          // The demo is in English. Avoid bundling every Zod translation with the app schemas.
          builder.onLoad({ filter: /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.js$/ }, () => ({
            contents: "export { default as en } from './en.js';",
          }));
          // Resolve the same React instance for the app controls and the demo shell.
          builder.onResolve(
            { filter: /^(?:react(?:-dom)?(?:\/.*)?|zod|lucide-react)$/ },
            (args) => {
              if (args.pluginData?.local) return;
              return builder.resolve(args.path, {
                resolveDir: landing,
                kind: "import-statement",
                pluginData: { local: true },
              });
            },
          );
          builder.onResolve(
            { filter: /\/(client-fetch|nav-alerts|company-logo)$/ },
            ({ path }) => ({
              path: local(path.split("/").pop() + ".jsx"),
            }),
          );
          builder.onResolve({ filter: /^\// }, ({ kind, path }) => {
            if (path === "/assets/inter.woff2") return { path, external: true };
            if (kind === "url-token" && /^\/[\w-]+\.(svg|webp)$/.test(path))
              return { path: join(web, "public", path) };
          });
        },
      },
    ],
  });
  return [
    ...result.outputFiles,
    { path: "Jakarta-OFL.txt", contents: await readFile(join(web, "app/fonts/Jakarta-OFL.txt")) },
  ];
}
