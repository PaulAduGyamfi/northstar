# NS-374 slice: files Paul adds for an application's other uploads (#794 item 11, slice A)

Parent: #794. Requirements: APPLY-001, APPLY-002, APPLY-006. Rules: ADR-0002, ADR-0004, ADR-0017.

## Why

A Greenhouse form may require an upload besides the resume and cover letter, such as a transcript
or a work sample. Its package then stops for good with `file_upload`, and nothing lets Paul give
Northstar that file. His own cover letter (NS-390) solved the same problem for one kind of file.

## What (slice A: the package carries the file; no caller adds one yet)

- `setApplicationFile` and `readApplicationFiles` (`packages/db`, `application-file-write.ts`).
  There is no table and no migration, as for the cover letter:
  - the PDF goes in `stored_file`;
  - each file is one `package.file_added` event by `user` on `application:<id>`, holding the
    field name, SHA-256 and size;
  - the newest event for a field is that field's file.

  A file is accepted only while the package is still being made (`queued`, `package_ready`).
  Once the package waits in To approve, a file added then would never reach the package Paul
  approves. It must be for an upload field of the job's newest stored form, other than
  the resume and cover letter (`extraFileFields`). The check runs under the application's row lock.
- The package gains an optional `extraFiles` list (`packages/domain`): at most 5, one per field.
  It is absent when there are none, so every existing package hashes as before.
- The producer (`preparePackage`) attaches each file Paul added, required uploads first, then in
  the form's order, so the limit of 5 never leaves a required one out (and a required upload left
  out still stops the package). A file is
  named `<First>-<Last>-file-<n>.pdf`, never by the employer's label.
  - A required upload with a file no longer stops the package.
  - The stop's basis includes the files.
  - An added file wakes the starter for that application (`readPipelineWork`).
- The Gate (`requestPackageApproval`) refuses an extra file with `package.extraFiles` when it isn't
  Paul's file for that field on this application, when its field isn't one of the form's uploads,
  or when the package also fills that field with text. Each file counts as `new`, so no rule
  approves the package.
- The Apply Gateway reads each file by its hash. Changed bytes give `FileChanged: extraFile`, and
  nothing is opened. It uploads each file into its own field. `mapPackage` refuses (`form_changed`)
  a field the form doesn't show as an upload, or one the adapter fills itself.

## Next (slice B)

- The API and a page on the application, where Paul adds the file a stopped package asks for,
  named by the form's label.
- To approve shows which files a package sends. As for the cover letter (NS-390 slice 2b-1), such a
  package is approved only on its own card, never in a batch or from the notification's page.
- Maybe: the Gate checks each file's name is exactly `extraFileName` (it doesn't check the
  resume's or cover letter's name either today).

Until slice B, `setApplicationFile` has no caller, so no package carries an extra file.

## Acceptance

- [x] A file is stored for an upload field only. Any other field, a closed application or another
  candidate's application is refused.
- [x] The package sends exactly Paul's file for its field. The Gate refuses any other file and
  counts this one as `new`.
- [x] The gateway re-hashes the file and uploads it into its field. A changed file opens nothing.
- [x] A package with no extra files hashes as before.
