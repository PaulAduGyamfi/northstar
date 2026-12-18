// The job-data provider's settings (NS-514), read once from the apps' settings file through this
// loader only. Off unless `JOB_DATA=on`. The key goes only into the request's Authorization
// header (client.ts): never a log, span, event, error or URL.

export type JobDataConfig = {
  on: boolean;
  apiKey: string | null;
  dailyRequests: number;
  monthlyRequests: number;
};

// Within the free trial's 100 requests a month (docs/job-data-apis-terms.md).
export const DEFAULT_DAILY_REQUESTS = 4;
export const DEFAULT_MONTHLY_REQUESTS = 90;
const MAX_REQUESTS = 1_000_000;

// A setting that isn't one of its allowed values, named so the app can refuse to start.
export class JobDataSettingError extends Error {
  override name = "JobDataSettingError";
  constructor(readonly setting: string) {
    super(`${setting} is not a valid value`);
  }
}

const requests = (env: Record<string, string | undefined>, name: string, fallback: number) => {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  if (!/^\d+$/.test(raw)) throw new JobDataSettingError(name);
  const n = Number(raw);
  if (n < 1 || n > MAX_REQUESTS) throw new JobDataSettingError(name);
  return n;
};

export function loadJobDataConfig(env: Record<string, string | undefined>): JobDataConfig {
  const flag = env.JOB_DATA?.trim() ?? "";
  if (flag !== "" && flag !== "on" && flag !== "off") throw new JobDataSettingError("JOB_DATA");
  const key = env.JOB_DATA_API_KEY?.trim() ?? "";
  // The placeholder `.env.example` ships, or an empty line, is no key.
  const apiKey = key === "" || key === "change-me" || /\s/.test(key) ? null : key;
  return {
    on: flag === "on",
    apiKey,
    dailyRequests: requests(env, "JOB_DATA_DAILY_REQUESTS", DEFAULT_DAILY_REQUESTS),
    monthlyRequests: requests(env, "JOB_DATA_MONTHLY_REQUESTS", DEFAULT_MONTHLY_REQUESTS),
  };
}
