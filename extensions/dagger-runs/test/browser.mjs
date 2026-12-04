import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { RunManager } from "../lib/manager.mjs";
import { createPanel } from "../lib/extension-core.mjs";
import { traces, span, logs, traceId } from "./helpers.mjs";

// Optional developer-only dependency; no browser code is loaded by the extension.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const directory = await fs.mkdtemp(path.join(tmpdir(), "dagger-runs-browser-"));
const manager = new RunManager({ directory });
await manager.init();
let browser, panel;
try {
  for (const [version, index] of [["v0.21.11", 1], ["v1.0.0-beta.21", 2]]) {
    const fixture = JSON.parse(await fs.readFile(new URL(`./fixtures/${version}.json`, import.meta.url)));
    const capture = fixture.captures[index];
    const { runId, endpoint } = await manager.external({ cwd: directory });
    const raw = manager.require(runId);
    raw.cwd = "/workspace/sample-pipeline";
    raw.version = version;
    for (const signal of ["traces", "logs"]) {
      const response = await fetch(`${endpoint}/v1/${signal}`, { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(capture[signal]) });
      assert.equal(response.status, 200);
    }
    const spans = Object.values(raw.spans);
    raw.command = spans.find((s) => !s.parentId)?.name || "Recorded Dagger run";
    raw.startedAt = Math.min(...spans.map((s) => s.start));
    await manager.finish(runId, capture.operation === "Fail" ? "failed" : "succeeded");
    raw.endedAt = Math.max(...spans.map((s) => s.end ?? s.start));
    delete raw.lastTelemetryAt;
    manager.notify(raw);
  }
  const failed = manager.list().find((r) => r.status === "failed");
  panel = await createPanel(manager, { runId: failed.id, cwd: "/workspace/sample-pipeline" });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 1100 }, colorScheme: "dark", timezoneId: "America/Los_Angeles" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(panel.url);
  await page.waitForFunction(() => document.getElementById("logs").textContent.includes("expected 42, got 41"));
  const numericDate = /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}$/;
  for (const date of await page.locator(".history-item time, #run-dates time").all()) {
    assert.match(await date.textContent(), numericDate);
    assert.equal(await date.getAttribute("title"), await date.textContent());
  }
  for (const label of await page.locator("#compare option").allTextContents()) {
    if (label !== "No comparison") assert.match(label, / · \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2} · /);
    assert.doesNotMatch(label, /GMT|UTC|America\/|Asia\//);
  }
  const apiState = await (await fetch(new URL("state", panel.url))).json();
  assert.equal(apiState.run.startedAt, failed.startedAt);
  assert.equal(apiState.run.endedAt, failed.endedAt);
  assert.match(await page.locator("#run-dates").textContent(), /Started.*Finished/);
  assert.equal(await page.locator("#run-dates time").count(), 2);
  assert.equal(await page.locator("#telemetry-status").textContent(), "Telemetry received; last update time was not recorded.");
  assert.ok((await page.locator(".tree-row.selected .operation").textContent()).includes("withExec"), "Auto-focus must select the error_origin operation with logs");
  assert.ok(await page.locator("#logs .ansi-red").count(), "ANSI stderr must render with a safe color span");
  await page.locator("#tree").focus();
  await page.keyboard.press("Home"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowRight");
  await page.locator("#failure").click();
  await page.waitForFunction(() => document.getElementById("logs").textContent.includes("expected 42, got 41"));
  if (process.env.DAGGER_RUNS_SCREENSHOT) {
    await fs.mkdir(path.dirname(process.env.DAGGER_RUNS_SCREENSHOT), { recursive: true });
    await page.screenshot({ path: process.env.DAGGER_RUNS_SCREENSHOT, fullPage: true });
  }
  await page.emulateMedia({ colorScheme: "light" });
  assert.notEqual(await page.locator("body").evaluate((e) => getComputedStyle(e).backgroundColor), "rgb(13, 17, 23)");
  await page.locator("#compare").selectOption({ index: 1 });
  await page.waitForFunction(() => document.getElementById("comparison").textContent.includes("Total:"));
  // Replay 2,500 spans to test actual DOM virtualization, not just ingestion speed.
  const large = await manager.external({ cwd: process.cwd() });
  await fetch(`${large.endpoint}/v1/traces`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(traces(...Array.from({ length: 2500 }, (_, i) =>
      span((i + 1).toString(16), i ? { parentSpanId: "1".padStart(16, "0") } : {})))) });
  await manager.finish(large.runId, "succeeded");
  await page.waitForFunction(() => [...document.querySelectorAll(".history-item")].some((e) => e.textContent.includes("External terminal")));
  await page.getByRole("button", { name: /External terminal export/ }).click();
  await page.waitForFunction(() => document.querySelector(".metric strong")?.textContent === "2500");
  assert.ok(await page.locator(".tree-row").count() < 40, "Large trees must not create one DOM row per span");
  await page.locator("#tree").focus(); await page.keyboard.press("End");
  await page.waitForFunction(() => document.querySelector(".tree-row.selected")?.textContent.includes("span 9c4"));
  assert.ok(await page.locator(".tree-row").count() < 40);
  await page.locator("#cwd").fill("/edited");
  await page.locator("#command").fill("dagger call edited");
  panel.updateInput({ runId: failed.id, cwd: "/reopened", command: "dagger call reopened" });
  await page.waitForFunction(() => document.getElementById("cwd").value === "/reopened" &&
    document.getElementById("command").value === "dagger call reopened" &&
    document.getElementById("run-status").textContent === "failed");
  assert.ok((await page.locator("#run-name").textContent()).includes("Fail"));
  panel.updateInput({ runId: large.runId });
  await page.waitForFunction(() => document.querySelector(".metric strong")?.textContent === "2500");
  const live = await manager.external({ cwd: process.cwd(), command: "External live receiver verification" });
  const raw = manager.require(live.runId);
  raw.cwd = "/workspace/sample-pipeline";
  raw.startedAt = Date.parse("2026-03-01T00:30:45Z");
  manager.notify(raw);
  panel.updateInput({ runId: live.runId });
  await page.waitForFunction(() => document.getElementById("run-name").textContent === "External live receiver verification");
  assert.equal(await page.locator("#run-dates dd").nth(1).textContent(), "In progress");
  assert.equal(await page.locator(".history-item.active time").textContent(), "28/02/2026 16:30:45");
  assert.equal(await page.locator("#run-dates time").textContent(), "28/02/2026 16:30:45");
  assert.match(await page.locator(".history-item.active").getAttribute("title"), /^Started: 28\/02\/2026 16:30:45\nFinished: In progress$/);
  assert.match(await page.locator("#progress-activity").textContent(), /Waiting for telemetry/);
  const tokyo = await browser.newPage({ timezoneId: "Asia/Tokyo" });
  await tokyo.goto(panel.url);
  await tokyo.waitForFunction(() => document.getElementById("run-dates").textContent.includes("01/03/2026 09:30:45"));
  assert.equal(await tokyo.locator(".history-item.active time").textContent(), "01/03/2026 09:30:45");
  await tokyo.close();
  raw.startedAt = Date.now();
  manager.notify(raw);
  await page.locator("#compare").selectOption("");
  const post = async (signal, payload) => {
    const response = await fetch(`${live.endpoint}/v1/${signal}`, { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    assert.equal(response.status, 200);
  };
  const start = BigInt(Date.now()) * 1_000_000n;
  const liveSpan = span("a", { name: "Streaming build operation", startTimeUnixNano: String(start), endTimeUnixNano: "0" });
  await post("traces", traces(liveSpan));
  await page.waitForFunction(() => document.getElementById("progress-counts").textContent.includes("0 completed · 1 running"));
  await page.getByRole("treeitem", { name: /Streaming build operation/ }).click();
  await post("logs", logs({ traceId, spanId: liveSpan.spanId, body: { stringValue: "Live output before completion\n" } }));
  await page.waitForFunction(() => document.getElementById("logs").textContent.includes("Live output before completion"));
  assert.match(await page.locator("#telemetry-status").textContent(), /^Last telemetry: \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2} · /);
  assert.doesNotMatch(await page.locator("#telemetry-status").textContent(), /GMT|UTC|America\/|Asia\//);
  const before = await page.locator(".tree-row .timing > span").textContent();
  await page.waitForFunction((previous) => document.querySelector(".tree-row .timing > span")?.textContent !== previous, before);
  if (process.env.DAGGER_RUNS_SCREENSHOT) {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: process.env.DAGGER_RUNS_SCREENSHOT.replace(/\.png$/, "-live.png"), fullPage: true });
  }
  await post("traces", traces({ ...liveSpan, endTimeUnixNano: String(start + 1_000_000_000n) }));
  await page.waitForFunction(() => document.getElementById("progress-counts").textContent.includes("1 completed · 0 running"));
  assert.equal(await page.locator("#run-status").textContent(), "running", "An external receiver stays open for parallel suites");
  await page.locator("#finish-failed").click();
  await page.waitForFunction(() => document.getElementById("run-status").textContent === "failed");
  assert.notEqual(await page.locator("#run-dates dd").nth(1).textContent(), "In progress");
  raw.endedAt = null;
  manager.notify(raw);
  await page.waitForFunction(() => [...document.querySelectorAll("#run-dates dd")][1]?.textContent === "Not recorded");
  assert.deepEqual(errors, []);
  process.stdout.write("Browser verification passed: local dd/MM/yyyy HH:mm:ss across day boundaries, no visible timezone labels, unchanged API timestamps, absent end time, SSE live progress/status/logs, manual external failure, root-cause auto-focus, ANSI logs, keyboard navigation, light/dark, comparison, and 2,500-span virtualization.\n");
} finally {
  if (browser) await browser.close();
  if (panel) await panel.close();
  await manager.close(); await manager.saveQueue;
  await fs.rm(directory, { recursive: true, force: true });
}
