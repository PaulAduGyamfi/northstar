// Driver errors contain SQL parameters, including project URLs, names and notes.
// Keep only a fixed category through the nested Grow write guards, never the cause.
function category(error: unknown) {
  if (error instanceof GrowthStorageError) return error.issue;
  const detail = error as { code?: unknown; cause?: { code?: unknown } } | null;
  switch (detail?.code ?? detail?.cause?.code) {
    case "42P01": // undefined table
      return "project_schema";
    case "42703": // undefined column
      return "project_column";
    case "42883": // undefined function
      return "project_function";
    case "42501":
      return "project_access";
    case "53100":
      return "project_disk";
    case "40001": // serialization failure
    case "40P01": // deadlock
    case "55P03": // lock unavailable
      return "project_busy";
    case "23505":
    case "23503":
    case "23514":
      return "project_constraint";
    default:
      return null;
  }
}

export class GrowthStorageError extends Error {
  readonly issue:
    | "project_schema"
    | "project_column"
    | "project_function"
    | "project_access"
    | "project_disk"
    | "project_busy"
    | "project_constraint"
    | null;

  constructor(operation: string, error: unknown) {
    super(`${operation} failed`);
    this.issue = category(error);
  }
}
