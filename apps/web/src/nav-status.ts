// Keep the last known badge unless both sources confirm that nothing needs attention.
export function needsAttention(handoffs: boolean | null, applications: boolean | null) {
  if (handoffs || applications) return true;
  if (handoffs === null || applications === null) return null;
  return false;
}
