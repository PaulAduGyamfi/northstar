import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import InboxPage from "../app/inbox/page";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "x".repeat(43) }) }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {} }),
  usePathname: () => "/inbox",
}));
afterEach(() => vi.unstubAllGlobals());

it("keeps sender warnings visible and puts application provenance inside details", async () => {
  const thread = {
    gmailThreadId: "aa01",
    gmailUrl: "https://mail.google.com/mail/u/0/#all/aa01",
    messages: 1,
    lastReceivedAt: "2026-11-25T12:00:00Z",
    step: "tag",
    vouchedBy: null,
    kind: "info_other",
    subject: "Private subject",
  };
  const application = {
    applicationId: "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01",
    jobTitle: "Editor",
    company: "Example Studio",
    status: "in_process",
    startedBy: "northstar",
    submittedVia: "approved",
    threads: [thread],
  };
  vi.stubGlobal("fetch", async (input: string) => {
    const path = new URL(input).pathname;
    if (path === "/inbox") return Response.json({ applications: [application], queued: [] });
    if (path === "/system/health") return Response.json({ overall: "healthy", subsystems: [] });
    if (path.startsWith("/settings/google")) {
      return Response.json({
        status: "connected",
        connectedAt: null,
        canConnect: true,
        waiting: { plans: 0, replies: 0 },
      });
    }
    return Response.json({ items: [] });
  });
  const html = renderToStaticMarkup(await InboxPage());
  expect(html).toContain("Gmail connected");
  expect(html).toContain("Open in Gmail");
  expect(html).toContain("Interview stage · 1 message");
  expect(html).not.toMatch(/Not scored yet|Private subject|Other news about it/);
  const [main, details] = html.split("<summary>Show details</summary>");
  expect(main).toContain("confirm who sent it");
  expect(main).not.toContain("Started by Northstar");
  expect(details?.split("</details>")[0]).toContain("Started by Northstar · you approved");
});
