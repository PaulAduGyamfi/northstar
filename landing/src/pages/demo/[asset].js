import { basename } from "node:path";
import { demoAssets } from "../../../scripts/build-demo.mjs";

// Astro writes these to /demo/ at build time. No server or API runs in the demo.
export async function getStaticPaths() {
  const files = await demoAssets();
  return files.map(({ path, contents }) => ({
    params: { asset: basename(path) },
    props: { contents },
  }));
}

const mime = {
  js: "text/javascript",
  css: "text/css",
  png: "image/png",
  webp: "image/webp",
  svg: "image/svg+xml",
  woff2: "font/woff2",
  txt: "text/plain",
};
export function GET({ params, props }) {
  return new Response(props.contents, {
    headers: { "Content-Type": mime[params.asset.split(".").pop()] },
  });
}
