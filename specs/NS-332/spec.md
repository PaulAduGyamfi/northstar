# NS-332: End-to-end beta acceptance test, from a found job to a submitted application

Status: draft
Requirements: SRC-012, MAT-003, APPLY-001, APPLY-006, APPLY-007, APR-001, APR-003, UX-020
Rules that apply: ADR-0002 (Approval Gate), ADR-0003 (no evasion), ADR-0016 (autonomous lane),
ADR-0023 (pipeline), ADR-0028 (browser driver), ADR-0035 (feature settings)

Issue: #605 (agent-filed, `Parent: #493`)

## Why
Paul is waiting for "ready to test". Before he is told, one automated test must show the whole
loop works on synthetic data, through the real code paths: a job is found, scored, queued,
tailored, waits in To approve, is approved by Paul, and is submitted by the real Apply Gateway and
browser driver, and the app shows it.

## Behavior
A new test in `apps/worker` drives one synthetic job through:

1. **Found:** `pollBoards` (the worker's board poll activity) reads a stub Greenhouse board
   through a fake `FetchDeps` (no network) and saves the posting as a job.
2. **Scored:** the same pass scores it in the queue band against a synthetic profile (a stored
   resume import with atoms, contact, the factual answers, preferences naming the title).
3. **Queued:** `startPipelines` with `job_pipeline` on through the stored feature setting
   (NS-319), with nothing in the environment.
4. **Tailored:** the pipeline's `tailorResume`, `readJobForm`, `preparePackage` and
   `startSubmission` steps in `runPipeline`'s order; a stored tailored PDF.
5. **To approve:** the API's real endpoints, mounted on a real `createApi` server on 127.0.0.1
   with a signed-in session: `GET /approvals` lists the package and `GET /approvals/resume`
   serves its PDF.
6. **Approved:** `POST /approvals/decide` as Paul; the Gate's clock moved past the undo window.
7. **Submitted:** `relayPackageDecisions` signals the waiting submission run (a fake Temporal
   that records the run and reports it waiting), and the run's `submitApplication` activity drives
   the real Apply Gateway with `launchFormDriver` and the pre-installed Chromium against a
   Greenhouse-shaped form served from a fixture on 127.0.0.1. Proof is stored and the application
   is `submitted`.
8. **Shown:** the API's `GET /applications` and `GET /feed` (what My applications and Today read)
   show the submitted application and its feed lines.

Only the ATS and Temporal are stubs. The browser part needs a Chromium binary
(`/opt/pw-browsers/chromium`, or the path in `NORTHSTAR_E2E_CHROMIUM`). Screenshots of To approve
(with the resume preview), My applications and Today at 390px and 1280px are taken against the
same data and attached to the PR.

## Acceptance criteria
- [ ] `pnpm --filter @northstar/worker test` runs the new test and it passes.
- [ ] The test asserts each of the eight steps' visible outcome (job, score band, queued
      application, tailored PDF, pending request with resume, approval, `submitted` with proof,
      the application and feed lines served by the API).
- [ ] No request leaves 127.0.0.1; fixtures are synthetic (`example.com`).
- [ ] Screenshots attached to the PR.

## Failure modes
The test is the failure detector: any step that doesn't reach its outcome fails the test with
that step's result. Anything broken it finds is fixed in a small change or filed as an
`agent-filed` issue (`Parent: #605`).

## Observability
None added. The test reads the feed events the real paths emit.

## Out of scope
Turning on applying from the app (#603) and the Today redesign (#604): merged in when they land.
No migration.

## Open questions
- How the submission's apply URL can reach the 127.0.0.1 stub while the Greenhouse adapter only
  allows Greenhouse hosts. To be settled while building, and recorded in the PR.
