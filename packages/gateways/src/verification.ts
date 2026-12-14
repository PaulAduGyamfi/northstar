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
  | { action: "click"; ticket: string; x: number; y: number };
type Snapshot =
  | { digits?: number; verify: (code: string) => Promise<boolean> }
  | { image: string; click: (x: number, y: number) => Promise<boolean> };
type Info = { kind: "captcha" | "code"; applicationId: string; expiresAt: number };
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
  async function handle(raw: string) {
    if (!live()) return null;
    if (raw === "info") return info;
    if (busy) return null;
    const { owner, action, ticket, x, y, code } = JSON.parse(raw);
    if (typeof owner !== "string" || !/^[a-f0-9]{64}$/.test(owner)) return null;
    busy = true;
    try {
      if (action === "click" || action === "code") {
        const grant = tickets.get(ticket);
        if (!grant || grant.owner !== owner || grant.until <= Date.now()) return null;
        tickets.clear();
        if (action === "click" && "click" in grant.shot && fraction(x) && fraction(y))
          return { clicked: await grant.shot.click(x, y) };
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
      const shot = await capture();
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
          const ack = value && ("clicked" in value || "entered" in value);
          socket.end(JSON.stringify(live() || ack ? value : null));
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
