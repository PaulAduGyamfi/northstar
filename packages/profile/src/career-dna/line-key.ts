// The same line, whatever its case or spacing, so a resume bullet copied into LinkedIn or the site
// counts once (NS-130 slice 7), and a line already on the resume is never called overlooked
// (slice 15).
export const lineKey = (quote: string): string => quote.trim().replace(/\s+/g, " ").toLowerCase();
