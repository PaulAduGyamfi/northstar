import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type ReadNotes, readGenericPage } from "./generic-read.js";
import { fakeWorld } from "./test/fakes.js";

// The read's reason on its span (NS-461): a fixed code only, and only for a read that isn't a
// form. Its own file, so the reader's other tests keep their setup as it was.
const candidateId = CandidateId.parse(randomUUID());
const URL = "https://careers.example.com/jobs/42";

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});
afterAll(() => {
  trace.disable();
});
beforeEach(() => {
  exporter.reset();
});

const readSpan = () =>
  exporter.getFinishedSpans().find((s) => s.name === "apply.generic_read")?.attributes;

describe("the read's reason on its span (NS-461)", () => {
  it("puts the reader's code on the span as read_why", async () => {
    const world = fakeWorld({
      genericOpen: async () => ({ kind: "page", url: "https://careers.example.com/secret?x=1" }),
      genericPageProblem: async () => "no_application",
    });
    await readGenericPage(world.ports, { candidateId, applyUrl: URL });
    expect(readSpan()).toEqual({
      "northstar.apply.read": "not_a_form",
      "northstar.apply.read_why": "no_application",
    });
  });

  it("clears an earlier reason when the same notes go to a later read", async () => {
    const notes: ReadNotes = { why: "no_form" };
    const read = await readGenericPage(fakeWorld({}).ports, { candidateId, applyUrl: URL }, notes);
    expect([read, notes.why]).toEqual([{ kind: "off", what: "browser" }, undefined]);
  });
});
