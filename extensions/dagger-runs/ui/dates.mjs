export function formatTimestamp(value, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (value == null || !Number.isFinite(value)) return "Not recorded";
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "short", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    timeZoneName: "longOffset",
  }).format(value);
  return `${formatted} (${timeZone})`;
}
