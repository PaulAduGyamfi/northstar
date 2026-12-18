// Local IPC between the signed-in API and the worker holding an approved submission.
// Only socket names touch disk. Never expose a browser endpoint or accept a URL.
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readdir } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
async function directory(candidate: string) {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error("Local verification unavailable");
  const dir = join(
    tmpdir(),
    `ns-${uid}-${createHash("sha256").update(candidate).digest("hex").slice(0, 20)}`,
  );
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o077) !== 0)
    throw new Error("Unsafe verification directory");
  return dir;
}
export type VerificationAction =
  | { action: "code"; ticket: string; code: string }
  | { action: "view" }
  | { action: "click"; ticket: string; x: number; y: number; refresh?: true };
// A replacement picture means the pixel check stopped us BEFORE any browser input.
export type Puzzle = { image: string; click: (x: number, y: number) => Promise<boolean | Puzzle> };
type Snapshot = { digits?: number; verify: (code: string) => Promise<boolean> } | Puzzle;
type Info = {
  kind: "captcha" | "code";
  applicationId: string;
  expiresAt: number;
  // The job site that is asking, named to the person.
  site?: "Ashby" | "Lever";
};
const fraction = (n: unknown): n is number => typeof n === "number" && n >= 0 && n < 1;

export async function offerVerification(
  candidate: string,
  info: Info,
  capture: () => Promise<Snapshot | null>,
) {
  const dir = await directory(candidate);
  let active = true;
  let busy = false;
  const tickets = new Map<string, { owner: string; until: number; shot: Snapshot }>();
  const live = () => active && Date.now() < info.expiresAt;
  function issue(owner: string, shot: Snapshot | null) {
    if (!shot || !live() || ("image" in shot && shot.image.length > 1_500_000)) return null;
    for (const [key, value] of tickets)
      if (value.until <= Date.now() || value.owner === owner) tickets.delete(key);
    if (tickets.size >= 8) return null;
    const key = randomUUID();
    tickets.set(key, {
      owner,
      until: "verify" in shot ? info.expiresAt : Date.now() + 15000,
      shot,
    });
    return "image" in shot
      ? { ticket: key, image: shot.image }
      : { ticket: key, kind: "code", digits: shot.digits };
  }
  async function handle(raw: string) {
    if (!live()) return null;
    if (raw === "info") return info;
    if (busy) return null;
    const { owner, action, ticket, x, y, code, refresh } = JSON.parse(raw);
    if (typeof owner !== "string" || !/^[a-f0-9]{64}$/.test(owner)) return null;
    busy = true;
    try {
      if (action === "click" || action === "code") {
        const grant = tickets.get(ticket);
        if (!grant || grant.owner !== owner || grant.until <= Date.now()) return null;
        tickets.clear();
        if (action === "click" && "click" in grant.shot && fraction(x) && fraction(y)) {
          const start = performance.now();
          const outcome = await grant.shot.click(x, y);
          const clicked = outcome === true;
          if (refresh !== true || !live() || outcome === false) return { clicked };
          // Leave room for the 1.8s screenshot within the 4s socket deadline.
          // After a slow click acknowledge first and let the client read separately.
          if (clicked && performance.now() - start >= 1800) return { clicked };
          // Hold the same lock until the next view has its ticket. A failed
          // read must never turn an acknowledged click into a second click.
          const next = issue(owner, clicked ? await capture().catch(() => null) : outcome);
          if (!next || !("image" in next)) return { clicked };
          return clicked ? { clicked, next } : { clicked, changed: true, next };
        }
        if (
          action === "code" &&
          "verify" in grant.shot &&
          typeof code === "string" &&
          /^[0-9]{4,8}$/.test(code)
        )
          return { entered: await grant.shot.verify(code) };
        return null;
      }
      if (action !== "view") return null;
      return issue(owner, await capture());
    } finally {
      busy = false;
    }
  }
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    let raw = "";
    socket.setEncoding("utf8").on("data", (part) => {
      raw += part;
      if (raw.length > 512) return socket.destroy();
      if (!raw.endsWith("\n")) return;
      socket.pause();
      void handle(raw.trim())
        .then((value) => {
          // A successful action can close the dialog before Playwright returns.
          // Acknowledge that action, but never serve a closed view or ticket.
          if (live()) socket.end(JSON.stringify(value));
          else if (value && "clicked" in value)
            socket.end(JSON.stringify({ clicked: value.clicked }));
          else socket.end(JSON.stringify(value && "entered" in value ? value : null));
        })
        .catch(() => socket.destroy());
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(join(dir, randomUUID()), resolve);
  });
  function close() {
    if (!active) return;
    active = false;
    tickets.clear();
    clearTimeout(timer);
    server.close();
  }
  const timer = setTimeout(close, Math.max(0, info.expiresAt - Date.now()));
  return close;
}

async function request(dir: string, id: string, raw: string): Promise<unknown> {
  if (!uuid.test(id)) return null;
  return new Promise((resolve) => {
    const socket = createConnection(join(dir, id));
    const timer = setTimeout(() => socket.destroy(), 4000);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      clearTimeout(timer);
      resolve(null);
    });
    socket.on("connect", () => socket.write(`${raw}\n`));
    let data = "";
    socket.setEncoding("utf8").on("data", (part) => {
      data += part;
      if (data.length > 1600000) socket.destroy();
    });
    socket.on("end", () => {
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve(null);
      }
    });
  });
}
export async function listVerifications(candidate: string) {
  const dir = await directory(candidate);
  const names = (await readdir(dir)).filter((name) => uuid.test(name));
  const items = await Promise.all(
    names.map(async (id) => {
      const info = await request(dir, id, "info");
      return info && typeof info === "object" ? [{ id, ...info }] : [];
    }),
  );
  return items.flat();
}
export async function verificationAction(
  candidate: string,
  id: string,
  session: string,
  action: VerificationAction,
) {
  const owner = createHash("sha256").update(session).digest("hex");
  return request(await directory(candidate), id, JSON.stringify({ ...action, owner }));
}
