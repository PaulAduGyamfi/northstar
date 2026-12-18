import { createHash } from "node:crypto";
import type { CardView } from "./career-dna-card.js";

// The Career DNA card's public page and image (NS-525, ADR-0081 items 5, 6 and 8), built only
// from a parsed `CardView`. Every string is escaped where it lands: HTML on the page, XML in the
// image. Neither has a script, a link, a form or an outside resource.

const BAND_WORDS: Record<CardView["dimensions"][number]["band"], string> = {
  not_enough: "Not enough evidence yet",
  low: "Low confidence",
  medium: "Medium confidence",
  high: "High confidence",
};

// The same five characters escaped for HTML text and attributes and for XML.
export function escapeMarkup(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function roleLine(role: NonNullable<CardView["roles"]>[number]): string {
  const years =
    role.from !== undefined || role.to !== undefined
      ? `${role.from ?? "?"}–${role.to === "now" ? "now" : (role.to ?? "?")}`
      : "";
  return [role.employer, years].filter((p) => p).join(", ");
}

function dimensionLine(d: CardView["dimensions"][number]): string {
  const figures =
    d.evidence !== undefined
      ? ` · ${d.points === null || d.points === undefined ? "no score" : `${d.points} points`}, ${d.evidence} pieces of evidence`
      : "";
  return `${d.name}: ${BAND_WORDS[d.band]}${figures}`;
}

// The page's one stylesheet, allowed by its hash in the CSP; nothing else may load or run.
const PAGE_STYLE =
  "body{margin:0;padding:24px 16px;font:16px/1.5 system-ui,sans-serif;background:#fbfaf7;color:#1d1d1b}" +
  "main{max-width:560px;margin:0 auto}h1{font-size:24px;margin:0 0 4px}" +
  "ul{padding-left:20px}footer{margin-top:24px;font-size:14px;color:#55534e}" +
  "@media (prefers-color-scheme:dark){body{background:#1b1b19;color:#f2f0ea}footer{color:#b9b6ae}}";
const STYLE_HASH = createHash("sha256").update(PAGE_STYLE).digest("base64");

// ADR-0081 item 8: no cache, no referrer, no indexing, no sniffing, and a CSP that runs nothing.
export const PUBLIC_CARD_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
  "x-content-type-options": "nosniff",
  "content-security-policy": `default-src 'none'; style-src 'sha256-${STYLE_HASH}'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
};

export function cardPageHtml(view: CardView): string {
  const title = view.archetype ?? "Career DNA";
  const roles = view.roles?.length
    ? `<h2>Work history</h2><ul>${view.roles.map((r) => `<li>${escapeMarkup(roleLine(r))}</li>`).join("")}</ul>`
    : "";
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="robots" content="noindex">',
    `<title>${escapeMarkup(view.archetype ? `${view.archetype} · Career DNA` : "Career DNA")}</title>`,
    `<style>${PAGE_STYLE}</style></head><body><main>`,
    `<h1>${escapeMarkup(title)}</h1>`,
    `<p>Career DNA report built ${escapeMarkup(view.builtOn)}</p>`,
    `<h2>Strengths</h2><ul>${view.dimensions.map((d) => `<li>${escapeMarkup(dimensionLine(d))}</li>`).join("")}</ul>`,
    roles,
    `<footer>${escapeMarkup(view.footer)}</footer>`,
    "</main></body></html>",
  ].join("");
}

// The image: 1200×630 (the common link-preview size), text only, one line per item. It shows at
// most three roles, so the six dimensions and the footer still fit its height.
export function cardSvg(view: CardView): string {
  const lines: { text: string; size: number }[] = [
    { text: view.archetype ?? "Career DNA", size: 48 },
    { text: `Career DNA report built ${view.builtOn}`, size: 22 },
    ...view.dimensions.map((d) => ({ text: dimensionLine(d), size: 24 })),
    ...(view.roles ?? []).slice(0, 3).map((r) => ({ text: roleLine(r), size: 22 })),
  ];
  let y = 80;
  const texts = lines.map((l) => {
    const out = `<text x="60" y="${y}" font-size="${l.size}">${escapeMarkup(l.text)}</text>`;
    y += l.size + 18;
    return out;
  });
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">',
    '<rect width="1200" height="630" fill="#fbfaf7"/>',
    '<g font-family="system-ui,sans-serif" fill="#1d1d1b">',
    ...texts,
    `<text x="60" y="600" font-size="16" fill="#55534e">${escapeMarkup(view.footer)}</text>`,
    "</g></svg>",
  ].join("");
}
