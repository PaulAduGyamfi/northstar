import {
  type AiProjectFrame,
  aiProjectResultMessage,
  cleanProjectUrl,
  mergeAiProjectFrames,
  projectRecoveryLink,
  saveProjectSnapshot,
} from "./ai-project.js";
import { type AttachResult, attachFiles, downloadLabel, type FillFile } from "./attach.js";
import { fillByLabel, type LabelFillResult } from "./by-hand.js";
import { captureRequest, captureTab, type Page, resultMessage } from "./capture.js";
import {
  cardsToSend,
  foundWords,
  type JobCard,
  listErrorMessage,
  listMessage,
  listPageAllowed,
  listRequest,
  PROHIBITED_LIST_WORDS,
  readJobCards,
  SAVING_WORDS,
} from "./cards.js";
import { courseTarget, readModules } from "./course-progress.js";
import { currentPage } from "./current-page.js";
import { githubProjectRequest, githubProjectResult } from "./github-project.js";
import { extensionKeys, readSettings as readSavedSettings } from "./key-store.js";
import { type OneClickPorts, runOneClick, type TallyStore } from "./one-click.js";
import {
  markSubmitted,
  nextPage,
  OPEN_FAILED,
  readTally,
  type TallyActionPorts,
  tallyFor,
  tallyLines,
} from "./page-tally.js";
import { type FillResult, fillForm } from "./prefill.js";
import { type PrefillPorts, runPrefill } from "./prefill-run.js";
import { profileTabUrl, readProfileTab, type TabFacts, type TabRefusal } from "./profile-tab.js";
import { profileTabRequest, profileTabResult } from "./profile-tab-send.js";
import {
  isUdemyCourseUrl,
  type UdemySnapshot,
  udemyResultMessage,
  udemySyncRequest,
} from "./udemy.js";

// The popup's "Save to Northstar" button (NS-128). Nothing runs until Paul clicks it; then
// activeTab lets this read the one page he is looking at.

const button = document.getElementById("save") as HTMLButtonElement;
const status = document.getElementById("status") as HTMLParagraphElement;
const show = (message: string) => {
  status.textContent = message;
};

// The key comes from the extension's own store (NS-532), never chrome.storage.local.
const readSettings = () => readSavedSettings(chrome.storage.local, extensionKeys());

async function save(): Promise<void> {
  const checked = await readSettings();
  if (!checked.ok) return show(`${checked.message} Open the extension's options.`);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return show("There is no page to save.");
  let page: Page | null = null;
  try {
    page = await captureTab(tab.id, tab.url);
  } catch {
    // Chrome refuses its own pages and the Web Store; nothing is read there.
  }
  if (page === null) return show("This page can't be saved.");

  const { url, init } = captureRequest(checked.settings, page);
  try {
    const res = await fetch(url, init);
    show(resultMessage(res.status, await res.json().catch(() => null), page.url));
  } catch {
    show(resultMessage(0, null));
  }
}

button.addEventListener("click", () => {
  button.disabled = true;
  show("Saving…");
  void save().finally(() => {
    button.disabled = false;
  });
});

// "Check my profile" (NS-530 slice 7b): only on Paul's click, the open profile tab is read in its
// main frame (three yes/no facts, never its words), then the facts alone go to Northstar.
const profileTabButton = document.getElementById("check-profile-tab") as HTMLButtonElement;
const profileTabStatus = document.getElementById("profile-tab-status") as HTMLParagraphElement;

async function checkProfileTab(): Promise<string> {
  const checked = await readSettings();
  if (!checked.ok) return `${checked.message} Open the extension's options.`;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const source = profileTabUrl(tab?.url);
  if (tab?.id === undefined || !source) return "Open your own profile first.";
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId: tab.id, frameIds: [0] },
    // The extension's own isolated world: the page's scripts can't change what the read sees.
    world: "ISOLATED",
    func: readProfileTab,
    args: [source],
  });
  const facts = injected?.result as TabFacts | TabRefusal | undefined;
  if (facts === "not_own") return "This isn't your own profile. Open yours, then check again.";
  if (!facts || facts === "stop") return "This page couldn't be read. Reload it, then check again.";
  const { url, init } = profileTabRequest(checked.settings, facts);
  try {
    const res = await fetch(url, init);
    return profileTabResult(res.status, await res.json().catch(() => null));
  } catch {
    return profileTabResult(0, null);
  }
}

profileTabButton.addEventListener("click", () => {
  profileTabButton.disabled = true;
  profileTabStatus.textContent = "Checking…";
  void checkProfileTab()
    // Chrome refuses to run the read on some pages; nothing was read or sent then.
    .catch(() => "This page couldn't be read. Reload it, then check again.")
    .then((message) => {
      profileTabStatus.textContent = message;
    })
    .finally(() => {
      profileTabButton.disabled = false;
    });
});

// "Fill this form" (NS-192 slice 4, ADR-0030): the pasted code goes to runPrefill and is cleared
// from the field at once. It lives only in this popup's memory, never in storage or a URL.
const codeInput = document.getElementById("code") as HTMLInputElement;
const fillButton = document.getElementById("fill") as HTMLButtonElement;
const fillStatus = document.getElementById("fill-status") as HTMLParagraphElement;

// The fill's ports, shared by the pasted code and (NS-522) the one-click fill.
const fillPorts: PrefillPorts = {
  settings: readSettings,
  fetch: (url, init) => fetch(url, init),
  activeTab: async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0],
  inject: async (tabId, fills, at) => {
    // The tab's main frame only: an embedded frame never receives Paul's details.
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: fillForm,
      args: [fills, null, at],
    });
    return (injected?.result as FillResult | undefined) ?? null;
  },
  // A site Paul applies to himself (NS-402): fields matched by label, main frame only.
  injectByLabel: async (tabId, entries, at, positions) => {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: fillByLabel,
      args: [entries, at, null, null, positions],
    });
    return (injected?.result as LabelFillResult | undefined) ?? null;
  },
};

fillButton.addEventListener("click", () => {
  const code = codeInput.value;
  codeInput.value = "";
  fillButton.disabled = true;
  fillStatus.textContent = "Filling…";
  void runPrefill(code, fillPorts)
    .then((message) => {
      fillStatus.textContent = message;
    })
    // runPrefill answers every refusal itself; this is the last word if Chrome throws anyway.
    .catch(() => {
      fillStatus.textContent = "Northstar couldn't pre-fill this form.";
    })
    .finally(() => {
      fillButton.disabled = false;
    });
});

// "Fill this application" (NS-522, ADR-0080 option 1): only from this click handler, never from the
// service worker or a content script's message, the tab's address goes once to Northstar, which
// answers the application Paul got ready in the web app if this is its page.
const oneClickButton = document.getElementById("fill-one-click") as HTMLButtonElement;
const oneClickStatus = document.getElementById("one-click-status") as HTMLParagraphElement;

const oneClickDownloads = document.getElementById("one-click-downloads") as HTMLDivElement;

// The one-click ports: the fill's, plus the files' attach (NS-523, ADR-0083), main frame only.
const oneClickPorts: OneClickPorts = {
  ...fillPorts,
  injectFiles: async (tabId, files, at, names) => {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      // The extension's own isolated world: the page's scripts never see the arguments, so a file
      // no input took never reaches the page.
      world: "ISOLATED",
      func: attachFiles,
      args: [files, at, names],
    });
    return (injected?.result as AttachResult | undefined) ?? null;
  },
};

// A button per file the page didn't take: saves it under its own name through a link to the bytes
// in this popup's memory. Nothing is stored; the buttons go when the popup closes. No `downloads`
// permission is needed.
function offerDownloads(files: FillFile[]): void {
  oneClickDownloads.replaceChildren();
  for (const file of files) {
    const button = document.createElement("button");
    button.textContent = downloadLabel(file);
    button.addEventListener("click", () => {
      const binary = atob(file.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([bytes], { type: file.contentType }));
      link.download = file.fileName;
      link.click();
      // Let go once the download has started (Chrome may cancel one whose link is revoked at once).
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    });
    oneClickDownloads.append(button);
  }
}

// The page tally on a multi-page form (NS-524), in this browser session's memory: counts and the
// application's page in Northstar only. Read again (and checked) every time it is used.
const TALLY_KEY = "pageTally";
const tallyStore: TallyStore = {
  read: async () =>
    readTally((await chrome.storage.session.get([TALLY_KEY]))[TALLY_KEY], Date.now()),
  write: async (tally) => {
    await chrome.storage.session.set({ [TALLY_KEY]: JSON.stringify(tally) });
  },
  now: () => Date.now(),
};
const tallyBox = document.getElementById("tally") as HTMLDivElement;
const tallyPages = document.getElementById("tally-pages") as HTMLUListElement;
const nextPageButton = document.getElementById("next-page") as HTMLButtonElement;
const markButton = document.getElementById("mark-submitted") as HTMLButtonElement;
const tallyStatus = document.getElementById("tally-status") as HTMLParagraphElement;

// The two buttons' Chrome side: the tally, its removal, the active tab, and a new tab behind the
// popup (so the popup stays open to show the next step).
const tallyActions: TallyActionPorts = {
  read: tallyStore.read,
  remove: async () => {
    await chrome.storage.session.remove([TALLY_KEY]);
  },
  open: async (url) => {
    await chrome.tabs.create({ url, active: false });
  },
  activeTabId: async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id,
};

// Shows every page filled so far in this tab, with the two buttons, or nothing when this tab has
// no fresh tally.
async function showTally(): Promise<void> {
  const tab = await tallyActions.activeTabId().catch(() => undefined);
  const tally = tallyFor(await tallyStore.read().catch(() => null), tab);
  tallyBox.hidden = tally === null;
  tallyPages.replaceChildren(
    ...(tally === null ? [] : tallyLines(tally)).map((line) => {
      const item = document.createElement("li");
      item.textContent = line;
      return item;
    }),
  );
}

oneClickButton.addEventListener("click", () => {
  oneClickButton.disabled = true;
  oneClickStatus.textContent = "Filling…";
  oneClickDownloads.replaceChildren();
  tallyStatus.textContent = "";
  void runOneClick(oneClickPorts, tallyStore)
    .then(({ message, downloads }) => {
      oneClickStatus.textContent = message;
      offerDownloads(downloads);
    })
    .catch(() => {
      oneClickStatus.textContent = "Northstar couldn't fill this form.";
    })
    .finally(() => {
      oneClickButton.disabled = false;
      void showTally();
    });
});

// "Get the next page ready": ADR-0080 gives one page per go-ahead, so Paul gives the next one in
// Northstar. This only opens that page; the arm is his click there.
nextPageButton.addEventListener("click", () => {
  void nextPage(tallyActions)
    .then((message) => {
      tallyStatus.textContent = message;
    })
    .catch(() => {
      tallyStatus.textContent = OPEN_FAILED;
    });
});

// "Mark as submitted": clears the tally, then opens the application in Northstar, where Paul's own
// "I applied" or "I submitted it" moves it. The extension never changes the status or presses
// Submit.
markButton.addEventListener("click", () => {
  void markSubmitted(tallyActions)
    .then(async (message) => {
      oneClickStatus.textContent = message;
      await showTally();
    })
    .catch(() => {
      tallyStatus.textContent = OPEN_FAILED;
    });
});

void showTally();

// "Save every job on this page" (NS-329). The first click reads the page in Paul's tab once, as
// it is, and shows how many jobs it found; the second click saves those. The cards live only in
// this popup's memory, and nothing runs on the page until he clicks.
const listButton = document.getElementById("save-list") as HTMLButtonElement;
const listStatus = document.getElementById("list-status") as HTMLParagraphElement;
let found: JobCard[] = [];

async function findJobs(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let cards: JobCard[] = [];
  if (!listPageAllowed(tab?.url)) {
    found = [];
    listStatus.textContent = PROHIBITED_LIST_WORDS;
    return;
  }
  if (tab?.id !== undefined) {
    try {
      // The tab's main frame only: a list inside an embedded frame isn't read.
      const [injected] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        func: readJobCards,
        // No stand-in page: the reader uses the tab's own document and address.
        args: [null, null],
      });
      cards = cardsToSend(injected?.result);
    } catch {
      // Chrome refuses its own pages and the Web Store; nothing is read there.
    }
  }
  found = cards;
  const words = foundWords(cards.length);
  listButton.textContent = words.button;
  listStatus.textContent = words.line;
}

async function saveJobs(): Promise<void> {
  const checked = await readSettings();
  if (!checked.ok) {
    listStatus.textContent = `${checked.message} Open the extension's options.`;
    return;
  }
  const cards = found;
  found = [];
  listButton.textContent = "Save every job on this page";
  const { url, init } = listRequest(checked.settings, cards);
  try {
    const res = await fetch(url, init);
    listStatus.textContent = listMessage(res.status, await res.json().catch(() => null));
  } catch (error) {
    listStatus.textContent = listErrorMessage(error);
  }
}

listButton.addEventListener("click", () => {
  const saving = found.length > 0;
  listButton.disabled = true;
  listStatus.textContent = saving ? SAVING_WORDS : "Looking for jobs…";
  void (saving ? saveJobs() : findJobs())
    .catch(() => {
      listStatus.textContent = "Northstar couldn't read this page.";
    })
    .finally(() => {
      listButton.disabled = false;
    });
});

const courseButton = document.getElementById("sync-course") as HTMLButtonElement;
const courseStatus = document.getElementById("course-status") as HTMLParagraphElement;
courseButton.addEventListener("click", async () => {
  courseButton.disabled = true;
  courseStatus.textContent = "Reading completed lessons…";
  try {
    const checked = await readSettings();
    if (!checked.ok) {
      courseStatus.textContent = checked.message;
      return;
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const target = courseTarget(tab?.url);
    if (!target || tab?.id === undefined) throw Error();
    const [read] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      func: readModules,
      args: [target],
    });
    const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (current?.id !== tab.id || current.url !== tab.url) throw Error();
    if (!read?.result) {
      courseStatus.textContent =
        "Open a course outline with completed lessons and try again. For a long course, add it in Grow.";
      return;
    }
    const { apiOrigin, token } = checked.settings;
    const response = await fetch(apiOrigin + "/growth/course-sync", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify(read.result),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw Error();
    const result = await response.json();
    courseStatus.textContent =
      result.changed === true ? "Saved. Review the skills in Grow." : "Already up to date.";
  } catch {
    courseStatus.textContent = "Could not sync. Check Northstar and keep this course open.";
  } finally {
    courseButton.disabled = false;
  }
});

// Self-contained DOM reader injected on manual "Sync Udemy course" click.
function readUdemyPage(): UdemySnapshot | null {
  if (
    document.visibilityState !== "visible" ||
    !["https://www.udemy.com", "https://udemy.com"].includes(location.origin)
  )
    return null;
  const pathMatch = /^\/course\/([a-z0-9][a-z0-9-]{0,140})(?:\/|$)/i.exec(location.pathname);
  const slug = pathMatch?.[1]?.toLowerCase();
  if (!slug) return null;

  const clean = (raw: string, maxLen: number) =>
    raw
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen)
      .trim();

  const parseDur = (text: string): number | null => {
    const hm = /(\d+)\s*h(?:r|rs|our|ours)?\s*(?:(\d+)\s*m(?:in|ins)?)?/i.exec(text);
    if (hm) {
      const total = Number(hm[1] ?? 0) * 60 + Number(hm[2] ?? 0);
      if (total > 0) return total;
    }
    const m = /(\d+)\s*m(?:in|ins|inute|inutes)\b/i.exec(text);
    if (m && Number(m[1]) > 0) return Number(m[1]);
    return null;
  };

  const parsePair = (text: string): { completed: number; total: number } | null => {
    const pair = /\b(\d{1,4})\s*(?:\/|of)\s*(\d{1,4})\b/i.exec(text);
    if (!pair) return null;
    const completed = Number(pair[1]);
    const total = Number(pair[2]);
    return total > 0 && completed <= total ? { completed, total } : null;
  };

  const titleEl =
    document.querySelector('[data-purpose="course-header-title"]') ??
    document.querySelector('header a[href*="/course/"]') ??
    document.querySelector("h1");
  const rawTitle = (titleEl?.textContent ?? document.title ?? "").replace(
    /\s*[|\-–]\s*Udemy\s*$/i,
    "",
  );
  const title = clean(rawTitle, 200) || slug.replace(/-/g, " ");

  const progressEl =
    document.querySelector('[data-purpose="progress-popover-text"]') ??
    document.querySelector('[data-purpose="course-progress"]');
  const headerProgress = progressEl?.textContent ? parsePair(progressEl.textContent) : null;

  let panels: Element[] = [];
  for (const sel of [
    '[data-purpose^="section-panel-"]',
    '[data-purpose="curriculum-section-container"]',
    '[class*="accordion-panel-module--panel"]',
  ]) {
    const matches = Array.from(document.querySelectorAll(sel));
    if (matches.length > 0) {
      panels = matches;
      break;
    }
  }

  const sections: UdemySnapshot["sections"] = [];
  for (const panel of panels) {
    if (sections.length >= 100) break;
    const headingEl =
      panel.querySelector('[data-purpose="section-heading"]') ??
      panel.querySelector('[class*="section-title"]') ??
      panel.querySelector("h2, h3, button");
    const headingText = clean(headingEl?.textContent ?? "", 260);
    if (!headingText) continue;
    const sectionTitle =
      clean(
        headingText.replace(/\b\d+\s*(?:\/|of)\s*\d+.*$/i, "").replace(/\|\s*\d+.*$/i, ""),
        200,
      ) || clean(headingText, 200);
    const metaText =
      panel.querySelector('[data-purpose="section-duration"]')?.textContent ??
      panel.querySelector('[data-purpose="section-progress"]')?.textContent ??
      panel.querySelector("button")?.textContent ??
      headingText;
    const pair = parsePair(metaText);
    const durationMinutes = parseDur(metaText);
    const lectureEls = Array.from(
      panel.querySelectorAll('[data-purpose^="curriculum-item-"], li[class*="curriculum-item"]'),
    );
    const lectures: { title: string; completed: boolean }[] = [];
    for (const item of lectureEls) {
      if (lectures.length >= 60) break;
      const itemTitleEl =
        item.querySelector('[data-purpose="item-title"]') ??
        item.querySelector('[class*="item-link"]') ??
        item;
      const itemTitle = clean(itemTitleEl.textContent ?? "", 200);
      if (!itemTitle) continue;
      const checkbox = item.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
      const toggle = item.querySelector('[data-purpose="progress-toggle-button"]');
      const completed = Boolean(
        checkbox?.checked ||
          toggle?.getAttribute("aria-checked") === "true" ||
          /^completed$/i.test(toggle?.getAttribute("aria-label") ?? ""),
      );
      lectures.push({ title: itemTitle, completed });
    }
    const totalLectures = pair?.total ?? lectures.length;
    const completedLectures = Math.min(
      totalLectures,
      pair?.completed ?? lectures.filter((l) => l.completed).length,
    );
    if (totalLectures === 0 && lectures.length === 0) continue;
    sections.push({
      position: sections.length,
      title: sectionTitle,
      completedLectures,
      totalLectures,
      durationMinutes,
      lectures,
    });
  }

  const sectionCompleted = sections.reduce((n, s) => n + s.completedLectures, 0);
  const sectionTotal = sections.reduce((n, s) => n + s.totalLectures, 0);
  const totalLectures = Math.max(headerProgress?.total ?? 0, sectionTotal);
  const completedLectures = Math.min(
    totalLectures,
    Math.max(headerProgress?.completed ?? 0, sectionCompleted),
  );
  if (totalLectures === 0 && sections.length === 0) return null;

  let durationSum = 0;
  let watchedSum = 0;
  let anyDuration = false;
  for (const s of sections) {
    if (s.durationMinutes !== null && s.durationMinutes > 0) {
      anyDuration = true;
      durationSum += s.durationMinutes;
      if (s.totalLectures > 0) {
        watchedSum += (s.durationMinutes * s.completedLectures) / s.totalLectures;
      }
    }
  }

  return {
    courseSlug: slug,
    courseUrl: "https://www.udemy.com/course/" + slug + "/",
    title,
    completedLectures,
    totalLectures,
    watchedMinutes: anyDuration ? Math.min(durationSum, Math.round(watchedSum)) : null,
    totalMinutes: anyDuration ? durationSum : null,
    sections,
  };
}

const udemyButton = document.getElementById("sync-udemy") as HTMLButtonElement;
const udemyStatus = document.getElementById("udemy-status") as HTMLParagraphElement;

async function syncUdemy(): Promise<void> {
  const checked = await readSettings();
  if (!checked.ok) {
    udemyStatus.textContent = `${checked.message} Open the extension's options.`;
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !isUdemyCourseUrl(tab.url)) {
    udemyStatus.textContent = "Open a Udemy course page first.";
    return;
  }
  let snapshot: UdemySnapshot | null = null;
  try {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      func: readUdemyPage,
      args: [],
    });
    snapshot = injected?.result ?? null;
  } catch {
    // Chrome refused the page; handled below.
  }
  if (!snapshot) {
    udemyStatus.textContent =
      "Couldn't read course progress yet. Open Course content and try again.";
    return;
  }
  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (current?.id !== tab.id || current.url !== tab.url) {
    udemyStatus.textContent = "Keep this course open and try again.";
    return;
  }
  const { url, init } = udemySyncRequest(checked.settings, snapshot);
  try {
    const res = await fetch(url, init);
    udemyStatus.textContent = udemyResultMessage(res.status, await res.json().catch(() => null));
  } catch {
    udemyStatus.textContent = udemyResultMessage(0, null);
  }
}

udemyButton.addEventListener("click", () => {
  udemyButton.disabled = true;
  udemyStatus.textContent = "Syncing course…";
  void syncUdemy()
    .catch(() => {
      udemyStatus.textContent = "Northstar couldn't sync this course right now.";
    })
    .finally(() => {
      udemyButton.disabled = false;
    });
});

// Self-contained frame reader injected into all frames on manual "Sync AI project" click.
function readAiProjectFrame(): AiProjectFrame {
  const generic = new Set([
    "claude",
    "claude artifact",
    "artifact",
    "chatgpt",
    "gemini",
    "google gemini",
    "v0",
    "bolt",
    "lovable",
    "replit",
    "github",
  ]);
  const clean = (raw: string | null | undefined, maxLen: number): string | null => {
    if (!raw) return null;
    const text = raw
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .replace(/\s*[|\-–·]\s*(Claude|ChatGPT|Gemini|v0|Bolt|Lovable|Replit|GitHub)\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen)
      .trim();
    if (text.length < 2 || generic.has(text.toLowerCase())) return null;
    return text;
  };

  let title: string | null = null;
  for (const sel of [
    "main h1",
    "h1",
    '[data-testid*="artifact"] h1',
    '[data-testid*="artifact"] h2',
    '[data-testid*="title"]',
    "header h1",
    "h2",
  ]) {
    for (const el of Array.from(document.querySelectorAll(sel))) {
      const candidate = clean(el.textContent, 120);
      if (candidate) {
        title = candidate;
        break;
      }
    }
    if (title) break;
  }
  title ??= clean(document.title, 120);

  let completedItems: number | null = null;
  let totalItems: number | null = null;
  let percent: number | null = null;

  const nativeBoxes = Array.from(
    document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  );
  const ariaBoxes = Array.from(document.querySelectorAll('[role="checkbox"]')).filter(
    (el) => !el.querySelector('input[type="checkbox"]'),
  );
  const boxTotal = nativeBoxes.length + ariaBoxes.length;
  if (boxTotal >= 1) {
    let done = 0;
    for (const b of nativeBoxes) if (b.checked) done += 1;
    for (const b of ariaBoxes) if (b.getAttribute("aria-checked") === "true") done += 1;
    completedItems = done;
    totalItems = boxTotal;
    percent = Math.round((done / boxTotal) * 100);
  } else {
    const tracked = Array.from(
      document.querySelectorAll("[data-completed], [data-done], [data-checked]"),
    );
    if (tracked.length >= 2) {
      let done = 0;
      for (const el of tracked) {
        if (
          el.getAttribute("data-completed") === "true" ||
          el.getAttribute("data-done") === "true" ||
          el.getAttribute("data-checked") === "true"
        ) {
          done += 1;
        }
      }
      completedItems = done;
      totalItems = tracked.length;
      percent = Math.round((done / tracked.length) * 100);
    }
  }

  if (percent === null) {
    const progressEl = document.querySelector<HTMLProgressElement>("progress[max]");
    if (progressEl && progressEl.max > 0) {
      percent = Math.min(100, Math.max(0, Math.round((progressEl.value / progressEl.max) * 100)));
    } else {
      const bar = document.querySelector('[role="progressbar"][aria-valuenow]');
      if (bar) {
        const now = Number(bar.getAttribute("aria-valuenow"));
        const max = Number(bar.getAttribute("aria-valuemax") ?? "100");
        if (Number.isFinite(now) && Number.isFinite(max) && max > 0) {
          percent = Math.min(100, Math.max(0, Math.round((now / max) * 100)));
        }
      }
    }
  }

  if (percent === null) {
    const hints = Array.from(
      document.querySelectorAll(
        '[class*="progress" i], [class*="percent" i], [class*="complete" i], [class*="stat" i], header, h1, h2, h3, span, p',
      ),
    ).slice(0, 250);
    for (const el of hints) {
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 80) continue;
      const pair =
        /\b(\d{1,4})\s*(?:\/|of)\s*(\d{1,4})\s*(?:done|completed?|finished|checked|items?|tasks?|steps?|topics?|modules?|lessons?)\b/i.exec(
          text,
        );
      if (pair) {
        const c = Number(pair[1]);
        const t = Number(pair[2]);
        if (t > 0 && c <= t) {
          completedItems = c;
          totalItems = t;
          percent = Math.round((c / t) * 100);
          break;
        }
      }
    }
    if (percent === null) {
      for (const el of hints) {
        const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!text || text.length > 50) continue;
        const pct = /\b(\d{1,3})\s*%\s*(?:done|complete|completed|progress)?\b/i.exec(text);
        if (pct && (/progress|complete|done|%/i.test(text) || text.length <= 6)) {
          const v = Number(pct[1]);
          if (v >= 0 && v <= 100) {
            percent = v;
            break;
          }
        }
      }
    }
  }

  return {
    isTop: window === window.top,
    title,
    completedItems,
    totalItems,
    percent,
  };
}

const aiProjectButton = document.getElementById("sync-ai-project") as HTMLButtonElement;
const aiProjectStatus = document.getElementById("ai-project-status") as HTMLParagraphElement;

const projectRecovery = document.getElementById("project-recovery") as HTMLAnchorElement;
async function syncAiProject(): Promise<void> {
  projectRecovery.hidden = true;
  projectRecovery.removeAttribute("href");
  const checked = await readSettings();
  if (!checked.ok) {
    aiProjectStatus.textContent = `${checked.message} Open the extension's options.`;
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !cleanProjectUrl(tab.url)) {
    aiProjectStatus.textContent = "Open a valid https project page first.";
    return;
  }
  if (new URL(tab.url ?? "").hostname === "github.com") {
    aiProjectStatus.textContent = "Use Sync GitHub project to read public project data.";
    return;
  }
  let frames: (AiProjectFrame | undefined)[] = [];
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: readAiProjectFrame,
    });
    frames = results.map((r) => r.result);
  } catch {
    // Chrome refused the page; fall back to tab URL only.
  }
  const merged = mergeAiProjectFrames(tab.url, frames);
  if (!merged) {
    aiProjectStatus.textContent = "Open a valid https project page first.";
    return;
  }
  const { status, body } = await saveProjectSnapshot(checked.settings, merged);
  aiProjectStatus.textContent = aiProjectResultMessage(status, body);
  if (status === 409 || status === 503 || status === 404 || status === 405) {
    projectRecovery.href = projectRecoveryLink(merged.projectUrl);
    projectRecovery.hidden = false;
  }
}

aiProjectButton.addEventListener("click", () => {
  aiProjectButton.disabled = true;
  aiProjectStatus.textContent = "Syncing project…";
  void syncAiProject()
    .catch(() => {
      aiProjectStatus.textContent =
        "Couldn’t read the project tab or extension settings. Reload the tab and try again.";
    })
    .finally(() => {
      aiProjectButton.disabled = false;
    });
});

const githubButton = document.getElementById("sync-github") as HTMLButtonElement;
const githubStatus = document.getElementById("github-status") as HTMLParagraphElement;
document
  .getElementById("settings")
  ?.addEventListener("click", () => void chrome.runtime.openOptionsPage());

async function showPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const page = currentPage(tab?.url);
  const source = document.querySelector("small");
  const title = document.querySelector("h1");
  if (source && title) {
    source.textContent = page.source;
    title.textContent = page.title;
  }
  if (page.kind === "none") return;
  const section = document.getElementById(page.kind === "profile" ? "github" : page.kind);
  if (section) section.hidden = false;
  if (page.kind === "jobs") {
    if (tab?.url?.startsWith("https://")) {
      const project = document.getElementById("project");
      if (project) {
        project.hidden = false;
        aiProjectButton.classList.remove("primary");
        document.querySelector("summary")?.after(project);
      }
    }
    return;
  }
  const symbol = document.getElementById("symbol");
  if (page.kind === "profile-tab") {
    // A person: the profile check is the only action on this page.
    symbol?.setAttribute("d", "M12 12a4 4 0 1 0 0-8 4 4 0 1 0 0 8m-8 9q0-6 8-6t8 6");
    return;
  }
  symbol?.setAttribute(
    "d",
    page.kind === "udemy" || page.kind === "course"
      ? "M2 8l10-5 10 5-10 5zM6 10v7q6 5 12 0v-7M22 8v9"
      : page.kind === "project"
        ? "M12 2q1 9 10 10-9 1-10 10Q11 13 2 12 11 11 12 2Z"
        : "M6 8v8m0-8a3 3 0 1 0 0-6 3 3 0 1 0 0 6m0 8a3 3 0 1 0 0 6 3 3 0 1 0 0-6m0 0q12 0 12-8m0 0a3 3 0 1 0 0-6 3 3 0 1 0 0 6",
  );
  if (page.owner) {
    const githubUsername = page.owner;
    githubButton.textContent = "Use this as my GitHub profile";
    githubButton.onclick = () => {
      void chrome.storage.local
        .set({ githubUsername })
        .then(() => {
          githubStatus.textContent = "Saved. Sync a public project to check your changes.";
        })
        .catch(() => {
          githubStatus.textContent = "Couldn’t save your choice. Try again.";
        });
    };
    return;
  }
  if (page.kind !== "github") return;
  const selected =
    tab?.url &&
    /^\/[^/]+\/[^/]+\/(commit\/[a-f0-9]{40}|pull\/[1-9]\d{0,11})\/?$/i.exec(
      new URL(tab.url).pathname,
    )?.[1];
  if (selected)
    githubButton.textContent = selected.startsWith("pull/")
      ? "Sync this pull request"
      : "Sync this commit";
  githubButton.onclick = () => {
    githubButton.disabled = true;
    githubStatus.textContent = "Syncing with Career DNA…";
    void syncGithub(tab?.url)
      .catch(() => {
        githubStatus.textContent = githubProjectResult(0, null);
      })
      .finally(() => {
        githubButton.disabled = false;
      });
  };
}

async function syncGithub(url: string | undefined) {
  const settings = await readSettings();
  if (!settings.ok) {
    githubStatus.textContent = `${settings.message} Open extension settings.`;
    return;
  }
  const { githubUsername } = await chrome.storage.local.get(["githubUsername"]);
  const request = githubProjectRequest(
    settings.settings,
    url,
    typeof githubUsername === "string" ? githubUsername : undefined,
  );
  if (!request) {
    githubStatus.textContent = "Open a public GitHub project first.";
    return;
  }
  const response = await fetch(request.url, request.init);
  if (
    response.status === 400 &&
    githubUsername &&
    url &&
    /^\/[^/]+\/[^/]+\/(commit\/[a-f0-9]{40}|pull\/[1-9]\d{0,11})\/?$/i.test(new URL(url).pathname)
  ) {
    githubStatus.textContent =
      "Couldn’t link this change to your selected GitHub name. Choose a public change you authored or add a work sample in Career DNA.";
    return;
  }
  if (response.status === 400 && !githubUsername) {
    githubStatus.textContent =
      "Open your own GitHub profile and choose it in Northstar, then sync again.";
    return;
  }
  githubStatus.textContent = githubProjectResult(
    response.status,
    await response.json().catch(() => null),
  );
}

void showPage().catch(() => {
  const title = document.querySelector("h1");
  if (title) title.textContent = "Reopen Northstar on the page you want to sync.";
});
