# NS-455 · Review scanned résumé text locally before importing

## Issue #1109 follow-up

Detect pages with no text and image pages with fewer than 40 non-space text characters. Read up to four such pages with bounded local tools and present an editable review before profile extraction. Preserve the original attachment. Reject missing, protected, oversized and unreadable input without updating the profile. A searchable copy is still required for independent attachment checks before sending.

### Plan and verification

Use optional Linux prlimit, Poppler pdftoppm and English Tesseract via pipes. Limit each process to 512 MiB, eight CPU seconds and ten elapsed seconds, with a 25-second scan budget. Keep only hashes and review tickets in memory for 30 minutes. Reviewed text follows the existing profile extraction route. No OCR service or new network access.

Synthetic mixed documents, blanks, unreadable input, missing tools, a password-protected PDF, an actual rasterized résumé and a forged review. The local OCR trial misread words. All scan text requires explicit verification. A partial text layer above the threshold can still mask missing content.
