// What `pnpm start` shows from the three apps it runs (NS-295 slice 2): each line labelled with
// the app's plain name, and the noise left out. Plain code, tested on its own.

// The three apps, by the name each line is labelled with.
export type ServiceName = "server" | "app" | "worker";

// Next.js's start-up banner: its own address (127.0.0.1) would mislead, since sign-in works only
// at northstar.localhost, which the launcher prints itself.
const WEB_BANNER = [/^▲ /, /^- (Local|Network):/, /^✓ (Starting|Ready)/];

// One output line of a service to the line to print, or null to leave it out. Structured JSON
// lines are kept only at warn or error, as their message (and reason, which names a setting at
// most: the apps never log a value); info lines ("api listening", heartbeats) are dropped.
export function shownLine(service: ServiceName, line: string): string | null {
  const text = line.trimEnd();
  if (text.trim() === "") return null;
  if (text.startsWith("{")) {
    const parsed = parseJson(text);
    if (parsed !== null) {
      if (parsed.level !== "warn" && parsed.level !== "error") return null;
      const msg = typeof parsed.msg === "string" ? parsed.msg : "a problem";
      const reason = typeof parsed.reason === "string" ? `: ${parsed.reason}` : "";
      return `[${service}] ${msg}${reason}`;
    }
  }
  if (service === "app" && WEB_BANNER.some((p) => p.test(text.trim()))) return null;
  return `[${service}] ${text}`;
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// Splits a stream's chunks into whole lines; the last, unfinished line waits for the next chunk.
export function lineSplitter(onLine: (line: string) => void): {
  push: (chunk: string) => void;
  end: () => void;
} {
  let rest = "";
  return {
    push: (chunk) => {
      const parts = (rest + chunk).split("\n");
      rest = parts.pop() ?? "";
      for (const part of parts) onLine(part);
    },
    end: () => {
      if (rest !== "") onLine(rest);
      rest = "";
    },
  };
}
