# Preserve uploaded application documents

Accepted for the résumé layout change on 2026-12-14. Amends the generated template behavior in ADR-0020 for PDF and DOCX sources. Applies to CPG-001, TLR-005, APR-002 and APPLY-001.

## Decision

The private file store retains the original after successful import. Its hash is linked to the source under a same-candidate foreign key. Both file bytes and extracted text participate in import deduplication. Migration 0171 allows DOCX and PDF. Legacy names such as pdf_sha256 continue to identify the selected attachment to avoid rewriting approval history.

The model proposes wording. Only a unique, verified line can replace an existing line, with a check on all pages and surrounding text. PDF edits are limited to simple text operations. For Word, JSZip edits the document XML and the local LibreOffice command renders two temporary PDFs for comparison. Changes in line positions, overflow, ambiguous text, an unsupported document or a missing renderer cause the entire edit to be discarded. Keep each original in its own file type. Never convert the Word attachment to PDF for upload.

## Consequences

An original retains metadata, comments and hidden content. Users should upload clean documents. The file store is append-only and superseded versions remain on the local machine. Source uploads that predate retention require re-upload. The worker refuses a stale attachment when a newer formatted source is active. It never substitutes an unapproved document. Operators must restart workers after migration and prepare old packages again.

The local renderer cannot guarantee identical font availability on another machine. Text and Markdown imports keep the generated template. Run Word rendering tests with NORTHSTAR_TEST_OFFICE=1 and soffice on PATH.
