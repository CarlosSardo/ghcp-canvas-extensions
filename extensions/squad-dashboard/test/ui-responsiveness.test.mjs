import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { collectErrors, launchBrowser, serveDir } from './helpers/browser.mjs';

const uiRoot = fileURLToPath(new URL('../ui/', import.meta.url));
const fixture = JSON.parse(await readFile(new URL('../ui/demo-snapshot.json', import.meta.url), 'utf8'));

async function openDashboard(t, initial = fixture, failFirst = false) {
  const browser = await launchBrowser(t);
  if (!browser) return null;
  t.after(() => browser.close());
  const server = await serveDir(uiRoot);
  t.after(() => server.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  t.after(() => page.close());
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor() {
        super();
        window.testSource = this;
        queueMicrotask(() => this.dispatchEvent(new Event('open')));
      }
      close() {}
    };
  });
  let requests = 0;
  await page.route('**/api/snapshot', (route) => route.fulfill({
    status: failFirst && requests++ === 0 ? 503 : 200,
    contentType: 'application/json',
    body: JSON.stringify(initial),
  }));
  await page.goto(server.url);
  return page;
}

async function send(page, payload, event = 'delta') {
  await page.evaluate(async ({ payload, event }) => {
    window.testSource.dispatchEvent(new MessageEvent(event, { data: JSON.stringify(payload) }));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, { payload, event });
}

test('live delta bursts avoid roster moves and hidden insight mutations while preserving focus', { timeout: 20000 }, async (t) => {
  const page = await openDashboard(t);
  if (!page) return;
  const errors = collectErrors(page);
  await page.waitForSelector('[data-agent-id="lead"]');
  await page.focus('[data-agent-id="lead"]');
  const before = await page.locator('#agents-grid > *').evaluateAll((nodes) => nodes.map((node) => node.dataset.agentId));
  const counts = await page.evaluate(async () => {
    window.originalLead = document.querySelector('[data-agent-id="lead"]');
    const counts = { gridChildList: 0, hiddenInsights: 0 };
    const observers = [
      new MutationObserver((records) => counts.gridChildList += records.length),
      new MutationObserver((records) => counts.hiddenInsights += records.length),
    ];
    observers[0].observe(document.querySelector('#agents-grid'), { childList: true });
    for (const id of ['prompts', 'session', 'activity']) {
      observers[1].observe(document.querySelector('#panel-' + id), { childList: true, attributes: true, characterData: true, subtree: true });
    }
    for (let i = 0; i < 10; i++) {
      window.testSource.dispatchEvent(new MessageEvent('delta', { data: JSON.stringify({ type: 'batch', items: [
        { type: 'agent.updated', agent: { id: 'lead', currentTask: 'Benchmark task ' + i } },
        { type: 'usage.updated', usage: { session: { inputTokens: 1000 + i, outputTokens: 20, totalTokens: 1020 + i } } },
      ] }) }));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    observers.forEach((observer) => observer.disconnect());
    return counts;
  });
  t.diagnostic(`10 demo-fixture delta batches: ${JSON.stringify(counts)}`);
  assert.deepEqual(counts, { gridChildList: 0, hiddenInsights: 0 });
  assert.deepEqual(await page.locator('#agents-grid > *').evaluateAll((nodes) => nodes.map((node) => node.dataset.agentId)), before);
  assert.equal(await page.evaluate(() => document.activeElement === window.originalLead), true);
  assert.match(await page.locator('[data-agent-id="lead"]').innerText(), /Benchmark task 9/);

  await send(page, { type: 'agent.updated', agent: { id: 'lead', status: 'failed' } });
  assert.equal(await page.evaluate(() => document.activeElement === window.originalLead), true, 'real status reordering must retain card focus');
  assert.equal(await page.locator('[data-agent-id="lead"]').getAttribute('data-status'), 'failed');
  assert.match(await page.locator('[data-count="failed"]').innerText(), /^[1-9]/);
  await page.evaluate(() => { document.querySelector('#agents-grid').moveBefore = undefined; });
  await send(page, { type: 'agent.updated', agent: { id: 'lead', status: 'working' } });
  assert.equal(await page.evaluate(() => document.activeElement === window.originalLead), true, 'older hosts must restore focus after a necessary DOM move');
  await page.click('#tab-session');
  await page.waitForSelector('#session-summary .summary-tile');
  assert.equal(await page.locator('#session-summary .summary-tile strong').first().innerText(), '1.0k', 'previously hidden tab must show latest usage');
  await page.click('#tab-prompts');
  await page.waitForSelector('#prompts-list > li');
  assert.ok(await page.locator('#prompts-list > li').count() > 0);
  assert.deepEqual(errors, []);
});

test('agent filters combine search and status, recover from no matches, and follow live updates', { timeout: 20000 }, async (t) => {
  const page = await openDashboard(t);
  if (!page) return;
  await page.waitForSelector('[data-agent-id="lead"]');
  const totals = await page.locator('#session-totals-text').innerText();
  await page.fill('#agent-search', 'CONTRACT');
  await page.waitForFunction(() => document.querySelector('#filter-summary').textContent.startsWith('1 of'));
  assert.equal(await page.locator('#agents-grid > :visible').count(), 1);
  await page.selectOption('#agent-status', 'failed');
  await page.waitForSelector('#empty-state:not([hidden])');
  assert.equal(await page.locator('#empty-title').innerText(), 'No matching agents');
  await send(page, { type: 'agent.updated', agent: { id: 'lead', status: 'failed' } });
  assert.equal(await page.locator('#agents-grid > :visible').count(), 1);
  assert.equal(await page.locator('#empty-state').isVisible(), false);
  assert.equal(await page.locator('#session-totals-text').innerText(), totals, 'filters must not alter aggregate usage');
  await page.fill('#agent-search', '<img onerror=alert(1)>');
  await page.waitForFunction(() => document.querySelector('#filter-summary').textContent.startsWith('0 of'));
  await page.click('#clear-filters');
  await page.waitForFunction(() => document.querySelector('#clear-filters').hidden);
  assert.equal(await page.locator('#agents-grid > :visible').count(), fixture.agents.length);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'agent-search');
  assert.equal(await page.locator('html').evaluate((node) => node.classList.contains('reduced-motion')), true);
});

test('initial load failure exposes accessible retry and starts live updates after recovery', { timeout: 20000 }, async (t) => {
  const page = await openDashboard(t, fixture, true);
  if (!page) return;
  await page.waitForSelector('#load-error:not([hidden])');
  assert.equal(await page.locator('#load-error-message').getAttribute('role'), 'alert');
  assert.match(await page.locator('#load-error-message').innerText(), /failed to load/);
  await page.click('#retry-button');
  await page.waitForSelector('[data-agent-id="lead"]');
  assert.equal(await page.locator('#load-error').isVisible(), false);
  assert.equal(await page.locator('#connection-pill').getAttribute('data-state'), 'connected');
  await send(page, { type: 'agent.updated', agent: { id: 'lead', currentTask: 'Recovered live feed' } });
  assert.match(await page.locator('[data-agent-id="lead"]').innerText(), /Recovered live feed/);
});

test('Team tab shows only supplied project membership and workstream context, with honest missing states', { timeout: 20000 }, async (t) => {
  const hostile = '<img src=x onerror=alert(1)>';
  const team = {
    provenance: { schema: 'fixture', revision: 2, pairState: 'mismatch', diagnostic: `Revision mismatch ${hostile}`, agents: [
      { id: 'member-1', displayName: `Design ${hostile}`, persistentName: 'designer', role: 'Frontend', universe: 'Original', status: 'retired', updatedAt: '2026-12-01' },
    ] },
    workstreams: [{ name: 'Canvas', labelFilter: 'area:ui', folderScope: ['ui/', 'test/'], workflow: 'review', description: 'UI work' }],
    defaultWorkflow: 'standard',
    rosterSource: 'provenance-registry',
    castingHistory: { state: 'available', universeEntries: 2, assignmentSnapshots: 3 },
    runtime: {
      health: { state: 'ready', status: 'pass', metadata: { cliVersion: '2.0.0', sdkVersion: '2.0.0', stateBackend: 'local', resolvedTeamRoot: `/resolved/${hostile}` },
        checks: [{ id: 'team', status: 'pass', message: `Roster valid ${hostile}` }] },
      bridge: { state: 'ready', metadata: { bridgeVersion: '2.0.0', stateBackend: 'local' } },
    },
    extraFutureField: { keep: true },
  };
  const page = await openDashboard(t, { ...fixture, team, meta: { ...fixture.meta, errors: [`casting-registry.json: unsupported schema ${hostile}`] } });
  if (!page) return;
  const errors = collectErrors(page);
  await page.waitForSelector('[data-agent-id="lead"]');
  await page.waitForSelector('#file-diagnostics:not([hidden])');
  assert.match(await page.locator('#file-errors').innerText(), /casting-registry.json: unsupported schema <img/);
  assert.equal(await page.locator('#file-errors img').count(), 0);
  const counts = await page.locator('#summary-counts').innerText();
  assert.equal(await page.locator('#team-context').innerText(), '', 'hidden team panel is lazy');
  await page.focus('#tab-agents');
  await page.keyboard.press('End');
  await page.waitForSelector('#panel-team:not([hidden])');
  const text = await page.locator('#team-context').innerText();
  for (const literal of [hostile, 'Frontend', 'Original', 'Membership: retired', 'Default workflow: standard', 'Label filter: area:ui', 'Folder scope: ui/, test/', 'Workflow: review', 'Provenance pair: mismatch', 'Revision mismatch', 'Runtime activity comes from this session', 'Missing historical Markdown logs do not mean the team is inactive or stale',
    'CLI: 2.0.0', 'SDK: 2.0.0', 'Health: pass', 'Backend: local', 'Resolved team: /resolved/', 'team: pass', 'State bridge: ready', 'Roster source: provenance-registry', '2 universe entries', '3 assignment snapshots']) {
    assert.ok(text.includes(literal), `expected supplied context: ${literal}`);
  }
  assert.equal(await page.locator('#team-context img').count(), 0);
  assert.match(await page.locator('#runtime-pill').innerText(), /Squad 2.0.0 · local · pass/);
  assert.equal(await page.locator('#summary-counts').innerText(), counts, 'membership must never affect runtime counts');
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('#panel-agents:not([hidden])');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'tab-agents');
  await page.click('#tab-team');
  for (const context of [{ provenance: { schema: 'unsupported' }, workstreams: [] }, undefined]) {
    await send(page, { ...fixture, team: context }, 'snapshot');
    assert.match(await page.locator('#team-context').innerText(), /No supported Squad v2 team context/);
    assert.doesNotMatch(await page.locator('#team-context').innerText(), /Membership: retired|area:ui/);
  }
  assert.equal(await page.locator('#file-diagnostics').isVisible(), false, 'a successful snapshot clears resolved file diagnostics');
  await send(page, { ...fixture, team: { runtime: { health: { state: 'unavailable', error: 'Installed CLI not found' }, bridge: { state: 'unavailable' } } } }, 'snapshot');
  assert.match(await page.locator('#team-context').innerText(), /Native health: unavailable. Installed CLI not found/);
  assert.doesNotMatch(await page.locator('#team-context').innerText(), /CLI: 2.0.0/);
  await send(page, { type: 'meta.updated', meta: { errors: ['workstreams: expected a workstreams array'] } });
  assert.equal(await page.locator('#file-diagnostics').isVisible(), true);
  assert.match(await page.locator('#file-errors').innerText(), /workstreams: expected a workstreams array/);
  await send(page, { type: 'meta.updated', meta: { errors: [] } });
  assert.equal(await page.locator('#file-diagnostics').isVisible(), false);
  await page.setViewportSize({ width: 390, height: 844 });
  await send(page, { ...fixture, projectRoot: '/workspace/' + 'native-worktree-'.repeat(12), team }, 'snapshot');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'long native workspace names must not overflow mobile');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${new URL(page.url()).origin}/?demo=1`);
  await page.waitForSelector('[data-agent-id="lead"]');
  await page.click('#tab-team');
  await page.waitForSelector('#team-context .team-list');
  assert.match(await page.locator('#team-context').innerText(), /Demo registry; not live team state/);
  await page.setViewportSize({ width: 390, height: 844 });
  const width = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    requestPillRight: document.querySelector('#session-extra-pill').getBoundingClientRect().right,
  }));
  assert.ok(width.document <= width.viewport, `demo Team must fit after desktop-to-mobile resize: ${JSON.stringify(width)}`);
  assert.ok(width.requestPillRight <= width.viewport, 'the full request breakdown must wrap inside the header');
  assert.deepEqual(errors, []);
});
