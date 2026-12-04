import test from "node:test";
import assert from "node:assert/strict";
import { formatTimestamp } from "../ui/dates.mjs";

test("run dates include the local calendar day, seconds, timezone and UTC offset", () => {
  const midnight = Date.parse("2026-12-04T00:30:45Z");
  assert.equal(formatTimestamp(midnight, "America/Los_Angeles"), "03 Dec 2026, 16:30:45 GMT-08:00 (America/Los_Angeles)");
  assert.equal(formatTimestamp(midnight, "Asia/Tokyo"), "04 Dec 2026, 09:30:45 GMT+09:00 (Asia/Tokyo)");
  assert.equal(formatTimestamp(Date.parse("2026-12-31T23:30:45Z"), "Asia/Tokyo"), "01 Jan 2027, 08:30:45 GMT+09:00 (Asia/Tokyo)");
});

test("DST overlap dates remain unambiguous and missing end times are not epoch dates", () => {
  assert.match(formatTimestamp(Date.parse("2026-11-01T05:30:00Z"), "America/New_York"), /01 Nov 2026, 01:30:00 GMT-04:00/);
  assert.match(formatTimestamp(Date.parse("2026-11-01T06:30:00Z"), "America/New_York"), /01 Nov 2026, 01:30:00 GMT-05:00/);
  for (const value of [null, undefined, NaN]) assert.equal(formatTimestamp(value), "Not recorded");
});
