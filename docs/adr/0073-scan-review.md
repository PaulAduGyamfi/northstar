# Review local PDF scan text

Accepted (agent, under ADR-0016). NS-455, #1109.

An empty or sparse text layer can silently drop a page from a résumé. In Settings, inspect
PDF pages before importing. For a page with fewer than 40 non-space characters, try Poppler
and Tesseract through local pipes under Linux resource limits. Bound the number of pages,
elapsed time, process memory and output. If the tools are absent or a page cannot be read,
ask for a searchable copy. A page with a longer but incomplete text layer may evade detection.

Treat every OCR character as uncertain. Review is session-only. Require a positive acknowledgement
bound to a recent inspection of the same bytes. The server keeps only a short-lived hash binding.
A corrected transcript can enter the normal profile extraction route after review. Keep the
original PDF unchanged as the source attachment. This adds no OCR provider or automatic approval.
