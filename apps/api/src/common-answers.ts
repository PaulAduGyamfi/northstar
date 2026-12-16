import { createHash } from "node:crypto";
import {
  type Db,
  listOpenHandoffs,
  MAX_APPLICATIONS,
  type PackageInputs,
  queuedAnswerJobs,
  readApplicationAnswerDrafts,
  readApplicationProgress,
  readPackageInputs,
  saveProfileAnswer,
  setEligibility,
  setProfileSetting,
} from "@northstar/db";
import {
  CANONICAL_QUESTIONS,
  type CandidateId,
  countryKey,
  countryQuestion,
  type FactualField,
  fieldAnswerId,
  isExactWording,
  parseSettingValue,
  reusableFact,
} from "@northstar/domain";
import { type DraftableQuestion, questionsForInputs } from "@northstar/pipeline";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { answerLimit, namesCompany } from "./typed-answers.js";

// Session-only. A client may confirm a snapshot, never nominate an employer, a profile key
// or a list of applications to update. A common answer is one normal profile write.
const Item = z.object({
  id: z.string(),
  question: z.string(),
  scope: z.string(),
  hint: z.string(),
  options: z.array(z.string()).optional(),
  maxLength: z.number().int().positive().nullable(),
  jobs: z.array(
    z.object({
      applicationId: z.uuid(),
      jobTitle: z.string().nullable(),
      company: z.string().nullable(),
    }),
  ),
});
type CommonItem = z.infer<typeof Item>;
type Job = CommonItem["jobs"][number];
type Destination =
  | { kind: "answer"; canonicalId: string }
  | { kind: "setting"; field: FactualField; qualifier: string };
type Change =
  | { kind: "answer"; canonicalId: string }
  | { kind: "setting"; field: string; qualifier?: string | undefined }
  | { kind: "eligibility"; qualifier: string; fields?: string[] }
  | { kind: "contact" }
  | { kind: "address" };
type Target = { job: Job; inputs: PackageInputs; q: DraftableQuestion };
type Group = { item: CommonItem; destination: Destination; targets: Target[] };

const scopes: Partial<Record<FactualField, string>> = {
  linkedin_url: "Your LinkedIn profile",
  portfolio_url: "Your portfolio or website",
  current_location: "Your current location",
  willing_to_relocate: "Your willingness to relocate",
  work_arrangement: "Your preferred work arrangement",
  years_of_experience: "Your years of experience",
  notice_period: "Your notice period",
  earliest_start_date: "Your earliest start date",
};
function answerHint(dest: Destination) {
  if (dest.kind === "answer") return "Leave out company names and braces.";
  switch (dest.field) {
    case "linkedin_url":
    case "portfolio_url":
      return "Use the full address, including https://.";
    case "years_of_experience":
      return "Use a whole number of years from 0 to 60.";
    case "earliest_start_date":
      return "Use a date in YYYY-MM-DD format.";
    case "needs_sponsorship_now":
    case "needs_sponsorship_future":
    case "work_authorization":
    case "willing_to_relocate":
      return "Answer Yes or No.";
    case "work_arrangement":
      return "Choose remote, hybrid or on-site.";
    default:
      return "Use one line, up to 200 characters.";
  }
}

function destination({ inputs, q }: Target): { destination: Destination; scope: string } | null {
  if (
    q.unavailableReason ||
    (q.maxLength !== null && q.maxLength < 1) ||
    q.multiple ||
    inputs.fieldAnswers.some((a) => a.fieldName === q.fieldName)
  )
    return null;
  const label = q.sourceQuestion ?? q.question;
  const yesNo =
    q.options?.length === 2 &&
    q.options
      .map((s) => s.toLowerCase())
      .sort()
      .join("|") === "no|yes";
  const country = yesNo ? countryQuestion(label) : null;
  if (country) {
    // A single answer to "now OR in the future" cannot establish either period.
    const field =
      country.field === "work_authorization"
        ? "work_authorization"
        : country.period === "now"
          ? "needs_sponsorship_now"
          : country.period === "future"
            ? "needs_sponsorship_future"
            : null;
    if (
      !field ||
      inputs.settings.some((s) => s.field === field && countryKey(s.qualifier) === country.country)
    )
      return null;
    const name = country.country.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
    const scope =
      field === "work_authorization"
        ? "Your work authorization"
        : field === "needs_sponsorship_now"
          ? "Your sponsorship needs now"
          : "Your future sponsorship needs";
    return {
      destination: { kind: "setting", field, qualifier: country.country },
      scope: `${scope} · ${name}`,
    };
  }
  const fact = reusableFact(label);
  if (fact) {
    const scope = scopes[fact.field];
    if (
      !scope ||
      inputs.settings.some(
        (s) => s.field === fact.field && s.qualifier.toLowerCase() === fact.qualifier.toLowerCase(),
      )
    )
      return null;
    // A choice is never inferred from arbitrary yes/no-like prose, a threshold or a range.
    if (q.options && (!yesNo || fact.field !== "willing_to_relocate")) return null;
    return {
      destination: { kind: "setting", ...fact },
      scope: fact.qualifier ? `${scope} with ${fact.qualifier}` : scope,
    };
  }
  if (q.thisApplication || q.options || inputs.bank.some((a) => a.canonicalId === q.canonicalId))
    return null;
  const canonical = CANONICAL_QUESTIONS.find((c) => c.id === q.canonicalId);
  if (canonical?.kind !== "reusable_narrative" || !isExactWording(label, canonical, ""))
    return null;
  return {
    destination: { kind: "answer", canonicalId: canonical.id },
    scope: `Your answer to “${canonical.text}”`,
  };
}

const openQuestions = (inputs: PackageInputs) => questionsForInputs(inputs, { manual: true });
const resolved = (inputs: PackageInputs, fieldName: string) =>
  !openQuestions(inputs).some((q) => q.fieldName === fieldName);

// Re-run the same assembly as the application page, with and without the new detail.
// A different skill, country, unsupported option or answer that's too long does not count.
function affected(inputs: PackageInputs, needs: Record<string, number>, change: Change): boolean {
  let before: PackageInputs;
  switch (change.kind) {
    case "contact":
      if (!inputs.contact) return false;
      if (needs.no_contact || (needs.no_phone && inputs.contact.phone)) return true;
      before = { ...inputs, contact: { ...inputs.contact, phone: null } };
      break;
    case "address":
      // Oracle asks for the postal address before a question form exists.
      if (needs.no_address && inputs.address) return true;
      before = { ...inputs, address: null };
      break;
    case "answer":
      before = { ...inputs, bank: inputs.bank.filter((a) => a.canonicalId !== change.canonicalId) };
      break;
    case "eligibility":
      before = {
        ...inputs,
        settings: inputs.settings.filter(
          (s) =>
            s.field !== "needs_sponsorship" &&
            (!(
              change.fields ?? [
                "work_authorization",
                "needs_sponsorship_now",
                "needs_sponsorship_future",
              ]
            ).includes(s.field) ||
              countryKey(s.qualifier) !== countryKey(change.qualifier)),
        ),
      };
      break;
    case "setting":
      before = {
        ...inputs,
        settings: inputs.settings.filter(
          (s) =>
            !(s.field === "needs_sponsorship" && change.field.startsWith("needs_sponsorship_")) &&
            (s.field !== change.field ||
              s.qualifier.toLowerCase() !== (change.qualifier ?? "").toLowerCase()),
        ),
      };
      break;
  }
  const remaining = new Set(openQuestions(inputs).map((q) => q.fieldName));
  return openQuestions(before).some((q) => !remaining.has(q.fieldName));
}

// Keep concurrent database work bounded, including on the Applications overview.
async function scan<T, U>(items: T[], read: (item: T) => Promise<U[]>): Promise<U[]> {
  const out: U[] = [];
  for (let i = 0; i < items.length; i += 4) {
    out.push(...(await Promise.all(items.slice(i, i + 4).map(read))).flat());
  }
  return out;
}

export function commonAnswerPorts(
  db: Db,
  candidateId: () => Promise<CandidateId>,
  wake: (id: string) => Promise<boolean>,
) {
  async function waiting(owner: CandidateId, ids?: Set<string>) {
    const [apps, handoffs] = await Promise.all([
      queuedAnswerJobs(db, owner),
      listOpenHandoffs(db, owner),
    ]);
    const blocked = new Set(handoffs.map((h) => h.applicationId));
    const queued = apps.filter(
      (a) => !blocked.has(a.applicationId) && (!ids || ids.has(a.applicationId)),
    );
    const waitingJobs = [];
    for (let index = 0; index < queued.length; index += MAX_APPLICATIONS) {
      const batch = queued.slice(index, index + MAX_APPLICATIONS);
      const progress = await readApplicationProgress(
        db,
        owner,
        batch.map((job) => job.applicationId),
      );
      for (const job of batch) {
        const needs = progress.get(job.applicationId)?.needs;
        if (needs && !needs.apply_by_hand && !needs.required_disclosure)
          waitingJobs.push({ job, needs });
      }
    }
    return waitingJobs;
  }
  async function groups(owner: CandidateId) {
    const targets = await scan(await waiting(owner), async ({ job }) => {
      const inputs = await readPackageInputs(db, owner, job.applicationId);
      if (
        inputs?.application.status !== "queued" ||
        inputs.form?.questions.some((q) => q.disclosureReview)
      )
        return [];
      const qs = openQuestions(inputs);
      if (!qs.length) return [];
      const drafts = await readApplicationAnswerDrafts(db, owner, job.applicationId);
      return qs.flatMap((q) => {
        const target = { job, inputs, q };
        const dest = destination(target);
        return dest && !drafts.some((d) => d.canonicalId === q.canonicalId)
          ? [{ ...dest, target }]
          : [];
      });
    });
    const byKey = new Map<string, Group>();
    for (const { destination, scope, target } of targets) {
      const { job, q } = target;
      const question = q.sourceQuestion ?? q.question;
      const key = JSON.stringify([destination, question, q.options, q.maxLength]);
      let group = byKey.get(key);
      if (!group) {
        group = {
          destination,
          item: {
            id: "",
            scope,
            hint: answerHint(destination),
            question,
            options: q.options,
            maxLength: q.maxLength,
            jobs: [],
          },
          targets: [],
        };
        byKey.set(key, group);
      }
      group.targets.push(target);
      if (!group.item.jobs.some((j) => j.applicationId === job.applicationId))
        group.item.jobs.push(job);
    }
    for (const [key, { item, targets }] of byKey) {
      const versions = targets
        .map(({ job, inputs, q }) =>
          JSON.stringify([job, inputs.form?.sha256, q.fieldName, q.canonicalId]),
        )
        .sort();
      item.id = createHash("sha256")
        .update(JSON.stringify([owner, key, versions]))
        .digest("hex");
    }
    return [...byKey.values()];
  }

  // Multiple job cards read together share the scan, but every POST starts a fresh one.
  const reading = new Map<CandidateId, Promise<Group[]>>();
  async function readGroups() {
    const owner = await candidateId();
    const pending = reading.get(owner);
    if (pending) return pending;
    const result = groups(owner).finally(() => reading.delete(owner));
    reading.set(owner, result);
    return result;
  }

  // The durable profile event already retries waiting work through the normal starter.
  // Wake a bounded number immediately; never turn a failed wake into a failed save.
  async function afterSave(
    change: Change,
    ids?: Set<string>,
  ): Promise<{ matched: number; started: number; stillWaiting?: number }> {
    try {
      const owner = await candidateId();
      const jobs = await scan(await waiting(owner, ids), async ({ job, needs }) => {
        const inputs = await readPackageInputs(db, owner, job.applicationId);
        return inputs?.application.status === "queued" &&
          !inputs.form?.questions.some((q) => q.disclosureReview) &&
          affected(inputs, needs, change)
          ? [{ id: job.applicationId, more: openQuestions(inputs).length > 0 }]
          : [];
      });
      let started = 0;
      // Drain every match, including jobs beyond the starter's first page, four at a time.
      // Slow workers continue after the reply. Report only confirmed starts at reply time.
      const pickups = scan(jobs, async ({ id }) => {
        try {
          if (await wake(id)) started++;
        } catch {
          /* the starter will retry */
        }
        return [];
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          pickups,
          new Promise<void>((done) => {
            timer = setTimeout(done, 8000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      return {
        matched: jobs.length,
        started,
        ...(ids?.size === jobs.length
          ? { stillWaiting: jobs.filter((job) => job.more).length }
          : {}),
      };
    } catch {
      return { matched: 0, started: 0 };
    }
  }

  return {
    afterSave,
    list: async () => (await readGroups()).map((g) => g.item),
    reuse: async (applicationId: string) => {
      const map = new Map<string, { id: string; scope: string; count: number; hint: string }>();
      for (const { item, targets } of await readGroups()) {
        for (const { job, q } of targets) {
          if (job.applicationId === applicationId)
            map.set(
              q.options
                ? q.canonicalId
                : fieldAnswerId(q.fieldName, q.sourceQuestion ?? q.question),
              { id: item.id, scope: item.scope, count: item.jobs.length, hint: item.hint },
            );
        }
      }
      return map;
    },
    save: async (id: string, raw: string) => {
      const owner = await candidateId();
      const group = (await groups(owner)).find((g) => g.item.id === id);
      if (!group) return "changed" as const;
      const { destination: dest, item, targets } = group;
      const text = raw.trim();
      if (
        !text ||
        text.includes("\0") ||
        text.length > answerLimit(item.maxLength) ||
        (item.options && !item.options.includes(text))
      )
        return "invalid" as const;
      if (dest.kind === "setting") {
        const parsed = parseSettingValue(dest.field, text);
        if (!parsed.ok) return "invalid" as const;
        const setting = { field: dest.field, qualifier: dest.qualifier, value: parsed.value };
        if (
          !targets.every(({ inputs, q }) =>
            resolved({ ...inputs, settings: [...inputs.settings, setting] }, q.fieldName),
          )
        )
          return "invalid" as const;
        if (
          dest.field === "work_authorization" ||
          dest.field === "needs_sponsorship_now" ||
          dest.field === "needs_sponsorship_future"
        ) {
          if (parsed.value !== "yes" && parsed.value !== "no") return "invalid" as const;
          await setEligibility(db, owner, dest.qualifier, { [dest.field]: parsed.value });
        } else {
          const result = await setProfileSetting(db, { candidateId: owner, ...setting });
          if (!result.ok) return "invalid" as const;
        }
      } else {
        if (/[{}]/.test(text) || item.jobs.some((j) => namesCompany(text, j.company)))
          return "invalid" as const;
        const result = await saveProfileAnswer(db, {
          candidateId: owner,
          canonicalId: dest.canonicalId,
          text,
        });
        if (!result.ok) return "invalid" as const;
      }
      const ids = new Set(item.jobs.map((j) => j.applicationId));
      const { started, stillWaiting } = await afterSave(dest, ids);
      return {
        saved: true as const,
        matched: ids.size,
        started,
        ...(stillWaiting !== undefined ? { stillWaiting } : {}),
      };
    },
  };
}

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;
export function commonAnswerEndpoints(
  ports: Pick<ReturnType<typeof commonAnswerPorts>, "list" | "save">,
): AnyEndpoint[] {
  // The snapshot id includes the candidate. Two tabs must not both pass the initial
  // "no existing profile answer" check. Later requests re-read the durable state.
  const pending = new Set<string>();
  return [
    endpoint({
      method: "GET",
      path: "/applications/common-questions",
      auth: "session",
      input: z.object({}),
      output: z.object({ items: z.array(Item) }),
      handler: async () => {
        try {
          return { ok: true, body: { items: await ports.list() } };
        } catch {
          return unavailable;
        }
      },
    }),
    endpoint({
      method: "POST",
      path: "/applications/common-answer",
      auth: "session",
      input: z.strictObject({
        id: z.string().regex(/^[a-f0-9]{64}$/),
        text: z.string().trim().min(1).max(5000),
        remember: z.literal(true),
      }),
      output: z.object({
        saved: z.literal(true),
        matched: z.number().int().positive(),
        started: z.number().int().nonnegative(),
        stillWaiting: z.number().int().nonnegative().optional(),
      }),
      handler: async ({ id, text }) => {
        if (pending.has(id)) return { ok: false, status: 409, error: "changed" };
        pending.add(id);
        try {
          const result = await ports.save(id, text);
          if (result === "changed") return { ok: false, status: 409, error: "changed" };
          if (result === "invalid") return { ok: false, status: 400, error: "invalid" };
          return { ok: true, body: result };
        } catch {
          return unavailable;
        } finally {
          pending.delete(id);
        }
      },
    }),
  ];
}
