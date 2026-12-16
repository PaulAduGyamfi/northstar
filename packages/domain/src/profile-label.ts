// Only for whole-phrase allowlists. Remove form decoration and a short introductory
// phrase, never arbitrary instructions, ownership qualifiers or a second question.
export function profileLabel(label: string): string {
  return label
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[*:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\((?:required|optional)\)\s*/, "")
    .replace(
      /(?:\((?:required|optional)\)|\[(?:required|optional)\]|[-–—] (?:required|optional))$/,
      "",
    )
    .trim()
    .replace(/\s*\?$/, "")
    .replace(/^(?:(?:please )?(?:enter|provide)|what is) /, "")
    .replace(/^your /, "")
    .replace(/\s*\/\s*/g, "/");
}
