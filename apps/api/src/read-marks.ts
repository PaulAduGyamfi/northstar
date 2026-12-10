// Which requests' contents this server has served to Paul's session, by lowercase request id, with
// when (NS-390 slice 3: a cover letter Northstar drafted, as NS-365 does for a rule-banked answer).
// A request whose content Paul must read first is approved only within `maxAgeMs` of it being
// served. In memory only: a restart forgets them, so Paul shows it again. The oldest mark goes
// first once there are more than `max`.
export type ReadMarks = {
  mark: (requestId: string) => void;
  wasRead: (requestId: string) => boolean;
};

export function createReadMarks(
  now: () => number = Date.now,
  maxAgeMs = 30 * 60 * 1000,
  max = 500,
): ReadMarks {
  const marks = new Map<string, number>();
  return {
    mark: (requestId) => {
      const id = requestId.toLowerCase();
      marks.delete(id);
      marks.set(id, now());
      if (marks.size > max) {
        const oldest = marks.keys().next().value;
        if (oldest !== undefined) marks.delete(oldest);
      }
    },
    wasRead: (requestId) => {
      const at = marks.get(requestId.toLowerCase());
      return at !== undefined && now() - at <= maxAgeMs;
    },
  };
}
