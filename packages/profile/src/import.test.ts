import { createHash } from "node:crypto";
import type { ProfileImportInput } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import type { CallRecord, LlmGateway, LlmOutcome } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import { importResume } from "./import.js";
import { profileExtractRoute } from "./route.js";
import type { ProfileExtract } from "./schema.js";
import { SAMPLE_RESUME, sampleExtract } from "./test/sample.js";

const candidateId = CandidateId.parse("11111111-1111-4111-8111-111111111111");
const sha = createHash("sha256").update(SAMPLE_RESUME).digest("hex");

const record: CallRecord = {
  route: "profile-extract",
  promptId: "profile-extract",
  promptVersion: 1,
  modelRequested: "claude-opus-5-5",
  modelServed: "claude-opus-5-5",
  effort: "medium",
  inputTokens: 2000,
  outputTokens: 900,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  latencyMs: 4000,
  costUsd: 0.026,
  stopReason: "end_turn",
  refusalCategory: null,
  fallbackUsed: false,
};

// A gateway that answers every call with one outcome and counts the calls.
function gatewayAnswering(outcome: LlmOutcome<ProfileExtract>) {
  const calls: unknown[] = [];
  const gateway: LlmGateway = {
    async call<I, O>(_route: unknown, input: I): Promise<LlmOutcome<O>> {
      calls.push(input);
      return outcome as unknown as LlmOutcome<O>;
    },
  };
  return { gateway, calls };
}

function storeSpy(currentHash: string | null = null) {
  const stored: ProfileImportInput[] = [];
  return {
    stored,
    currentHash: async () => currentHash,
    store: async (input: ProfileImportInput) => {
      stored.push(input);
      return {
        status: "imported" as const,
        sourceId: "22222222-2222-4222-8222-222222222222",
        counts: { roles: 2, education: 1, atoms: 3, skills: 4, certifications: 1, links: 2 },
      };
    },
  };
}

const route = profileExtractRoute();
const run = (gateway: LlmGateway, store: ReturnType<typeof storeSpy>) =>
  importResume(
    { gateway, route, currentHash: store.currentHash, store: store.store },
    { candidateId, fileName: "resume.pdf", text: SAMPLE_RESUME },
  );

describe("importResume", () => {
  it("extracts, validates and stores a faithful resume, with the prompt version and served model", async () => {
    const { gateway, calls } = gatewayAnswering({ kind: "Ok", output: sampleExtract(), record });
    const store = storeSpy();
    const result = await run(gateway, store);
    expect(result).toEqual({
      kind: "imported",
      sourceId: "22222222-2222-4222-8222-222222222222",
      counts: { roles: 2, education: 1, atoms: 3, skills: 4, certifications: 1, links: 2 },
      record,
    });
    expect(calls).toEqual([{ text: SAMPLE_RESUME }]);
    expect(store.stored).toEqual([
      {
        candidateId,
        fileName: "resume.pdf",
        textSha256: sha,
        promptVersion: 1,
        model: "claude-opus-5-5",
        // No tracer provider in this test, so there is no trace to link.
        traceId: null,
        call: record,
        extract: sampleExtract(),
      },
    ]);
  });

  it("skips the model entirely when the resume text hasn't changed", async () => {
    const { gateway, calls } = gatewayAnswering({ kind: "Ok", output: sampleExtract(), record });
    const store = storeSpy(sha);
    expect(await run(gateway, store)).toEqual({ kind: "unchanged" });
    expect(calls).toHaveLength(0);
    expect(store.stored).toHaveLength(0);
  });

  it("with reimport, extracts again even though the text is unchanged, and forces the store", async () => {
    const { gateway, calls } = gatewayAnswering({ kind: "Ok", output: sampleExtract(), record });
    const store = storeSpy(sha);
    const result = await importResume(
      { gateway, route, currentHash: store.currentHash, store: store.store },
      { candidateId, fileName: "resume.pdf", text: SAMPLE_RESUME, reimport: true },
    );
    expect(result.kind).toBe("imported");
    expect(calls).toHaveLength(1);
    expect(store.stored[0]?.force).toBe(true);
  });

  it("writes nothing when the provenance check fails, and names the failures", async () => {
    const bad = sampleExtract();
    const atom = bad.atoms[0];
    if (atom) atom.impact = "cut duplicate charges by 40%";
    const { gateway } = gatewayAnswering({ kind: "Ok", output: bad, record });
    const store = storeSpy();
    expect(await run(gateway, store)).toEqual({
      kind: "rejected",
      failures: [{ item: "atom", index: 0, problem: "number_not_in_quote" }],
      record,
    });
    expect(store.stored).toHaveLength(0);
  });

  it("does not replace an existing profile with an empty extraction", async () => {
    const output: ProfileExtract = {
      roles: [],
      atoms: [],
      education: [],
      certifications: [],
      skills: [],
      links: [],
    };
    const { gateway } = gatewayAnswering({ kind: "Ok", output, record });
    const store = storeSpy("previous");
    expect(await run(gateway, store)).toEqual({ kind: "model", outcome: "InvalidOutput", record });
    expect(store.stored).toEqual([]);
  });

  it("writes nothing when the model refuses, truncates or returns the wrong shape", async () => {
    for (const outcome of [
      { kind: "Refused", category: null, record },
      { kind: "Truncated", record },
      { kind: "InvalidOutput", reason: "schema", fields: ["roles.0.key"], record },
    ] as LlmOutcome<ProfileExtract>[]) {
      const { gateway } = gatewayAnswering(outcome);
      const store = storeSpy();
      expect(await run(gateway, store)).toEqual({ kind: "model", outcome: outcome.kind, record });
      expect(store.stored).toHaveLength(0);
    }
  });
});

describe("profileExtractRoute", () => {
  it("uses the locked v1 prompt, medium effort, and puts the resume in an untrusted block", () => {
    expect(route.name).toBe("profile-extract");
    expect(route.prompt).toMatchObject({ id: "profile-extract", version: 1 });
    expect(route.effort).toBe("medium");
    const rendered = route.render({ text: "Alex Example" });
    expect(rendered.stable).toEqual([]);
    expect(rendered.volatile).toContain('<untrusted_data kind="resume">');
    expect(rendered.volatile).toContain("Alex Example");
  });
});

describe("resume links printed without a scheme", () => {
  const bare = "projects.example.com/field-guide";
  const url = `https://${bare}`;
  const original = new TextEncoder().encode("%PDF-1.7 synthetic original");
  async function attempt(output: ProfileExtract, address: string) {
    const { gateway, calls } = gatewayAnswering({ kind: "Ok", output, record });
    const store = storeSpy();
    const result = await importResume(
      { gateway, route, currentHash: store.currentHash, store: store.store },
      { candidateId, fileName: "resume.pdf", original, text: `${SAMPLE_RESUME}\n${address}` },
    );
    return { result, calls, stored: store.stored };
  }

  it("keeps the original and all verified fields, with no extra extraction or guessed protocol", async () => {
    const output = sampleExtract();
    output.links.push({ label: "Field guide", url });
    const first = output.atoms[0];
    if (!first) throw new Error("missing fixture");
    first.evidenceLink = url;
    const { result, calls, stored } = await attempt(output, bare);
    expect(result).toMatchObject({ kind: "imported", skippedLinks: 2 });
    expect(calls).toHaveLength(1);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.original).toEqual(original);
    expect(stored[0]?.extract).toEqual(sampleExtract());
    expect(first.evidenceLink).toBe(url);
  });

  it("still rejects changed paths, partial matches, and unrelated links", async () => {
    for (const address of [
      `${bare}-other`,
      `other.${bare}`,
      `http://${bare}`,
      `mail@${bare}`,
      "different.example.com",
    ]) {
      const output = sampleExtract();
      output.links.push({ label: "Field guide", url });
      const { result, stored } = await attempt(output, address);
      expect(result.kind).toBe("rejected");
      expect(stored).toHaveLength(0);
    }
  });

  it("never drops a bad claim alongside a link or imports an empty replacement", async () => {
    for (const output of [
      sampleExtract(),
      {
        roles: [],
        education: [],
        certifications: [],
        atoms: [],
        skills: [],
        links: [],
      } as ProfileExtract,
    ]) {
      output.links.push({ label: "Field guide", url });
      const first = output.atoms[0];
      if (first) first.impact = "Cut costs by 79%";
      const { result, stored } = await attempt(output, bare);
      expect(result.kind).toBe("rejected");
      expect(stored).toHaveLength(0);
    }
  });
});

describe("background resume recovery", () => {
  const original = new TextEncoder().encode("synthetic original");
  async function recover(output: ProfileExtract, text = SAMPLE_RESUME) {
    const { gateway, calls } = gatewayAnswering({ kind: "Ok", output, record });
    const store = storeSpy("existing");
    const result = await importResume(
      { gateway, route, currentHash: store.currentHash, store: store.store, recoverVerified: true },
      { candidateId, fileName: "resume.pdf", text, original },
    );
    return { result, calls, stored: store.stored };
  }

  it("omits a fabricated tenth quote and an inferred link without changing the document", async () => {
    const output = sampleExtract();
    const first = output.atoms[0];
    if (!first) throw new Error("fixture");
    const extra = Array.from({ length: 6 }, (_, i) => `Led workshop ${i + 1}.`);
    output.atoms.push(
      ...extra.map((sourceQuote) => ({
        ...first,
        sourceQuote,
        what: sourceQuote,
        how: [],
        impact: null,
      })),
    );
    output.atoms.push({ ...first, sourceQuote: "A sentence the reader joined incorrectly." });
    output.links.push({ label: "Project", url: "https://projects.example.com" });
    const { result, calls, stored } = await recover(
      output,
      [SAMPLE_RESUME, ...extra, "projects.example.com"].join("\n"),
    );
    expect(result).toMatchObject({ kind: "imported", skippedDetails: 2 });
    expect(calls).toHaveLength(1);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.original).toEqual(original);
    expect(stored[0]?.extract.atoms).toEqual(output.atoms.slice(0, 9));
    expect(stored[0]?.extract.links).toEqual(sampleExtract().links);
  });

  it("keeps only a verified quote when a work example has multiple unsupported details", async () => {
    const output = sampleExtract();
    const first = output.atoms[0];
    if (!first) throw new Error("fixture");
    Object.assign(first, {
      what: "Saved 500 hours",
      how: ["Unsupported"],
      impact: "Raised revenue 10%",
      startMonth: "1990",
    });
    const { result, stored } = await recover(output);
    expect(result).toMatchObject({ kind: "imported", skippedDetails: 1 });
    expect(stored[0]?.extract.atoms[0]).toEqual({
      ...first,
      what: first.sourceQuote,
      how: [],
      impact: null,
      startMonth: null,
    });
    expect(first.what).toBe("Saved 500 hours");
  });

  it("never assigns experience to an ambiguous role or keeps rejected qualifications", async () => {
    const output = sampleExtract();
    const first = output.roles[0];
    if (!first) throw new Error("fixture");
    output.roles.push({ ...first });
    output.education.push({
      school: "Invented",
      field: null,
      degree: null,
      startMonth: null,
      endMonth: null,
    });
    output.certifications.push({ name: "Invented", issuer: null, issuedMonth: null });
    output.skills.push("Invented");
    const { result, stored } = await recover(output);
    expect(result).toMatchObject({ kind: "imported", skippedDetails: 7 });
    expect(stored[0]?.extract.roles).toEqual([output.roles[1]]);
    expect(stored[0]?.extract.atoms.map((a) => a.roleKey)).toEqual([null, null, "r2"]);
    expect(JSON.stringify(stored)).not.toContain("Invented");
  });

  it.each([
    ["-5%", "5%"],
    ["1.5 million", "5 million"],
    ["1,200 visitors", "200 visitors"],
  ])("never turns part of %s into its own claim", async (source, fragment) => {
    const output = sampleExtract();
    const first = output.atoms[0];
    if (!first) throw new Error("fixture");
    first.sourceQuote = fragment;
    const { stored } = await recover(output, `${SAMPLE_RESUME}\n${source}`);
    expect(stored[0]?.extract.atoms).toEqual(output.atoms.slice(1));
  });

  it("keeps the active profile when only links and skills survive", async () => {
    const output = sampleExtract();
    output.roles = [];
    output.atoms = [];
    output.education = [];
    output.certifications = [];
    output.skills.push("Unverified");
    const { result, stored } = await recover(output);
    expect(result.kind).toBe("rejected");
    expect(stored).toEqual([]);
  });

  it("preserves an exact classroom example without requiring a job title or bullet marker", async () => {
    const output = sampleExtract();
    const first = output.atoms[0];
    if (!first) throw new Error("fixture");
    const text = "Organized reading groups for\n   multilingual students.";
    const sourceQuote = "Organized reading groups for multilingual students.";
    output.atoms = [{ ...first, roleKey: null, sourceQuote, what: "Organized 50 groups" }];
    const { stored } = await recover(output, text);
    expect(stored[0]?.extract.atoms).toMatchObject([
      { sourceQuote, what: sourceQuote, how: [], impact: null, roleKey: null },
    ]);
  });
});

it("keeps missed skills verbatim from an explicit skills list after validation", async () => {
  const output = sampleExtract();
  const { gateway } = gatewayAnswering({ kind: "Ok", output, record });
  const store = storeSpy();
  const text =
    SAMPLE_RESUME +
    "\nTechnical Skills: NodeJS, K8s, PostgreSQL, C++\nLooking for a job using Python and Terraform.";
  const result = await importResume(
    { gateway, route, currentHash: store.currentHash, store: store.store },
    { candidateId, fileName: "resume.pdf", text },
  );
  expect(result.kind).toBe("imported");
  expect(store.stored[0]?.extract.skills).toEqual([...output.skills, "NodeJS", "K8s", "C++"]);
});
