import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HeadlineCard } from "../app/settings/thesis/headline-card";
import { HEADLINE_NOTE, HEADLINE_STALE, ThesisBody } from "./thesis-settings";

// "Your LinkedIn headline" (NS-231): the saved summary word for word, copied by Paul himself.
const SUMMARY = "Backend engineer who cut payment latency by 80%.";

describe("HeadlineCard", () => {
  it("shows a ready headline word for word with a Copy button and says nothing goes to LinkedIn", () => {
    const html = renderToStaticMarkup(
      <HeadlineCard headline={{ status: "ready", text: SUMMARY }} />,
    );
    expect(html).toContain(SUMMARY);
    expect(html).toContain(">Copy</button>");
    expect(html).toContain(HEADLINE_NOTE.replace("Northstar's", "Northstar&#x27;s"));
  });

  it("shows a stale headline's reason and no Copy button", () => {
    const html = renderToStaticMarkup(<HeadlineCard headline={{ status: "stale" }} />);
    expect(html).toContain(HEADLINE_STALE.replace("can't", "can&#x27;t"));
    expect(html).not.toContain("<button");
  });
});

describe("ThesisBody", () => {
  it("refuses a headline in a shape the page doesn't know", () => {
    const body = { hasResume: true, lines: [], current: null };
    expect(ThesisBody.safeParse({ ...body, headline: null }).success).toBe(true);
    expect(ThesisBody.safeParse({ ...body, headline: { status: "ready" } }).success).toBe(false);
  });
});
