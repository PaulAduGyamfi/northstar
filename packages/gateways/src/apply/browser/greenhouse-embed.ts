import { embeddedGreenhouseJob } from "@northstar/domain";
import { greenhouse } from "../adapters/greenhouse.js";
import type { DriverRoute } from "./driver.js";
import { greenhouseUploads } from "./greenhouse-uploads.js";

// Keep the provider's own verification frame functional. This never reads
// its contents or interacts with a challenge. Visible challenges hand off.
function verificationFrame(request: ReturnType<DriverRoute["request"]>, main: unknown): boolean {
  if (request.frame() === main) return false;
  const frame = request.frame() as { url?: () => string } | null;
  const provider = /^https:\/\/www\.recaptcha\.net\/recaptcha\/enterprise\//;
  return (
    provider.test(request.url()) &&
    (request.isNavigationRequest()
      ? request.method() === "GET"
      : request.method() === "POST" && provider.test(frame?.url?.() ?? ""))
  );
}

// The company page redirects away from the board. Open the official form
// directly. All three URLs come from the Gate's posting, never page scripts.
export function greenhouseEmbed(approved: string) {
  const job = embeddedGreenhouseJob(approved);
  if (!job) return null;
  const params = new URLSearchParams({ for: job.board, token: job.postingId });
  const base = "https://job-boards.greenhouse.io/embed/job_app";
  const form = `${base}?${params}`;
  const confirmation = `${base}/confirmation?${params}`;
  const destination = `https://boards.greenhouse.io/embed/${job.board}/jobs/${job.postingId}`;
  const uploads = greenhouseUploads();
  let armed = false;
  let accepted: Promise<boolean> | undefined;
  return {
    form,
    uploads,
    arm(before: string) {
      if (armed || greenhouse.isConfirmation({ url: confirmation, visibleText: before }))
        throw new Error("application already contains receipt text");
      armed = true;
    },
    // Only the application script can send the form. Never allow its native
    // GET fallback (answers in the URL), a second send or another job.
    allow(request: ReturnType<DriverRoute["request"]>, main: unknown): boolean {
      const url = request.url();
      const method = request.method();
      if (method === "GET" || method === "HEAD") {
        if (!armed) uploads.observe(request, main);
        if (!request.isNavigationRequest()) return true;
        if (request.frame() !== main) return !armed || verificationFrame(request, main);
        return armed ? !!accepted && url === confirmation : url === form;
      }
      if (!accepted && verificationFrame(request, main)) return true;
      if (!armed) return uploads.allow(request, main);
      if (
        accepted ||
        method !== "POST" ||
        url !== destination ||
        request.isNavigationRequest() ||
        request.frame() !== main ||
        !request.response ||
        !uploads.referencedBy(request)
      )
        return false;
      accepted = request
        .response()
        .then((res) => !!res && res.status() >= 200 && res.status() < 300)
        .catch(() => false);
      return true;
    },
    async confirmed(url: string): Promise<boolean> {
      return url === confirmation && !!accepted && (await accepted);
    },
  };
}
