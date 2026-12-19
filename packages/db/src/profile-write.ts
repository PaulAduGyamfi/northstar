import { createHash, randomUUID } from "node:crypto";
import { type CandidateId, err, ok, type Result } from "@northstar/domain";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { storeFileIn } from "./file-write.js";
import {
  certification,
  education,
  experienceAtom,
  profileLink,
  profileSource,
  role,
  skill,
} from "./profile-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { candidate, domainEvent } from "./schema.js";

type Month = string | null;

// The resume, Paul's LinkedIn export (NS-133) and his personal site (NS-209).
export const PROFILE_SOURCE_KINDS = ["resume", "linkedin", "site"] as const;
export type ProfileSourceKind = (typeof PROFILE_SOURCE_KINDS)[number];

// A validated extraction ready to store. packages/profile builds it after the provenance check;
// this package only stores it, so it has no dependency on the LLM or its schema.
export type ProfileImportInput = {
  candidateId: CandidateId;
  // Which document this is (NS-133): the resume, or Paul's LinkedIn data export. Each kind has
  // its own current source; importing one never supersedes the other. Defaults to the resume.
  kind?: ProfileSourceKind;
  fileName: string;
  textSha256: string;
  original?: Uint8Array;
  promptVersion: number;
  model: string;
  // The active span's trace id and the gateway's call record (ids and numbers, no text), so the
  // feed can link the import to its trace and cost (OBS-001, OBV-003).
  traceId: string | null;
  call: Record<string, unknown>;
  // Re-import even when the text is unchanged (a better prompt, a fixed extraction). Supersedes
  // the current source like a new version would.
  force?: boolean;
  extract: {
    roles: {
      key: string;
      employer: string;
      title: string;
      startMonth: Month;
      endMonth: Month;
      current: boolean;
    }[];
    education: {
      school: string;
      degree: string | null;
      field: string | null;
      startMonth: Month;
      endMonth: Month;
    }[];
    atoms: {
      roleKey: string | null;
      what: string;
      how: string[];
      impact: string | null;
      scope: string | null;
      startMonth: Month;
      endMonth: Month;
      sourceQuote: string;
      evidenceLink: string | null;
    }[];
    skills: string[];
    certifications: { name: string; issuer: string | null; issuedMonth: Month }[];
    links: { label: string; url: string }[];
  };
};

export type ProfileCounts = {
  roles: number;
  education: number;
  atoms: number;
  skills: number;
  certifications: number;
  links: number;
};

export type ImportReport =
  | { status: "imported"; sourceId: string; counts: ProfileCounts }
  | { status: "unchanged"; sourceId: string };

// Stores one import (a resume, or since NS-133 a LinkedIn export) in a single transaction (ADR-0012 style): the source, every row, and
// one profile.imported event with counts only (no resume text, OBS-001). Importing the same text
// again changes nothing (RES-006); a different text supersedes the current source of its kind.
export async function writeProfileImport(db: Db, input: ProfileImportInput): Promise<ImportReport> {
  const x = input.extract;
  // Check role references before touching the database, so a bad extraction writes nothing.
  const roleKeys = new Set(x.roles.map((r) => r.key));
  x.atoms.forEach((atom, i) => {
    if (atom.roleKey !== null && !roleKeys.has(atom.roleKey)) {
      throw new Error(`atom ${i} points at unknown role key`);
    }
  });
  // Skills are unique per source; the same skill twice in one resume is one skill.
  const skills = [...new Set(x.skills.map((s) => s.trim()).filter(Boolean))];

  const kind = input.kind ?? "resume";
  return db.transaction(async (tx) => {
    // Serialize import and removal, including when no current source exists.
    await tx
      .select({ id: candidate.id })
      .from(candidate)
      .where(eq(candidate.id, input.candidateId))
      .for("no key update");
    const [current] = await tx
      .select()
      .from(profileSource)
      .where(
        and(
          eq(profileSource.candidateId, input.candidateId),
          eq(profileSource.kind, kind),
          isNull(profileSource.supersededAt),
        ),
      );
    const original =
      kind === "resume" && input.original !== undefined
        ? await storeFileIn(tx, {
            candidateId: input.candidateId,
            bytes: input.original,
            contentType: input.fileName.toLowerCase().endsWith(".docx")
              ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              : "application/pdf",
          })
        : null;
    if (
      current &&
      current.originalSha256 === (original?.sha256 ?? null) &&
      current.textSha256 === input.textSha256 &&
      !input.force
    ) {
      return { status: "unchanged", sourceId: current.id } as const;
    }
    if (current) {
      await tx
        .update(profileSource)
        .set({ supersededAt: sql`now()` })
        .where(eq(profileSource.id, current.id));
    }

    const [source] = await tx
      .insert(profileSource)
      .values({
        candidateId: input.candidateId,
        kind,
        fileName: input.fileName,
        textSha256: input.textSha256,
        originalSha256: original?.sha256 ?? null,
      })
      .returning();
    if (!source) throw new Error("profile_source insert returned no row");
    const base = { candidateId: input.candidateId, sourceId: source.id };

    // Roles first, so atoms can point at them by the extraction's role key.
    const roleIds = new Map<string, string>();
    for (const [position, r] of x.roles.entries()) {
      const [row] = await tx
        .insert(role)
        .values({
          ...base,
          employer: r.employer,
          title: r.title,
          startMonth: r.startMonth,
          endMonth: r.endMonth,
          isCurrent: r.current,
          position,
        })
        .returning({ id: role.id });
      if (!row) throw new Error("role insert returned no row");
      roleIds.set(r.key, row.id);
    }
    if (x.education.length > 0) {
      await tx.insert(education).values(x.education.map((e) => ({ ...base, ...e })));
    }
    if (x.atoms.length > 0) {
      await tx.insert(experienceAtom).values(
        x.atoms.map(({ roleKey, ...atom }, position) => ({
          ...base,
          ...atom,
          position,
          roleId: roleKey === null ? null : (roleIds.get(roleKey) ?? null),
        })),
      );
    }
    if (skills.length > 0) {
      await tx.insert(skill).values(skills.map((name) => ({ ...base, name })));
    }
    if (x.certifications.length > 0) {
      await tx.insert(certification).values(x.certifications.map((c) => ({ ...base, ...c })));
    }
    if (x.links.length > 0) {
      await tx.insert(profileLink).values(x.links.map((l) => ({ ...base, ...l })));
    }

    const counts: ProfileCounts = {
      roles: x.roles.length,
      education: x.education.length,
      atoms: x.atoms.length,
      skills: skills.length,
      certifications: x.certifications.length,
      links: x.links.length,
    };
    await tx.insert(domainEvent).values({
      id: randomUUID(),
      candidateId: input.candidateId,
      aggregate: `candidate:${input.candidateId}`,
      type: "profile.imported",
      actor: "agent:profile-import",
      reason:
        kind === "linkedin"
          ? "LinkedIn export imported into the profile graph"
          : kind === "site"
            ? "Personal site imported into the profile graph"
            : "Resume imported into the profile graph",
      inputsSummary: `${kind} source ${source.id}`,
      payload: {
        // Only for a non-resume source, so a resume import's event is as it always was.
        ...(kind === "resume" ? {} : { kind }),
        promptVersion: input.promptVersion,
        model: input.model,
        counts,
        call: input.call,
      },
      links: [],
      traceId: input.traceId,
      idempotencyKey: `profile-import:${source.id}`,
      occurredAt: new Date(),
    });
    return { status: "imported", sourceId: source.id, counts } as const;
  });
}

// The locked facts (CPG-004), per table. Only these fields may change through editLockedFact.
const LOCKED_FIELDS = {
  role: ["employer", "title", "startMonth", "endMonth", "isCurrent"],
  education: ["school", "degree", "field", "startMonth", "endMonth"],
} as const;

type LockedTable = keyof typeof LOCKED_FIELDS;

export type EditLockedFactInput = {
  candidateId: CandidateId;
  table: LockedTable;
  id: string;
  changes: Partial<Record<(typeof LOCKED_FIELDS)[LockedTable][number], string | boolean | null>>;
  reason: string;
  idempotencyKey: string;
};

export type EditLockedFactError =
  | { kind: "NotALockedFact"; fields: string[] }
  | { kind: "NotFound"; id: string };

// Paul's own edit of a locked fact (an official HR date, a corrected title). The only code path
// that sets northstar.locked_edit; set_config(..., true) scopes it to this transaction, so the
// unlock ends when the transaction does. Generators never call this.
export async function editLockedFact(
  db: Db,
  input: EditLockedFactInput,
): Promise<Result<{ fields: string[] }, EditLockedFactError>> {
  const allowed: readonly string[] = LOCKED_FIELDS[input.table];
  const fields = Object.keys(input.changes);
  const notLocked = fields.filter((f) => !allowed.includes(f));
  if (notLocked.length > 0 || fields.length === 0) {
    return err({ kind: "NotALockedFact", fields: notLocked });
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('northstar.locked_edit', 'user', true)`);
    // The field names were checked against LOCKED_FIELDS above; the per-table types tell Drizzle
    // which columns those are.
    const updated =
      input.table === "role"
        ? await tx
            .update(role)
            .set(input.changes as Partial<typeof role.$inferInsert>)
            .where(and(eq(role.id, input.id), eq(role.candidateId, input.candidateId)))
            .returning({ id: role.id })
        : await tx
            .update(education)
            .set(input.changes as Partial<typeof education.$inferInsert>)
            .where(and(eq(education.id, input.id), eq(education.candidateId, input.candidateId)))
            .returning({ id: education.id });
    if (updated.length === 0) return err({ kind: "NotFound", id: input.id });
    await tx.insert(domainEvent).values({
      id: randomUUID(),
      candidateId: input.candidateId,
      aggregate: `candidate:${input.candidateId}`,
      type: "profile.locked_fact_edited",
      actor: "user",
      reason: input.reason,
      inputsSummary: "",
      // Field names only: the values are Paul's employment facts, which stay in their tables.
      payload: { table: input.table, fields },
      links: [],
      traceId: null,
      idempotencyKey: input.idempotencyKey,
      occurredAt: new Date(),
    });
    return ok({ fields });
  });
}

// The text hash of the current resume source, or null. The importer checks it before calling
// the model, so an unchanged resume costs no tokens.
export async function currentResumeHash(
  db: Db,
  candidateId: CandidateId,
  original?: Uint8Array,
): Promise<string | null> {
  const [row] = await db
    .select({ hash: profileSource.textSha256, original: profileSource.originalSha256 })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, "resume"),
        isNull(profileSource.supersededAt),
      ),
    );
  const sha = original ? createHash("sha256").update(original).digest("hex") : null;
  return row?.original === sha ? row.hash : null;
}

export type ProfileView = {
  roles: {
    employer: string;
    title: string;
    startMonth: string | null;
    endMonth: string | null;
    current: boolean;
    atoms: string[];
  }[];
  unassignedAtoms: string[];
  skills: string[];
};

// The current resume source's roles with their atoms ("what" only), for `profile show`.
export async function readProfile(db: Db, candidateId: CandidateId): Promise<ProfileView | null> {
  const [source] = await db
    .select({ id: profileSource.id })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, "resume"),
        isNull(profileSource.supersededAt),
      ),
    );
  if (!source) return null;
  const roles = await db
    .select()
    .from(role)
    .where(eq(role.sourceId, source.id))
    .orderBy(role.position);
  const atoms = await db
    .select({ roleId: experienceAtom.roleId, what: experienceAtom.what })
    .from(experienceAtom)
    .where(eq(experienceAtom.sourceId, source.id))
    .orderBy(experienceAtom.position);
  const skills = await db
    .select({ name: skill.name })
    .from(skill)
    .where(eq(skill.sourceId, source.id));
  return {
    roles: roles.map((r) => ({
      employer: r.employer,
      title: r.title,
      startMonth: r.startMonth,
      endMonth: r.endMonth,
      current: r.isCurrent,
      atoms: atoms.filter((a) => a.roleId === r.id).map((a) => a.what),
    })),
    unassignedAtoms: atoms.filter((a) => a.roleId === null).map((a) => a.what),
    skills: skills.map((s) => s.name),
  };
}

// What the positioning thesis needs (NS-152, DX-009): the current resume import's roles with
// their locked dates, each atom's id and verbatim resume line, and the skills. Null before any
// import. Read-only; shown back to Paul only, never put in events or spans.
export type ThesisProfile = {
  roles: {
    employer: string;
    title: string;
    startMonth: string | null;
    endMonth: string | null;
    current: boolean;
  }[];
  atoms: { id: string; roleId: string | null; quote: string }[];
  skills: string[];
};

export async function readThesisProfile(
  db: Db,
  candidateId: CandidateId,
): Promise<ThesisProfile | null> {
  const [source] = await db
    .select({ id: profileSource.id })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, "resume"),
        isNull(profileSource.supersededAt),
      ),
    );
  if (!source) return null;
  const roles = await db
    .select()
    .from(role)
    .where(eq(role.sourceId, source.id))
    .orderBy(role.position);
  const atoms = await db
    .select({
      id: experienceAtom.id,
      roleId: experienceAtom.roleId,
      quote: experienceAtom.sourceQuote,
    })
    .from(experienceAtom)
    .where(eq(experienceAtom.sourceId, source.id))
    .orderBy(experienceAtom.position);
  const skills = await db
    .select({ name: skill.name })
    .from(skill)
    .where(eq(skill.sourceId, source.id));
  return {
    roles: roles.map((r) => ({
      employer: r.employer,
      title: r.title,
      startMonth: r.startMonth,
      endMonth: r.endMonth,
      current: r.isCurrent,
    })),
    atoms,
    skills: skills.map((s) => s.name),
  };
}

export type SourceRole = {
  employer: string;
  title: string;
  startMonth: string | null;
  endMonth: string | null;
  current: boolean;
};

// The roles of the current import of one kind (NS-133: the LinkedIn export, for `facts check`),
// in their order, or null before any import of that kind.
export async function readSourceRoles(
  db: Db,
  candidateId: CandidateId,
  kind: ProfileSourceKind,
): Promise<SourceRole[] | null> {
  const [source] = await db
    .select({ id: profileSource.id })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, kind),
        isNull(profileSource.supersededAt),
      ),
    );
  if (!source) return null;
  const rows = await db
    .select({
      employer: role.employer,
      title: role.title,
      startMonth: role.startMonth,
      endMonth: role.endMonth,
      current: role.isCurrent,
    })
    .from(role)
    .where(and(eq(role.candidateId, candidateId), eq(role.sourceId, source.id)))
    .orderBy(role.position);
  return rows;
}

export type SourceAtom = { id: string; what: string; how: string[]; quote: string };

// The atoms of the current import of one non-resume kind (NS-130 slice 7: LinkedIn and site lines
// as Career DNA evidence), in their order, or [] before any import of that kind. Never the
// resume's: its readers stay on `kind = 'resume'` (readScoringProfile, readThesisProfile).
export async function readSourceAtoms(
  db: Db,
  candidateId: CandidateId,
  kind: Exclude<ProfileSourceKind, "resume">,
): Promise<SourceAtom[]> {
  const [source] = await db
    .select({ id: profileSource.id })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, kind),
        isNull(profileSource.supersededAt),
      ),
    );
  if (!source) return [];
  return db
    .select({
      id: experienceAtom.id,
      what: experienceAtom.what,
      how: experienceAtom.how,
      quote: experienceAtom.sourceQuote,
    })
    .from(experienceAtom)
    .where(and(eq(experienceAtom.candidateId, candidateId), eq(experienceAtom.sourceId, source.id)))
    .orderBy(experienceAtom.position);
}

// The skill names of the current import of one kind, in no set order, or [] before any import of
// that kind (NS-530 slice 6d: what each profile itself lists, for the keyword check). Only that
// import's own rows: never the course skills Growth adds, which no profile document shows.
export async function readSourceSkills(
  db: Db,
  candidateId: CandidateId,
  kind: ProfileSourceKind,
): Promise<string[]> {
  const [source] = await db
    .select({ id: profileSource.id })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, kind),
        isNull(profileSource.supersededAt),
      ),
    );
  if (!source) return [];
  const rows = await db
    .select({ name: skill.name })
    .from(skill)
    .where(and(eq(skill.candidateId, candidateId), eq(skill.sourceId, source.id)));
  return rows.map((r) => r.name);
}

// Current upload only; historical sources and approved package bytes remain available.
export async function readActiveResume(db: Db, candidateId: CandidateId) {
  const [row] = await db
    .select({
      sourceId: profileSource.id,
      fileName: profileSource.fileName,
      canName: sql<boolean>`${profileSource.originalSha256} is not null`,
    })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, "resume"),
        isNull(profileSource.supersededAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function removeActiveResume(
  db: Db,
  input: { candidateId: CandidateId; sourceId: string },
): Promise<"removed" | "already" | "changed" | "not_found"> {
  return inSpan("profile.resume_remove", {}, (span) =>
    db.transaction(async (tx) => {
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, input.candidateId))
        .for("no key update");
      const [source] = await tx
        .select()
        .from(profileSource)
        .where(
          and(
            eq(profileSource.id, input.sourceId),
            eq(profileSource.candidateId, input.candidateId),
            eq(profileSource.kind, "resume"),
          ),
        );
      if (!source) return "not_found";
      if (source.supersededAt !== null) {
        const [current] = await tx
          .select({ id: profileSource.id })
          .from(profileSource)
          .where(
            and(
              eq(profileSource.candidateId, input.candidateId),
              eq(profileSource.kind, "resume"),
              isNull(profileSource.supersededAt),
            ),
          );
        return current ? "changed" : "already";
      }
      const at = new Date();
      await tx
        .update(profileSource)
        .set({ supersededAt: at, trackName: null })
        .where(eq(profileSource.id, source.id));
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        aggregate: `profile:${input.candidateId}`,
        type: "profile.resume_removed",
        actor: "user",
        reason: "Removed the active resume from the profile",
        payload: { sourceId: source.id },
        idempotencyKey: `profile-resume-remove:${source.id}`,
        at,
      });
      return "removed";
    }),
  );
}

// Only explicitly named imports can be activated again. Historical, removed
// and other candidates' documents are never offered as profiles.
export async function readResumeTracks(db: Db, owner: CandidateId) {
  return db
    .select({
      id: profileSource.id,
      name: profileSource.trackName,
      fileName: profileSource.fileName,
    })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, owner),
        eq(profileSource.kind, "resume"),
        isNotNull(profileSource.originalSha256),
        isNotNull(profileSource.trackName),
      ),
    )
    .orderBy(profileSource.trackName, profileSource.id);
}

export async function changeResumeTrack(
  db: Db,
  owner: CandidateId,
  input: {
    current: string | null;
    id: string;
    action: "name" | "activate" | "forget";
    name?: string;
  },
) {
  return inSpan("profile.resume_track", {}, (span) =>
    db.transaction(async (tx) => {
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, owner))
        .for("no key update");
      const own = and(eq(profileSource.candidateId, owner), eq(profileSource.kind, "resume"));
      const [active] = await tx
        .select({ id: profileSource.id })
        .from(profileSource)
        .where(and(own, isNull(profileSource.supersededAt)));
      if ((active?.id ?? null) !== input.current) return false;
      const target = and(
        own,
        eq(profileSource.id, input.id),
        isNotNull(profileSource.originalSha256),
      );
      const [row] = await tx
        .select({ name: profileSource.trackName })
        .from(profileSource)
        .where(target);
      if (!row) return false;
      if (input.action === "name") {
        const name = input.name?.trim();
        if (!name || name.length > 60 || active?.id !== input.id) return false;
        const others = await tx
          .select({ id: profileSource.id, name: profileSource.trackName })
          .from(profileSource)
          .where(and(own, isNotNull(profileSource.trackName)));
        if (
          others.some(
            (other) => other.id !== input.id && other.name?.toLowerCase() === name.toLowerCase(),
          )
        )
          return false;
        await tx.update(profileSource).set({ trackName: name }).where(target);
      } else {
        if (!row.name) return false;
        if (input.action === "forget")
          await tx.update(profileSource).set({ trackName: null }).where(target);
        else {
          if (active?.id === input.id) return true;
          if (active)
            await tx
              .update(profileSource)
              .set({ supersededAt: sql`now()` })
              .where(and(own, eq(profileSource.id, active.id)));
          await tx.update(profileSource).set({ supersededAt: null }).where(target);
        }
      }
      await appendEvent(tx, span, {
        candidateId: owner,
        aggregate: `profile:${owner}`,
        type: "profile.resume_track_changed",
        actor: "user",
        reason: "Changed a saved resume profile",
        payload: { sourceId: input.id, action: input.action },
        idempotencyKey: `resume-track:${randomUUID()}`,
        at: new Date(),
      });
      return true;
    }),
  );
}

// For the signed-in contact review only. A retired source must not supply suggestions.
export async function currentResumeHeaderSource(db: Db, candidateId: CandidateId) {
  const [source] = await db
    .select({
      fileName: profileSource.fileName,
      hash: profileSource.textSha256,
      original: profileSource.originalSha256,
    })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, "resume"),
        isNull(profileSource.supersededAt),
      ),
    )
    .limit(1);
  return source ?? null;
}
