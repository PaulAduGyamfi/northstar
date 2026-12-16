import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import ActivityPage from "../app/page";
import { ResumeUploadProvider } from "./resume-background";
import { SetupBody, type SetupView, todaySetup } from "./setup";
import {
  activitySetup,
  firstStep,
  hasQuestions,
  missingSteps,
  nextStep,
  PROFILE_STEPS,
} from "./setup-flow";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "x".repeat(43) }) }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), usePathname: () => "/" }));

const complete = Object.fromEntries(
  Object.keys(SetupBody.shape).map((key) => [key, true]),
) as SetupView;

const fresh = {
  ...complete,
  resume: false,
  contact: false,
  preferences: false,
  factualAnswers: false,
  address: false,
};

afterEach(() => vi.unstubAllGlobals());

async function render(facts: SetupView, manual = false, returning = false) {
  const item = {
    applicationId: "example",
    status: "queued",
    jobTitle: "Example",
    company: "Example",
    ats: null,
    fitScore: null,
    fitBand: null,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
    progress: { step: "needs_you", needs: { no_choice_answer: 3 } },
  };
  vi.stubGlobal("fetch", async (input: string) => {
    const path = new URL(input).pathname;
    if (path === "/me") return Response.json({ user: "paul" });
    if (path === "/setup") return Response.json(facts);
    if (path === "/applications") return Response.json({ items: returning ? [item] : [] });
    return new Response(null, { status: 503 });
  });
  const page = await ActivityPage({ searchParams: Promise.resolve(manual ? { setup: "1" } : {}) });
  return renderToStaticMarkup(<ResumeUploadProvider>{page}</ResumeUploadProvider>);
}

describe("Activity profile setup", () => {
  it("opens only for new users with missing basics unless requested", () => {
    expect(firstStep(fresh, false, false, false)).toBe("resume");
    expect(firstStep(fresh, false, true, false)).toBeNull();
    expect(firstStep(fresh, false, false, true)).toBeNull();
    expect(firstStep(fresh, true, true, true)).toBe("resume");
    expect(firstStep(complete, false, false, false)).toBeNull();
    expect(firstStep(complete, true, false, false)).toBe("summary");
  });

  it("allows manual entry and skips without treating a missing fact as confirmed", () => {
    expect(nextStep(fresh, ["resume"])).toBe("contact");
    expect(nextStep({ ...fresh, contact: true }, ["resume"])).toBe("preferences");
    expect(nextStep(fresh, PROFILE_STEPS)).toBe("story");
    expect(missingSteps(fresh)).toEqual(PROFILE_STEPS);
    expect(firstStep({ ...complete, address: false, preferences: false }, true, true, true)).toBe(
      "preferences",
    );
    expect(missingSteps({ ...complete, address: false })).toEqual([]);
  });

  it("retains operational steps and makes postal details optional", () => {
    const setup = todaySetup({
      kind: "ok",
      body: { ...fresh, claudeKey: false, sendingUnpaused: false },
    });
    const visible = activitySetup(setup, true);
    expect(visible.kind === "read" && visible.left.map((i) => i.key)).toEqual([
      "claudeKey",
      "sendingUnpaused",
    ]);
    expect(visible.kind === "read" && visible.optional.map((i) => i.key)).toEqual(["address"]);
    const error = todaySetup({ kind: "unreachable" });
    expect(activitySetup(error, true)).toBe(error);
  });

  it("distinguishes question prompts from other pending work", () => {
    expect(hasQuestions({ step: "needs_you", needs: { no_choice_answer: 1 } })).toBe(true);
    expect(hasQuestions({ step: "needs_you", needs: { inputs_changed: 1 } })).toBe(false);
    expect(hasQuestions({ step: "needs_you", needs: { no_setting: 0 } })).toBe(false);
    expect(hasQuestions({ step: "filling", needs: { no_setting: 1 } })).toBe(false);
  });

  it("offers real import and manual start in Activity without duplicate setup links", async () => {
    const html = await render(fresh);
    expect(html).toContain("Start with your resume");
    expect(html).toContain("sends the text to Claude");
    expect(html).toContain('type="file"');
    expect(html).toContain("Start manually");
    expect(html).toContain("Finish later");
    expect(html).not.toContain("Finish setting up");
    expect(html).not.toContain("Base resumes by role");
  });

  it("takes returning users straight to pending questions and keeps the guide one action away", async () => {
    const html = await render(fresh, false, true);
    expect(html).toContain('href="/pipeline?view=list&amp;lane=needs#common"');
    expect(html).toContain('href="/?setup=1"');
    expect(html).toContain('href="/settings/profile"');
    expect(html).not.toContain('type="file"');
  });

  it("opens on the next saved gap, never exposing blank fields before reading the profile", async () => {
    const html = await render({ ...fresh, resume: true }, true, true);
    expect(html).toContain("How can employers reach you?");
    expect(html).toContain("Checking your saved details");
    expect(html).not.toContain('id="contact-email"');
    expect(html).not.toContain('type="file"');
    expect(await render({ ...complete, address: false }, true)).toContain(
      "Your profile basics are ready",
    );
  });
});
