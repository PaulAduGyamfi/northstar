import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import MyProfile from "../app/settings/profile/page";
import { SetupBody } from "./setup";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "s".repeat(43) }) }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {} }),
  usePathname: () => "/settings/profile",
}));
afterEach(() => vi.unstubAllGlobals());

it("links to saved details and setup, showing an actual story count and missing essentials", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    switch (new URL(url).pathname) {
      case "/system/health":
        return Response.json({ overall: "healthy", subsystems: [] });
      case "/setup":
        return Response.json(
          Object.fromEntries(Object.keys(SetupBody.shape).map((k) => [k, k !== "factualAnswers"])),
        );
      case "/profile/interview":
        return Response.json({
          atom: null,
          interviewId: null,
          questions: [],
          followUps: null,
          draft: null,
          stories: [{ title: "Test story", competencies: [] }],
        });
      default:
        return new Response(null, { status: 503 });
    }
  });
  const page = renderToStaticMarkup(await MyProfile());
  for (const path of [
    "contact",
    "resume",
    "jobs",
    "answers",
    "stories",
    "voice",
    "profile/grade",
  ]) {
    expect(page).toContain(`href="/settings/${path}"`);
  }
  expect(page).toContain('href="/?setup=1#profile-setup"');
  expect(page).toContain("1 saved story");
  expect(page).toContain("Finish setup");
  expect(page).toContain("Not known right now");
  expect(page).not.toContain("Test story");
});
it("never shows blank defaults when the service cannot be reached", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  expect(renderToStaticMarkup(await MyProfile())).not.toContain("Finish setup");
});
