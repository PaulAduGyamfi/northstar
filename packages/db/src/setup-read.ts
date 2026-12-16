import {
  type CandidateId,
  countryKey,
  effectiveFeature,
  type FeatureKey,
  isWorkCountry,
  WORKER_STALE_SECONDS,
} from "@northstar/domain";
import { readAddress } from "./address-write.js";
import { readContact } from "./contact-write.js";
import type { Db } from "./db.js";
import { readFeatureSettings } from "./feature-setting-write.js";
import { readPreferences, readScoringProfile } from "./fit-write.js";
import { readGoogleGrantStatus } from "./google-grant-write.js";
import { isSubsystemOn } from "./kill-switch-write.js";
import { readLivePushSubscriptions } from "./push-write.js";
import { type ProfileSettingView, readProfileSettings } from "./settings-write.js";
import { listWatches } from "./watch-write.js";
import { readWorkerHeartbeats } from "./worker-health-write.js";

// What's set up for the first-run checklist (NS-297, #506): yes or no per step, read-only. Only
// booleans leave this module, never a value, id or count, so the page can't show Paul's data by
// mistake. The beta check uses the same eligibility rule.

export type SetupFacts = {
  // A current resume import.
  resume: boolean;
  // Contact details for application forms.
  contact: boolean;
  // A postal address, which some job sites' forms ask for (NS-391).
  address: boolean;
  // Work authorization and sponsorship for at least one country.
  factualAnswers: boolean;
  // Search preferences naming at least one job title, as `pnpm beta:check` counts them.
  preferences: boolean;
  // Somewhere to find jobs: finding new companies is on (its setting and the `source:discovery`
  // switch), or Paul watches at least one company. With neither, no job is ever found.
  companySource: boolean;
  // At least one browser that gets notifications.
  notifications: boolean;
  // The always-on pool beat recently.
  running: boolean;
  // False only when Paul connected Gmail and Calendar and Google has since refused the sign-in
  // (NS-320 slice 4): reading them waits until he connects again. Not connecting is no problem.
  googleWorking: boolean;
  // Paul connected Gmail and Calendar (optional): a grant is stored, broken or not.
  googleConnected: boolean;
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
};

// The settings file's starting values for the settings above (featureEnvText), never a secret.
export type SetupEnvText = Partial<Record<FeatureKey, string>>;

// The factual answers nearly every application form asks: whether Paul may work there, and
// whether he needs a visa sponsor. The rest are asked by some forms only.
export const REQUIRED_FACTUAL_FIELDS = [
  "work_authorization",
  "needs_sponsorship_now",
  "needs_sponsorship_future",
] as const;

export function hasRequiredAnswers(settings: readonly ProfileSettingView[]): boolean {
  const countries = new Set(
    settings.filter((s) => s.field === "work_authorization").map((s) => countryKey(s.qualifier)),
  );
  // A legacy sponsorship answer has no country or period. It cannot complete either step.
  return [...countries].some(
    (country) =>
      isWorkCountry(country) &&
      REQUIRED_FACTUAL_FIELDS.every((field) => {
        const values = new Set(
          settings
            .filter((s) => s.field === field && countryKey(s.qualifier) === country)
            .map((s) => s.value),
        );
        return values.size === 1 && (values.has("yes") || values.has("no"));
      }),
  );
}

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
    address,
    subscriptions,
    beats,
    google,
    features,
    autoApply,
    discovery,
    watches,
  ] = await Promise.all([
    readScoringProfile(db, candidateId),
    readContact(db, candidateId),
    readProfileSettings(db, candidateId),
    readPreferences(db, candidateId),
    readAddress(db, candidateId),
    readLivePushSubscriptions(db, candidateId),
    readWorkerHeartbeats(db, candidateId),
    readGoogleGrantStatus(db, candidateId),
    readFeatureSettings(db, candidateId),
    isSubsystemOn(db, candidateId, "auto_apply"),
    isSubsystemOn(db, candidateId, "source:discovery"),
    listWatches(db, candidateId),
  ]);
  const on = (key: FeatureKey) => effectiveFeature(key, features[key], envText[key]).value === true;
  // Only the pipeline pool runs whenever Northstar does; the browser pool is off by default.
  const pipeline = beats.find((b) => b.queue === "pipeline");
  const browser = beats.find((b) => b.queue === "apply-browser");
  return {
    resume: resume !== null,
    contact: contact !== null,
    address: address !== null,
    factualAnswers: hasRequiredAnswers(settings),
    preferences: (preferences?.titles.length ?? 0) > 0,
    companySource: (on("discovery_seed") && discovery) || watches.length > 0,
    notifications: subscriptions.length > 0,
    running: pipeline?.enabled === true && pipeline.secondsSinceSeen <= WORKER_STALE_SECONDS,
    googleWorking: !(google.connected && google.broken),
    googleConnected: google.connected,
    findingJobs: on("board_poll"),
    preparing: on("job_pipeline"),
    sending: on("apply_browser"),
    browserReady:
      browser?.enabled === true &&
      browser.readiness === null &&
      browser.secondsSinceSeen <= WORKER_STALE_SECONDS,
    sendingUnpaused: autoApply,
  };
}
