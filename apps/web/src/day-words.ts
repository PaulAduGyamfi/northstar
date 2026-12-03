// A stored date or time as its calendar day in words ("Nov 23, 2026"), never a raw "2026-11-23"
// (NS-328 slice 4e). The day is read in UTC, as the server stored it; an unreadable value is
// returned as it is rather than hidden.
export function calendarDay(iso: string): string {
  const day = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return iso;
  return day.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
