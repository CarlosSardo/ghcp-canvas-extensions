import test from "node:test";
import assert from "node:assert/strict";
import { formatTimestamp } from "../ui/dates.mjs";

test("run dates use dd/MM/yyyy HH:mm:ss in the local calendar day without timezone labels", () => {
  const midnight = Date.parse("2026-12-04T00:30:45Z");
  assert.equal(formatTimestamp(midnight, "America/Los_Angeles"), "03/12/2026 16:30:45");
  assert.equal(formatTimestamp(midnight, "Asia/Tokyo"), "04/12/2026 09:30:45");
  assert.equal(formatTimestamp(Date.parse("2026-12-31T23:30:45Z"), "Asia/Tokyo"), "01/01/2027 08:30:45");
});

test("numeric dates preserve day/month order and pad midnight across leap-day boundaries", () => {
  assert.equal(formatTimestamp(Date.parse("2028-02-29T23:59:59Z"), "UTC"), "29/02/2028 23:59:59");
  assert.equal(formatTimestamp(Date.parse("2028-03-01T00:00:00Z"), "UTC"), "01/03/2028 00:00:00");
  assert.equal(formatTimestamp(Date.parse("2026-04-03T01:02:03Z"), "UTC"), "03/04/2026 01:02:03");
});

test("DST overlap displays the local clock without offsets and missing end times are not epoch dates", () => {
  assert.equal(formatTimestamp(Date.parse("2026-11-01T05:30:00Z"), "America/New_York"), "01/11/2026 01:30:00");
  assert.equal(formatTimestamp(Date.parse("2026-11-01T06:30:00Z"), "America/New_York"), "01/11/2026 01:30:00");
  for (const value of [null, undefined, NaN]) assert.equal(formatTimestamp(value), "Not recorded");
});
