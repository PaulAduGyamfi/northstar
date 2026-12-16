import type { Upload } from "../driver.js";
import type { DriverRoute } from "./driver.js";

type Request = ReturnType<DriverRoute["request"]>;
const FIELDS =
  "https://boards.greenhouse.io/uncacheable_attributes/presigned_fields?fields%5B%5D=resume&fields%5B%5D=cover_letter";
const STORE = "https://grnhse-prod-jben-us-east-1.s3.amazonaws.com/";

// Chromium's FormData for this embed has scalar signing fields followed by
// exactly one file. Only decode the short envelope, never the binary payload.
const SCALARS = [
  "utf8",
  "x-amz-server-side-encryption",
  "success_action_status",
  "policy",
  "x-amz-credential",
  "x-amz-algorithm",
  "x-amz-date",
  "x-amz-signature",
  "key",
  "authenticity_token",
  "Content-Type",
];
function attachmentUrl(request: Request, upload: Upload): string | null {
  const type = request.headers?.()["content-type"];
  const boundary = type?.match(/^multipart\/form-data; boundary=([a-zA-Z0-9_-]{1,70})$/)?.[1];
  const body = request.postDataBuffer?.();
  if (
    !boundary ||
    !body ||
    !upload.bytes.length ||
    !upload.fileName ||
    /["/\\\p{Cc}]/u.test(upload.fileName)
  )
    return null;
  const end = Buffer.from(`\r\n--${boundary}--\r\n`);
  const start = body.length - end.length - upload.bytes.length;
  if (start <= 0 || start > 65536 || !body.subarray(-end.length).equals(end)) return null;
  const payload = body.subarray(start, -end.length);
  if (!payload.equals(upload.bytes) || payload.includes(`\r\n--${boundary}`)) return null;

  const parts = body.toString("utf8", 0, start).split(`--${boundary}\r\n`);
  if (parts.shift() !== "") return null;
  const file = parts.pop();
  const disposition = `Content-Disposition: form-data; name="file"; filename="${upload.fileName}"\r\n`;
  if (
    !file?.startsWith(disposition) ||
    !/^Content-Type: [\w.+-]+\/[\w.+-]+\r\n\r\n$/.test(file.slice(disposition.length))
  )
    return null;
  let key = "";
  const remaining = new Set(SCALARS);
  for (const part of parts) {
    const name = /^Content-Disposition: form-data; name="([\w-]+)"\r\n\r\n[^\r\n]+\r\n$/.exec(
      part,
    )?.[1];
    if (!name || !remaining.delete(name)) return null;
    if (name === "key") key = part.split("\r\n")[2] ?? "";
  }
  return remaining.size === 0 && key ? STORE + key : null;
}

// A response may arrive before the caller starts waiting. A timeout closes
// the slot too, so a delayed XHR can't use an abandoned approval.
function receipt() {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  let claimed = false;
  return {
    accept(request: Request) {
      if (claimed || !request.response) return false;
      claimed = true;
      void request
        .response()
        .then((r) => resolve(!!r && r.status() >= 200 && r.status() < 300))
        .catch(() => resolve(false));
      return true;
    },
    async wait(ms: number) {
      const timer = setTimeout(() => {
        claimed = true;
        resolve(false);
      }, ms);
      try {
        return await promise;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function greenhouseUploads() {
  const signing = receipt();
  const attached = new Map<string, { url: string; name: string }>();
  let current: { upload: Upload; sent: ReturnType<typeof receipt>; url?: string } | undefined;
  return {
    observe(request: Request, main: unknown): void {
      if (
        request.method() === "GET" &&
        request.url() === FIELDS &&
        !request.isNavigationRequest() &&
        request.frame() === main
      )
        signing.accept(request);
    },
    ready: () => signing.wait(5000),
    begin(upload: Upload): void {
      if (current) throw new Error("another attachment is pending");
      current = { upload, sent: receipt() };
    },
    allow(request: Request, main: unknown): boolean {
      if (
        !current ||
        current.url ||
        request.method() !== "POST" ||
        request.url() !== STORE ||
        request.isNavigationRequest() ||
        request.frame() !== main
      )
        return false;
      const url = attachmentUrl(request, current.upload);
      if (
        !url ||
        [...attached.values()].some((file) => file.url === url) ||
        !current.sent.accept(request)
      )
        return false;
      current.url = url;
      return true;
    },
    async completed(): Promise<boolean> {
      if (!current) return false;
      const pending = current;
      const ok = await pending.sent.wait(10000);
      if (pending === current) current = undefined;
      if (!ok || !pending.url) return false;
      attached.set(pending.upload.field, { url: pending.url, name: pending.upload.fileName });
      return true;
    },
    // A successful upload alone doesn't attach the document. The form's
    // JSON must actually reference that file when it sends the application.
    referencedBy(request: Request): boolean {
      if (current) return false;
      if (attached.size === 0) return true;
      try {
        const body = request.postDataBuffer?.();
        if (!body || body.length > 2_000_000) return false;
        const application = JSON.parse(body.toString("utf8"))?.job_application;
        for (const [field, { url, name }] of attached) {
          if (
            application?.[`${field}_url`] !== url ||
            application?.[`${field}_url_filename`] !== name
          )
            return false;
        }
        return true;
      } catch {
        return false;
      }
    },
  };
}
