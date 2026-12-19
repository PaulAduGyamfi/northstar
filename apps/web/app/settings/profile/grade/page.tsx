import { Gauge } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../../src/app-shell";
import { Unreadable } from "../../../../src/cant-reach";
import { webConfig } from "../../../../src/config";
import { HistoryBody } from "../../../../src/grade-history";
import {
  DRAFTABLE,
  DraftingBody,
  HEADLINE_CODE,
  HEADLINE_HREF,
  HEADLINE_LINK,
} from "../../../../src/profile-copy";
import {
  DIMENSION_WORDS,
  fixWords,
  GradeBody,
  impactWords,
  ScansBody,
  scoreLine,
} from "../../../../src/profile-grade";
import { SESSION_COOKIE } from "../../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../../src/system";
import { ListRow, RowList, SectionHeader } from "../../../../src/ui";
import styles from "../../profile-settings.module.css";
import { CheckForms } from "./check-forms";
import { DraftFix } from "./draft-fix";
import { GradeHistory } from "./grade-history";

// Asked for on every request: it needs Paul's session, and a new check must show at once.
export const dynamic = "force-dynamic";

// Profile grade (NS-554, GRD-001/002): how strong Paul's profiles look, from Northstar's last
// checks, with each part's weight and what to fix first. The API works the grade out in plain
// code; this page only words it.
export default async function ProfileGradePage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [grade, history, scans, health, drafting] = await Promise.all([
    readApi(deps, "/profile/grade", GradeBody),
    // Read apart, like the scans: the chart can fail alone.
    readApi(deps, "/profile/grade/history", HistoryBody),
    // Read apart: the forms still work when the last checks can't be read.
    readApi(deps, "/profile/scans", ScansBody),
    readApi(deps, "/system/health", HealthBody),
    // Read apart: drafting is offered only when this says on; a failed read offers nothing.
    readApi(deps, "/profile/grade/drafting", DraftingBody),
  ]);
  const draftingOn = drafting.kind === "ok" && drafting.body.on;
  if (grade.kind === "signed_out") redirect("/sign-in");
  const view = grade.kind === "ok" ? grade.body : null;
  // A fix this page can't word is left out, never shown as a code.
  const fixes = (view?.fixes ?? []).flatMap((fix) => {
    const words = fixWords(fix);
    // The kind "Draft it" asks for, for the fixes a model drafts (NS-558); null for the rest.
    const draft = fix.kind === "finding" ? (DRAFTABLE[fix.code] ?? null) : null;
    return words ? [{ fix, words, draft }] : [];
  });
  return (
    <AppShell current="/settings/profile/grade" health={dotStatus(health)}>
      <div className={styles.layout}>
        <section className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Gauge aria-hidden="true" />
            </span>
            <h1>Profile grade</h1>
          </div>
          <p className="muted">
            How strong your profiles look to someone hiring. Northstar works it out from its last
            checks, with no AI.
          </p>
          {view === null ? (
            <Unreadable what="Your profile grade" unreachable={grade.kind === "unreachable"} />
          ) : (
            <p className="text-display font-semibold">{scoreLine(view)}</p>
          )}
        </section>
        {view !== null ? (
          <section aria-labelledby="grade-parts">
            <SectionHeader id="grade-parts">What makes up your grade</SectionHeader>
            <RowList label="Parts of your grade">
              {view.dimensions.map((d) => (
                <li key={d.dimension}>
                  <ListRow
                    title={DIMENSION_WORDS[d.dimension]}
                    subtitle={`Counts for ${d.weight} of 100 points`}
                    trailing={`${d.points} of ${d.weight}`}
                  />
                </li>
              ))}
            </RowList>
          </section>
        ) : null}
        {view !== null ? (
          <section aria-labelledby="grade-fixes">
            <SectionHeader id="grade-fixes">What to fix first</SectionHeader>
            {view.fixes.length === 0 ? (
              <p>Nothing to fix. Northstar found no gaps in its last checks.</p>
            ) : (
              <RowList label="Fixes, largest gain first">
                {/* The grade sends one fix per source and code, so the pair is a unique key. */}
                {fixes.map(({ fix, words, draft }) => (
                  <li key={`${fix.source}-${fix.kind === "check" ? "check" : fix.code}`}>
                    <ListRow
                      title={words}
                      trailing={<span className="badge">{impactWords(fix)}</span>}
                    />
                    {/* A drafted replacement (NS-558, GRD-003): the headline is Paul's saved
                        summary; About and the README are drafted on his press. */}
                    {fix.kind === "finding" && fix.code === HEADLINE_CODE ? (
                      <Link href={HEADLINE_HREF} className="link-arrow">
                        {HEADLINE_LINK}
                      </Link>
                    ) : null}
                    {draftingOn && draft !== null ? <DraftFix kind={draft} /> : null}
                  </li>
                ))}
              </RowList>
            )}
          </section>
        ) : null}
        {/* The history shows beside a readable grade only: a line with no current number reads oddly. */}
        {view !== null ? (
          <section aria-labelledby="grade-history">
            <SectionHeader id="grade-history">How your grade changed</SectionHeader>
            {history.kind === "ok" ? (
              <GradeHistory history={history.body.history} />
            ) : history.kind !== "signed_out" ? (
              <Unreadable
                what="Your grade's history"
                unreachable={history.kind === "unreachable"}
              />
            ) : null}
          </section>
        ) : null}
        <section aria-labelledby="grade-checks">
          <SectionHeader id="grade-checks">Check your profiles</SectionHeader>
          {scans.kind !== "ok" && scans.kind !== "signed_out" ? (
            <Unreadable what="Your last checks" unreachable={scans.kind === "unreachable"} />
          ) : null}
          <CheckForms scans={scans.kind === "ok" ? scans.body.scans : null} />
        </section>
      </div>
    </AppShell>
  );
}
