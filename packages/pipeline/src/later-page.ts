import { type Db, readPackageInputs } from "@northstar/db";
import {
  type CandidateId,
  type ContactDetails,
  type GenericFormPage,
  type LaterPageValue,
  type MappedField,
  type PackageFile,
  valueKeyId,
} from "@northstar/domain";
import { checkFieldMap, codePicks, type MapContext } from "./generic.js";
import { bankByCanonical } from "./prepare.js";

// A later page of a general filler form (ADR-0034 item 6, NS-162): mapped by code's own reading of
// each label, as page 1 is (`codePicks`, `checkFieldMap`), but filled only from the values Paul
// approved for later pages. Plain code, no model or I/O; the worker binds it to the Apply Gateway's
// `mapLaterPage` port with the context read from storage.

export type LaterPageMap = {
  // The fields to fill, each with exactly an approved value.
  fields: MappedField[];
  // The required fields left without a value: their locators (the employer's text; the gateway
  // passes them to the handoff as field names only, never a value).
  missing: string[];
};

// Maps a later page from the approved list. `used` counts each key's fields filled on earlier
// pages (by `valueKeyId`). A field is filled only when code's own reading of its label gives a key on
// the list, its resolved value is exactly the approved one (a choice only an option equal to it,
// so a Yes/No first-word pick never counts here, item 6), the key fills no other field on this page
// and it has uses left. Every other required field is missing.
export function mapLaterPage(
  page: GenericFormPage,
  values: readonly LaterPageValue[],
  used: ReadonlyMap<string, number>,
  ctx: MapContext,
): LaterPageMap {
  const allowed = new Map(values.map((v) => [valueKeyId(v.key), v]));
  const checked = checkFieldMap(page, codePicks(page, ctx), ctx);
  const byLocator = new Map(checked.fields.map((f) => [f.locator, f]));
  const onThisPage = new Set<string>();
  const fields: MappedField[] = [];
  const missing: string[] = [];
  for (const field of page.fields) {
    const mapped = byLocator.get(field.locator);
    const id = mapped === undefined ? null : valueKeyId(mapped.key);
    const approved = id === null ? undefined : allowed.get(id);
    const fits =
      mapped !== undefined &&
      id !== null &&
      approved !== undefined &&
      // Exactly the approved value: a value resolved since approval that differs is never typed.
      mapped.value === approved.value &&
      !onThisPage.has(id) &&
      (used.get(id) ?? 0) < approved.maxUses;
    if (fits) {
      onThisPage.add(id);
      fields.push(mapped);
    } else if (field.required) {
      missing.push(field.locator);
    }
  }
  return { fields, missing };
}

// The Apply Gateway's `mapLaterPage` port on the stored records: Paul's settings, banked answers and
// the job's company, read now, with the approved package's own contact and resume. An application
// that can't be read maps nothing, so every required field is missing and the run stops for Paul.
export async function mapStoredLaterPage(
  db: Db,
  input: {
    candidateId: CandidateId;
    applicationId: string;
    page: GenericFormPage;
    values: readonly LaterPageValue[];
    used: ReadonlyMap<string, number>;
    contact: ContactDetails;
    resume: PackageFile;
  },
): Promise<LaterPageMap> {
  const inputs = await readPackageInputs(db, input.candidateId, input.applicationId);
  if (!inputs) {
    return {
      fields: [],
      missing: input.page.fields.filter((f) => f.required).map((f) => f.locator),
    };
  }
  return mapLaterPage(input.page, input.values, input.used, {
    contact: input.contact,
    resume: input.resume,
    settings: inputs.settings,
    bank: bankByCanonical(inputs),
    company: inputs.companyName,
  });
}
