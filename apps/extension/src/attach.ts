// Attaching the approved files in an armed fill (NS-523, ADR-0083). The one-click match may carry
// the armed application's own resume and cover letter. After the fill, on Paul's same press, the
// popup injects `attachFiles` into the tab's main frame. It puts each file into the one visible,
// empty file input whose label says resume or CV (or cover letter), reads it back, and reports
// what it did. Whatever it couldn't attach, the popup offers as a download. It never clicks,
// opens a file dialog or submits. Plain code; popup.ts only wires it to Chrome.

export type FillFileRole = "resume" | "cover_letter";

// A file as the match serves it (apps/api/src/fill-match.ts `ServedFile`).
export type FillFile = {
  role: FillFileRole;
  fileName: string;
  sha256: string;
  byteSize: number;
  contentType:
    | "application/pdf"
    | "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  base64: string;
};

// What `attachFiles` did with one role's file.
export type AttachOutcome = "attached" | "no_input" | "refused";
export type AttachResult = {
  // The page left the checked host or path before the attach: nothing was touched.
  moved: boolean;
  results: { role: FillFileRole; outcome: AttachOutcome }[];
};

// Where the attach may act: the host, and either the exact path (a deterministic package) or a
// path prefix ("" for any path on the host), as the fill itself was checked.
export type AttachAt = { host: string; path: string | null; pathPrefix: string };

const ROLES: readonly FillFileRole[] = ["resume", "cover_letter"];
const TYPES: readonly string[] = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
// 5 MiB, the stored file's own limit.
const MAX_BYTES = 5 * 1024 * 1024;

// The match's `files`, checked field by field; anything malformed is left out, and two of one
// role leave that role out entirely.
export function filesOf(body: unknown): FillFile[] {
  if (body === null || typeof body !== "object" || !("files" in body)) return [];
  const raw = (body as { files?: unknown }).files;
  if (!Array.isArray(raw)) return [];
  const good: FillFile[] = [];
  for (const f of raw.slice(0, 2)) {
    if (f === null || typeof f !== "object") continue;
    const x = f as Record<string, unknown>;
    if (
      typeof x.role === "string" &&
      ROLES.includes(x.role as FillFileRole) &&
      typeof x.fileName === "string" &&
      x.fileName.length > 0 &&
      x.fileName.length <= 200 &&
      typeof x.sha256 === "string" &&
      /^[0-9a-f]{64}$/.test(x.sha256) &&
      typeof x.byteSize === "number" &&
      Number.isInteger(x.byteSize) &&
      x.byteSize > 0 &&
      x.byteSize <= MAX_BYTES &&
      typeof x.contentType === "string" &&
      TYPES.includes(x.contentType) &&
      typeof x.base64 === "string" &&
      x.base64.length > 0
    ) {
      good.push({
        role: x.role as FillFileRole,
        fileName: x.fileName,
        sha256: x.sha256,
        byteSize: x.byteSize,
        contentType: x.contentType as FillFile["contentType"],
        base64: x.base64,
      });
    }
  }
  return ROLES.flatMap((role) => {
    const of = good.filter((f) => f.role === role);
    return of.length === 1 && of[0] ? [of[0]] : [];
  });
}

// The words a role's file goes by on screen.
const NOUN: Record<FillFileRole, string> = { resume: "resume", cover_letter: "cover letter" };

// The sentence for files Paul adds himself: "it" for one, "them" for two.
const couldnt = (nouns: string[]) =>
  ` Northstar couldn't add your ${nouns.join(" or ")} here: download ${nouns.length > 1 ? "them" : "it"} below and add ${nouns.length > 1 ? "them" : "it"} yourself.`;

// When the armed application had files but the server couldn't send them (a file it couldn't read
// or that no longer matched): Paul gets them from Northstar itself.
export const FILES_UNAVAILABLE_MESSAGE =
  " Northstar couldn't send your resume here: download it from the application's page in Northstar.";

// What Paul reads after the attach: what went in, and what to download instead.
export function attachMessage(result: AttachResult | null, files: FillFile[]): string {
  if (files.length === 0) return "";
  if (result === null || result.moved) {
    return couldnt(files.map((f) => NOUN[f.role]));
  }
  const attached = result.results.filter((r) => r.outcome === "attached").map((r) => NOUN[r.role]);
  const missed = result.results.filter((r) => r.outcome !== "attached").map((r) => NOUN[r.role]);
  let words = "";
  if (attached.length > 0)
    words += ` Your ${attached.join(" and ")} ${attached.length > 1 ? "are" : "is"} attached: check before you submit.`;
  if (missed.length > 0) words += couldnt(missed);
  return words;
}

// The files to offer as downloads: every one not attached.
export function downloadsOf(result: AttachResult | null, files: FillFile[]): FillFile[] {
  if (result === null || result.moved) return files;
  const attached = new Set(
    result.results.filter((r) => r.outcome === "attached").map((r) => r.role),
  );
  return files.filter((f) => !attached.has(f.role));
}

// The download button's words for one file.
export function downloadLabel(file: FillFile): string {
  return `Download your ${NOUN[file.role]} for this job`;
}

// Runs inside the page (Chrome serialises it, so it must use nothing from this module). With `at`,
// the page's own address must still be that host and path; otherwise it touches nothing. For each
// file it looks for the one input to take it:
// - `type="file"`, visible, enabled, holding no file yet;
// - labelled for that file's role (resume or CV; cover letter), by its <label>s, aria-label or
//   aria-labelledby, or (a package fill) by a field name its ATS adapter names (`names`);
// - never labelled for both roles at once;
// - with an `accept` that is empty or allows the file's type.
// Exactly one such input takes the file through a DataTransfer, with `input` and `change` fired on
// it alone; then it is read back (one file, same name and size). None, or two or more, attach
// nothing. It never clicks, opens a file dialog or submits.
export function attachFiles(
  files: {
    role: "resume" | "cover_letter";
    fileName: string;
    contentType: string;
    byteSize: number;
    base64: string;
  }[],
  at: { host: string; path: string | null; pathPrefix: string } | null,
  names: string[],
): {
  moved: boolean;
  results: { role: "resume" | "cover_letter"; outcome: "attached" | "no_input" | "refused" }[];
} {
  if (at !== null) {
    const host = location.hostname.toLowerCase().replace(/\.+$/, "");
    const path = location.pathname.replace(/\/+$/, "");
    const prefix = at.pathPrefix;
    const pathFits =
      at.path !== null
        ? path === at.path
        : prefix === "" ||
          location.pathname === prefix ||
          location.pathname.startsWith(`${prefix}/`);
    if (
      location.protocol !== "https:" ||
      location.port !== "" ||
      host !== at.host.toLowerCase() ||
      !pathFits
    ) {
      return { moved: true, results: [] };
    }
  }
  // A label as a plain phrase, then the role's own words: a copy of `packages/domain`'s
  // `file-labels.ts` rule (the Gate's and the general filler's), which this function can't import.
  // Field names read as words first: coverLetter, cover_letter, _systemfield_resume.
  const norm = (s: string) =>
    s
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/\(required\)|\(optional\)/g, " ")
      .replace(/[*:]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const RESUME = /(?<![\p{L}\p{N}])(r[eé]sum[eé]|cv|curriculum vitae)(?![\p{L}\p{N}])/u;
  const LETTER = /\bcover\s+letter\b/;
  const labelOf = (input: HTMLInputElement): string => {
    const parts: string[] = [];
    for (const l of Array.from(input.labels ?? [])) parts.push(l.textContent ?? "");
    const aria = input.getAttribute("aria-label");
    if (aria) parts.push(aria);
    for (const id of (input.getAttribute("aria-labelledby") ?? "").split(/\s+/)) {
      const el = id ? document.getElementById(id) : null;
      if (el) parts.push(el.textContent ?? "");
    }
    if (input.name && names.includes(input.name)) parts.push(input.name);
    return norm(parts.join(" "));
  };
  const roleOf = (input: HTMLInputElement): "resume" | "cover_letter" | null => {
    const label = labelOf(input);
    const resume = RESUME.test(label);
    const letter = LETTER.test(label);
    if (resume === letter) return null;
    return resume ? "resume" : "cover_letter";
  };
  // Not `display: none`, `visibility: hidden` or the hidden attribute. A transparent or 1-pixel
  // input still counts: real job sites hide their file inputs that way behind a styled button. A
  // decoy can't take the file from a real one, since two fitting inputs attach nothing, and the
  // page can read its own inputs anyway.
  const visible = (input: HTMLInputElement) => {
    if (input.hidden || input.getClientRects().length === 0) return false;
    const style = getComputedStyle(input);
    return style.visibility !== "hidden" && style.display !== "none";
  };
  const accepts = (input: HTMLInputElement, type: string, fileName: string) => {
    const accept = (input.getAttribute("accept") ?? "").trim();
    if (accept === "") return true;
    const ext = fileName.toLowerCase().replace(/^.*(\.[a-z0-9]+)$/, "$1");
    return accept
      .split(",")
      .map((a) => a.trim().toLowerCase())
      .some((a) => a === type || a === ext || a === `${type.split("/")[0]}/*` || a === "*/*");
  };
  const inputs = Array.from(document.querySelectorAll('input[type="file"]')) as HTMLInputElement[];
  const results: {
    role: "resume" | "cover_letter";
    outcome: "attached" | "no_input" | "refused";
  }[] = [];
  for (const file of files) {
    const fitting = inputs.filter(
      (input) =>
        roleOf(input) === file.role &&
        visible(input) &&
        !input.disabled &&
        (input.files?.length ?? 0) === 0 &&
        accepts(input, file.contentType, file.fileName),
    );
    const input = fitting.length === 1 ? fitting[0] : undefined;
    if (input === undefined) {
      results.push({ role: file.role, outcome: "no_input" });
      continue;
    }
    try {
      const binary = atob(file.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], file.fileName, { type: file.contentType }));
      input.files = transfer.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      const back = input.files?.[0];
      const ok =
        input.files?.length === 1 &&
        back !== undefined &&
        back.name === file.fileName &&
        back.size === file.byteSize;
      results.push({ role: file.role, outcome: ok ? "attached" : "refused" });
    } catch {
      results.push({ role: file.role, outcome: "refused" });
    }
  }
  return { moved: false, results };
}
