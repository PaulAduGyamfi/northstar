import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { WaitingWrites } from "./waiting-writes";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

it("offers the write grant directly on the right screen without a disconnect action", () => {
  const writes = {
    kind: "ok" as const,
    body: {
      status: "broken" as const,
      connectedAt: null,
      canConnect: true,
      waiting: { replies: 1, plans: 0 },
    },
  };
  const render = (context: "mail" | "calendar") =>
    renderToStaticMarkup(
      <WaitingWrites
        context={context}
        writes={writes}
        loops={{ kind: "unreachable" }}
        health={{ kind: "unreachable" }}
      />,
    );
  expect(render("mail")).toContain("Allow it again");
  expect(render("mail")).not.toContain("Disconnect");
  expect(render("calendar")).toBe("");
});
