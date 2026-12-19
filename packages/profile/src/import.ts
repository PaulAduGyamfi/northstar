import { createHash } from "node:crypto";
import type { ImportReport, ProfileCounts, ProfileImportInput } from "@northstar/db";
import { type CandidateId, skillMentions, skillName } from "@northstar/domain";
import type { CallRecord, LlmGateway, LlmOutcome, Route } from "@northstar/llm";
import { isSpanContextValid, SpanStatusCode, trace } from "@opentelemetry/api";
import { verifiedSubset } from "./recover.js";
import type { ProfileExtract } from "./schema.js";
import { type ProvenanceFailure, validateProvenance } from "./validate.js";

export type ImportDeps = {
  // The background uploader can explain partial results. CLI imports stay strict.
  recoverVerified?: boolean;
  gateway: LlmGateway;
  route: Route<{ text: string }, ProfileExtract>;
  // The current resume source's text hash, so an unchanged resume costs no tokens.
  currentHash: () => Promise<string | null>;
  store: (input: ProfileImportInput) => Promise<ImportReport>;
};

export type ImportResult =
  | {
      kind: "imported";
      skippedLinks?: number;
      skippedDetails?: number;
      sourceId: string;
      counts: ProfileCounts;
      record: CallRecord;
    }
  | { kind: "unchanged" }
  | { kind: "rejected"; failures: ProvenanceFailure[]; record: CallRecord }
  | {
      kind: "model";
      outcome: Exclude<LlmOutcome<ProfileExtract>["kind"], "Ok">;
      record: CallRecord;
    };

// Resume text → profile graph (CPG-001/002): skip if unchanged, extract with the model, check
// provenance in plain code, then store in one transaction. Anything short of a clean extraction
// writes nothing. LlmTransportError (API down) is thrown to the caller.
export async function importResume(
  deps: ImportDeps,
  input: {
    candidateId: CandidateId;
    fileName: string;
    text: string;
    original?: Uint8Array;
    reimport?: boolean;
  },
): Promise<ImportResult> {
  return trace.getTracer("@northstar/profile").startActiveSpan("profile.import", async (span) => {
    try {
      const context = span.spanContext();
      const traceId = isSpanContextValid(context) ? context.traceId : null;
      const result = await run(deps, input, traceId);
      span.setAttribute("northstar.profile.outcome", result.kind);
      if (result.kind === "imported") {
        if (result.skippedDetails)
          span.setAttribute("northstar.profile.skipped_details", result.skippedDetails);
        if (result.skippedLinks)
          span.setAttribute("northstar.profile.skipped_links", result.skippedLinks);
        for (const [kind, n] of Object.entries(result.counts)) {
          span.setAttribute(`northstar.profile.count.${kind}`, n);
        }
      }
      if (result.kind === "rejected" || result.kind === "model") {
        span.setStatus({ code: SpanStatusCode.ERROR, message: result.kind });
      }
      return result;
    } catch (error) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.name : "Error",
      });
      throw error;
    } finally {
      span.end();
    }
  });
}

async function run(
  deps: ImportDeps,
  input: {
    candidateId: CandidateId;
    fileName: string;
    text: string;
    original?: Uint8Array;
    reimport?: boolean;
  },
  traceId: string | null,
): Promise<ImportResult> {
  const textSha256 = createHash("sha256").update(input.text).digest("hex");
  // An unchanged resume costs no tokens, unless Paul asked for a fresh extraction.
  if (!input.reimport && (await deps.currentHash()) === textSha256) return { kind: "unchanged" };

  const outcome = await deps.gateway.call(deps.route, { text: input.text });
  if (outcome.kind !== "Ok")
    return { kind: "model", outcome: outcome.kind, record: outcome.record };

  let extract = outcome.output;
  // An empty object of lists passes the schema and has no claims to reject.
  // It must never supersede the active resume, even on a recovery attempt.
  if (Object.values(extract).every((items) => items.length === 0)) {
    return { kind: "model", outcome: "InvalidOutput", record: outcome.record };
  }
  let skippedLinks = 0;
  let skippedDetails = 0;
  const provenance = validateProvenance(extract, input.text);
  if (!provenance.ok) {
    const candidate = withoutAddedSchemes(extract, input.text, provenance.failures);
    const recovered =
      !candidate && deps.recoverVerified ? verifiedSubset(extract, provenance.failures) : null;
    const checked = candidate ?? recovered?.extract;
    if (!checked || !validateProvenance(checked, input.text).ok) {
      return { kind: "rejected", failures: provenance.failures, record: outcome.record };
    }
    extract = checked;
    if (candidate) skippedLinks = provenance.failures.length;
    else skippedDetails = recovered?.skippedDetails ?? 0;
  }

  // Only fill gaps in explicitly labelled skill lists. Store the literal
  // spelling on the document. Inferred aliases stay in the private skills view.
  const skills = [...extract.skills];
  const seen = new Set(skills.map((s) => skillName(s).toLowerCase()));
  const lines = input.text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    const heading =
      /^\s*(?:#{1,4}\s*)?(?:(?:technical|core)\s+)?(?:skills|tech stack|technologies|programming languages)\s*(?::|$)\s*(.*)$/i.exec(
        line,
      );
    if (!heading) continue;
    const list = heading[1] || lines[i + 1] || "";
    for (const { name, literal } of skillMentions(list)) {
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        skills.push(literal);
        seen.add(key);
      }
    }
  }
  const enriched = { ...extract, skills };
  if (skills.length > extract.skills.length && validateProvenance(enriched, input.text).ok)
    extract = enriched;

  const report = await deps.store({
    candidateId: input.candidateId,
    fileName: input.fileName,
    textSha256,
    ...(input.original ? { original: input.original } : {}),
    promptVersion: deps.route.prompt.version,
    model: outcome.record.modelServed,
    traceId,
    // Ids, versions and numbers only (no text): what the feed and run inspector need.
    call: { ...outcome.record },
    ...(input.reimport ? { force: true } : {}),
    extract,
  });
  if (report.status === "unchanged") return { kind: "unchanged" };
  return {
    kind: "imported",
    sourceId: report.sourceId,
    ...(skippedLinks ? { skippedLinks } : {}),
    ...(skippedDetails ? { skippedDetails } : {}),
    counts: report.counts,
    record: outcome.record,
  };
}

// The schema only accepts HTTP(S) URLs. When the model supplied a scheme that
// isn't on the page, try a new candidate without that optional field. Never
// assert a protocol, repair a path, or edit the source used for verification.
function withoutAddedSchemes(
  extract: ProfileExtract,
  text: string,
  failures: readonly ProvenanceFailure[],
): ProfileExtract | null {
  if (
    !extract.roles.length &&
    !extract.atoms.length &&
    !extract.education.length &&
    !extract.certifications.length
  )
    return null;
  const omit = new Set<number>();
  const unlink = new Set<number>();
  const missing = new Set<string>();
  for (const { item, index, problem } of failures) {
    let url: string | null | undefined;
    if (item === "link" && problem === "not_in_resume") {
      url = extract.links[index]?.url;
      omit.add(index);
    } else if (item === "atom" && problem === "link_not_in_resume") {
      url = extract.atoms[index]?.evidenceLink;
      unlink.add(index);
    } else return null;
    const bare = url?.replace(/^https?:\/\//, "");
    if (!bare || bare === url || !/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?$/i.test(bare))
      return null;
    missing.add(bare);
  }
  // Match full tokens only. A longer URL or an address embedded in an email
  // cannot establish that the model just added a scheme.
  for (const token of text.matchAll(/\S+/gu)) {
    missing.delete(token[0]);
    if (missing.size === 0) break;
  }
  if (missing.size) return null;
  return {
    ...extract,
    links: extract.links.filter((_, index) => !omit.has(index)),
    atoms: extract.atoms.map((atom, index) =>
      unlink.has(index) ? { ...atom, evidenceLink: null } : atom,
    ),
  };
}
