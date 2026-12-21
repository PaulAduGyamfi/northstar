// What `pnpm start` shows from the three apps it runs (NS-295 slice 2): each line labelled with
// the app's plain name, and the noise left out. Plain code, tested on its own.

// The three apps, by the name each line is labelled with.
export type ServiceName = "server" | "app" | "worker";

// A setting's name at the start of a config error ("NORTHSTAR_SIGNIN_KEY_SHA256: required").
const SETTING = /^[A-Z][A-Z0-9_]{2,}\b/;

// Next.js's start-up banner: its own address (127.0.0.1) would mislead, since sign-in works only
// at northstar.localhost, which the launcher prints itself.
const WEB_BANNER = [/^▲ /, /^- (Local|Network):/, /^✓ (Starting|Ready|Running next\.config)/];

// Node's notice about a library's own code, and its hint: nothing for Paul to do.
const DEPRECATION = [/^\(node:\d+\) \[DEP\d+\] DeprecationWarning:/, /^\(Use `node --trace-/];

// Next.js's report that the server didn't answer a request it passed on.
const NO_SERVER = /^(Failed to proxy \S+ )?Error: connect ECONNREFUSED\b/;
const NO_SERVER_WORDS = "[app] the server didn't answer (normal while Northstar starts)";

// The same problem is said at most once in this long; the next one says how many were left out.
export const REPEAT_MS = 60 * 60_000;

// What Northstar saw of a job site's answer to the one press, from the Apply Gateway's own codes
// (NS-553). Never proof either way (ADR-0059, ADR-0088): a form can leave after the watching ends,
// and a success still needs the receipt or its email. So each line ends with the same caution.
const CHECK_FIRST = "not proof: look for a receipt or email before applying again";
const ASHBY_ANSWERS: Record<string, string> = {
  application_blocked: "Ashby refused the application",
  graphql_error: "Ashby answered with an error",
  api_error: "Ashby answered with an error",
  form_returned: "Ashby sent the form back",
  success_reported: "Ashby reported success",
};
const UNREAD = "Ashby's answer couldn't be read";

// Greenhouse's emailed security code: what the page showed after the press and how the wait for
// the email ended, from the gateway's fixed codes. Anything off these lists reads as "unread".
const CODE_WAITS: Record<string, string> = {
  verified: "the code email came and was read",
  late: "no usable code email came in time",
  needs_human: "the code email couldn't be read safely",
  unavailable: "your mail couldn't be read",
  resend: "no code email came",
  closed: "the wait had already ended",
};
const CODE_WHYS = ["ambiguous_content", "message_too_large", "no_email", "held_back"];
// What a mail watch that found nothing saw: counts and the catcher's own status words.
const JUDGED = ["not_verification", "ambiguous_window", "no_code_or_link"];
function watchAnswer(line: Record<string, unknown>): string {
  const judged = typeof line.judged === "object" && line.judged !== null ? line.judged : {};
  const how = JUDGED.map((k) => [k, Number((judged as Record<string, unknown>)[k])] as const)
    .filter(([, n]) => Number.isInteger(n) && n > 0)
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");
  const error =
    typeof line.lastError === "string" && /^[A-Za-z]{1,40}$/.test(line.lastError)
      ? `, last error ${line.lastError}`
      : "";
  const n = (v: unknown) => (Number.isInteger(Number(v)) ? Number(v) : 0);
  return `Mail watch: ${n(line.readsOk)} reads worked, ${n(line.offered)} emails looked at${how === "" ? "" : ` (${how})`}${error}`;
}

function codeAnswer(line: Record<string, unknown>): string | null {
  if (line.msg === "Verification mail watch") return watchAnswer(line);
  if (line.msg === "Greenhouse code wait") {
    if (line.window !== "opened") return "Greenhouse code: your mail couldn't be watched";
    const why = CODE_WHYS.includes(String(line.reason)) ? ` (${String(line.reason)})` : "";
    return `Greenhouse code: ${CODE_WAITS[String(line.wait)] ?? "unread"}${why}`;
  }
  if (line.msg === "Form stop") {
    const cause = typeof line.cause === "string" ? line.cause : "";
    // Only a stop known to be before the press says so: after it, the form may have gone out.
    const when =
      line.pressed === false
        ? "The form stopped before Submit was pressed"
        : "The form step stopped after Submit may have been pressed";
    return `${when}: ${/^[A-Za-z0-9 _.,:'?-]{1,120}$/.test(cause) ? cause : "unread"}`;
  }
  if (line.msg !== "Greenhouse code step") return null;
  if (line.pressed === true) return "Greenhouse code: typed, and Submit pressed once more";
  if (line.boxes === 0) return "Greenhouse asked for an emailed code, and none was typed";
  if (line.boxes === -1) return "Greenhouse kept the form without its code step as recorded";
  return "Greenhouse's code boxes weren't empty, so nothing was typed";
}

function siteAnswer(line: Record<string, unknown>): string | null {
  const code = codeAnswer(line);
  if (code !== null) return `${code} (${CHECK_FIRST})`;
  const seen =
    line.msg === "Lever post-click form"
      ? `Lever: Northstar ${line.posted === true ? `let the form go out${leverAnswer(line)}` : `didn't see the form go out${leverCheck(line)}`}`
      : line.msg === "Ashby post-click network"
        ? ashbyAnswer(line)
        : null;
  return seen === null ? null : `${seen} (${CHECK_FIRST})`;
}

// NS-569: why a Lever form stayed, from the line's fixed values; nothing when they are unread.
function leverCheck(line: Record<string, unknown>): string {
  if (Number(line.sendRefused) > 0) return "; Northstar's own guard refused the page's send";
  if (line.checkAnswered === true)
    return "; Lever's own check answered, and the form still didn't go out";
  if (line.checkAnswered !== false) return "";
  return Number(line.checkAsked) > 0
    ? "; Lever's own check was asked and didn't answer"
    : "; Lever's own check was never asked";
}

// NS-575: how Lever answered a form that was sent, from the line's fixed values; nothing when
// they are unread or absent.
function leverAnswer(line: Record<string, unknown>): string {
  if (line.endedOn === "receipt") return "; the page ended on Lever's receipt address";
  if (line.endedOn === "other") return "; the page ended on another address";
  if (line.endedOn !== "form") return "";
  if (line.answer === "same_page" || line.answer === "waiting")
    return "; Lever hadn't answered when Northstar stopped waiting";
  if (line.answer !== "new_page") return "";
  const code = Number(line.status);
  const status = Number.isInteger(code) && code >= 100 && code <= 599 ? ` (status ${code})` : "";
  return `; Lever answered by showing the form again${status}`;
}

function ashbyAnswer(line: Record<string, unknown>): string {
  const requests = Number(line.submitRequests);
  if (requests === 0) return "Ashby: Northstar didn't see an application go out";
  const results = Array.isArray(line.submitResults) ? line.submitResults : [];
  const answered = Array.isArray(line.submitStatuses) && line.submitStatuses.length > 0;
  const words =
    results.length > 0
      ? [...new Set(results.map((r) => ASHBY_ANSWERS[String(r)] ?? UNREAD))]
      : [answered ? UNREAD : "Northstar saw no answer from Ashby"];
  // Equal answers are logged once and one can be missing, so a count can't be matched to them.
  if (requests > 1) words.push(`${requests} requests went out, and an answer may be missing`);
  return words.join("; ");
}

// One output line of a service to the line to print, or null to leave it out. Structured JSON
// lines are kept only at warn or error, as their message. Their reason is the raw error message,
// which a library error can fill with a host, user name or query parameter, so only the setting it
// starts with is shown (the apps' config errors name the setting first, never its value);
// info lines ("api listening", heartbeats) are dropped.
export function shownLine(service: ServiceName, line: string): string | null {
  const text = line.trimEnd();
  if (text.trim() === "") return null;
  if (text.startsWith("{")) {
    const parsed = parseJson(text);
    if (parsed !== null) {
      const answer = service === "worker" ? siteAnswer(parsed) : null;
      if (answer !== null) return `[${service}] ${answer}`;
      if (!isProblem(parsed)) return null;
      const msg = typeof parsed.msg === "string" ? parsed.msg : "a problem";
      const setting =
        typeof parsed.reason === "string" ? SETTING.exec(parsed.reason)?.[0] : undefined;
      const about = setting === undefined ? "" : ` (check the setting ${setting})`;
      return `[${service}] ${msg}${about}`;
    }
  }
  if (service === "app" && WEB_BANNER.some((p) => p.test(text.trim()))) return null;
  if (DEPRECATION.some((p) => p.test(text))) return null;
  return `[${service}] ${text}`;
}

// One service's lines in order (NS-534): `shownLine`, with a repeated problem counted instead of
// printed again, and the web app's "server didn't answer" dump said in one line.
export function serviceLines(
  service: ServiceName,
  now: () => number,
): (line: string) => string | null {
  const said = new Map<string, { at: number; hidden: number }>();
  let inDump = false;
  // The same problem: the same words about the same task, for the same cause.
  const once = (shown: string, about: Record<string, unknown> = {}): string | null => {
    const key = JSON.stringify([shown, about.errorClass, about.reason, about.workflowId]);
    const last = said.get(key);
    if (last !== undefined && now() - last.at < REPEAT_MS) {
      last.hidden += 1;
      return null;
    }
    said.set(key, { at: now(), hidden: 0 });
    return last === undefined || last.hidden === 0
      ? shown
      : `${shown} (and ${last.hidden} more since it was last shown)`;
  };
  return (line) => {
    if (service === "app" && NO_SERVER.test(line.trim())) {
      inDump = true;
      return once(NO_SERVER_WORDS);
    }
    if (inDump) {
      // The dump under it is indented and closed by a brace; any other line is shown as usual.
      if (/^\s+\S/.test(line)) return null;
      inDump = false;
      if (line.trimEnd() === "}") return null;
    }
    const shown = shownLine(service, line);
    // Only a structured line is a whole problem; a plain one may be part of a longer message.
    const problem = line.startsWith("{") ? parseJson(line) : null;
    // A site's answer is about one send, so the same answer to the next one is never a repeat.
    return shown !== null && problem !== null && isProblem(problem) ? once(shown, problem) : shown;
  };
}

const isProblem = (line: Record<string, unknown>): boolean =>
  line.level === "warn" || line.level === "error";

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
