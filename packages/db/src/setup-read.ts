import {
  type CandidateId,
  effectiveFeature,
  type FeatureKey,
  WORKER_STALE_SECONDS,
} from "@northstar/domain";
import { readCompanyDomains } from "./company-domain-write.js";
import { readContact } from "./contact-write.js";
import type { Db } from "./db.js";
import { readFeatureSettings } from "./feature-setting-write.js";
import { readPreferences, readScoringProfile } from "./fit-write.js";
import { readGoogleGrantStatus } from "./google-grant-write.js";
import { isSubsystemOn } from "./kill-switch-write.js";
import { readLivePushSubscriptions } from "./push-write.js";
import { readProfileSettings } from "./settings-write.js";
import { listWatches } from "./watch-write.js";
import { readWorkerHeartbeats } from "./worker-health-write.js";

// What's set up for the first-run checklist (NS-297, #506): yes or no per step, read-only. Only
// booleans leave this module, never a value, id or count, so the page can't show Paul's data by
// mistake. Not yet shared with `pnpm beta:check`, which counts any one factual answer as done
// where this needs both REQUIRED_FACTUAL_FIELDS; making the check reuse this is a follow-up.

export type SetupFacts = {
  // A current resume import.
  resume: boolean;
  // Contact details for application forms.
  contact: boolean;
  // The two answers every form asks (REQUIRED_FACTUAL_FIELDS).
  factualAnswers: boolean;
  // Search preferences naming at least one job title, as `pnpm beta:check` counts them.
  preferences: boolean;
  // At least one watched company board.
  watchedBoard: boolean;
  // At least one browser that gets notifications.
  notifications: boolean;
  // The always-on pool beat recently.
  running: boolean;
  // False only when Paul connected Gmail and Calendar and Google has since refused the sign-in
  // (NS-320 slice 4): reading them waits until he connects again. Not connecting is no problem.
  googleWorking: boolean;
  // What still stops an application from going out (NS-377, #798). Each setting is the value in
  // effect: Paul's in the app, else the settings file's starting value the caller passes.
  // Checking company job lists for new jobs (board_poll).
  findingJobs: boolean;
  // Preparing applications for strong matches (job_pipeline).
  preparing: boolean;
  // Sending applications (apply_browser).
  sending: boolean;
  // The browser pool beat recently, turned on, with nothing in the way (no Chromium named, a
  // headless shell, a failed start): what the worker itself reports.
  browserReady: boolean;
  // The `auto_apply` safety switch isn't paused.
  sendingUnpaused: boolean;
  // At least one company has a web address Paul entered, so email and interviews can be matched.
  companyDomains: boolean;
};

// The settings file's starting values for the settings above (featureEnvText), never a secret.
export type SetupEnvText = Partial<Record<FeatureKey, string>>;

// The factual answers nearly every application form asks: whether Paul may work there, and
// whether he needs a visa sponsor. The rest are asked by some forms only.
export const REQUIRED_FACTUAL_FIELDS = ["work_authorization", "needs_sponsorship"] as const;

export async function readSetupFacts(
  db: Db,
  candidateId: CandidateId,
  envText: SetupEnvText = {},
): Promise<SetupFacts> {
  const [
    resume,
    contact,
    settings,
    preferences,
    watches,
    subscriptions,
    beats,
    google,
    features,
    autoApply,
    domains,
  ] = await Promise.all([
    readScoringProfile(db, candidateId),
    readContact(db, candidateId),
    readProfileSettings(db, candidateId),
    readPreferences(db, candidateId),
    listWatches(db, candidateId),
    readLivePushSubscriptions(db, candidateId),
    readWorkerHeartbeats(db, candidateId),
    readGoogleGrantStatus(db, candidateId),
    readFeatureSettings(db, candidateId),
    isSubsystemOn(db, candidateId, "auto_apply"),
    readCompanyDomains(db, candidateId),
  ]);
  const on = (key: FeatureKey) => effectiveFeature(key, features[key], envText[key]).value === true;
  const answered = new Set(settings.map((s) => s.field));
  // Only the pipeline pool runs whenever Northstar does; the browser pool is off by default.
  const pipeline = beats.find((b) => b.queue === "pipeline");
  const browser = beats.find((b) => b.queue === "apply-browser");
  return {
    resume: resume !== null,
    contact: contact !== null,
    factualAnswers: REQUIRED_FACTUAL_FIELDS.every((f) => answered.has(f)),
    preferences: (preferences?.titles.length ?? 0) > 0,
    watchedBoard: watches.length > 0,
    notifications: subscriptions.length > 0,
    running: pipeline?.enabled === true && pipeline.secondsSinceSeen <= WORKER_STALE_SECONDS,
    googleWorking: !(google.connected && google.broken),
    findingJobs: on("board_poll"),
    preparing: on("job_pipeline"),
    sending: on("apply_browser"),
    browserReady:
      browser?.enabled === true &&
      browser.readiness === null &&
      browser.secondsSinceSeen <= WORKER_STALE_SECONDS,
    sendingUnpaused: autoApply,
    companyDomains: domains.some((c) => c.domains.length > 0),
  };
}
