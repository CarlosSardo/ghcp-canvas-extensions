import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  normalizeAgentKey,
  parseTeamMarkdown,
  readSquadFiles,
  resolveProjectRoot,
  watchSquadFiles,
} from '../lib/squad-files.mjs';
import { makeScratch } from './helpers/scratch.mjs';
import { waitFor } from './helpers/wait.mjs';

const FIXTURE_TEAM_MD = `# Squad Team

> 01

## Coordinator

| Name | Role | Notes |
|------|------|-------|
| Squad | Coordinator | Routes work, enforces handoffs and reviewer gates. |

## Members

| Name | Role | Charter | Status |
|------|------|---------|--------|
| Lead | Lead | .squad/agents/lead/charter.md | 🏗️ Lead |
| Gameplay | Game Logic | .squad/agents/gameplay/charter.md | 🎮 Game Logic |
| Frontend | Frontend Dev | .squad/agents/frontend/charter.md | ⚛️ Frontend |
| Audio | Audio Dev | .squad/agents/audio/charter.md | 🔊 Audio |
| Tester | Tester | .squad/agents/tester/charter.md | 🧪 Tester |
| Scribe | Session Logger | .squad/agents/scribe/charter.md | 📋 Scribe |
| Ralph | Work Monitor | .squad/agents/ralph/charter.md | 🔄 Monitor |
| Fact Checker | Fact Checker | .squad/agents/fact-checker/charter.md | 🔍 Verifier |
| Carlos Sardo | Dev Lead | — | 👤 Human |

## Coding Agent

<!-- copilot-auto-assign: false -->

| Name | Role | Charter | Status |
|------|------|---------|--------|
| @copilot | Coding Agent | — | 🤖 Coding Agent |

### Capabilities

**🟢 Good fit — auto-route when enabled:**
- Test coverage (adding missing tests, fixing flaky tests)
`;

async function makeTempDir(prefix) {
  const scratch = await makeScratch(prefix.replace(/-$/, ''));
  return scratch;
}

async function pathExists(pathname) {
  try {
    await access(pathname);
    return true;
  } catch {
    return false;
  }
}

test('makeScratch cleanup removes per-process subroots and shared root after concurrent cleanup', async () => {
  const first = await makeScratch('concurrent');
  const second = await makeScratch('concurrent');
  const firstSubroot = join(first.dir, '..');
  const secondSubroot = join(second.dir, '..');

  assert.notEqual(firstSubroot, secondSubroot, 'each scratch allocation should get an isolated subroot');
  assert.equal(await pathExists(first.dir), true);
  assert.equal(await pathExists(second.dir), true);

  await Promise.all([first.cleanup(), second.cleanup()]);
  await Promise.all([first.cleanup(), second.cleanup()]);

  assert.equal(await pathExists(first.dir), false);
  assert.equal(await pathExists(second.dir), false);
  assert.equal(await pathExists(firstSubroot), false);
  assert.equal(await pathExists(secondSubroot), false);
});

test('normalizeAgentKey strips symbols, colon tasks, accents, and extra spacing', () => {
  assert.equal(normalizeAgentKey('Fact Checker'), 'fact-checker');
  assert.equal(normalizeAgentKey('⚛️ Frontend: Building UI'), 'frontend');
  assert.equal(normalizeAgentKey('  José   Álvarez  '), 'jose-alvarez');
  assert.equal(normalizeAgentKey('  🔍  Fact   Checker : verifying evidence  '), 'fact-checker');
});

test('parseTeamMarkdown parses members, human roster entries, and the coding agent', () => {
  const parsed = parseTeamMarkdown(FIXTURE_TEAM_MD);
  assert.ok(Array.isArray(parsed.roster));

  const byId = new Map(parsed.roster.map((member) => [member.id, member]));
  assert.deepEqual(
    { name: byId.get('fact-checker')?.name, role: byId.get('fact-checker')?.role, kind: byId.get('fact-checker')?.kind },
    { name: 'Fact Checker', role: 'Fact Checker', kind: 'member' },
  );

  assert.deepEqual(
    { name: byId.get('carlos-sardo')?.name, role: byId.get('carlos-sardo')?.role, kind: byId.get('carlos-sardo')?.kind },
    { name: 'Carlos Sardo', role: 'Dev Lead', kind: 'human' },
  );

  assert.equal(parsed.codingAgent?.id, 'copilot');
  assert.equal(parsed.codingAgent?.name, '@copilot');
  assert.equal(parsed.codingAgent?.kind, 'coding');
});

test('v2 built-in support agents remain visible and duplicate member ids are deduped', () => {
  const parsed = parseTeamMarkdown(`${FIXTURE_TEAM_MD}
## Built-in Support Agents

| Name | Role | Status |
| --- | --- | --- |
| Scribe | Session Logger | Silent |
| Rai | RAI Reviewer | Active |
`);
  assert.equal(parsed.roster.filter(({ id }) => id === 'scribe').length, 1);
  assert.equal(parsed.roster.find(({ id }) => id === 'rai').role, 'RAI Reviewer');
});

test('v2 provenance and workstreams expose membership separately from live status', async (t) => {
  const scratch = await makeScratch('v2-context');
  t.after(scratch.cleanup);
  const squad = join(scratch.dir, '.squad');
  await mkdir(squad);
  await writeFile(join(squad, 'team.md'), FIXTURE_TEAM_MD);
  await writeFile(join(squad, 'casting-registry.json'), JSON.stringify({
    schema: 'squad-agent-provenance/v1', schema_version: 1, revision: 3, generated_at: '2026-12-04T10:00:00Z',
    agents: {
      lead: { display_name: 'Lead', persistent_name: 'Lead', role: 'Architect', universe: 'descriptive', status: 'active', created_at: '2026-12-04T10:00:00Z', updated_at: '2026-12-04T10:00:00Z' },
      former: { display_name: 'Former', persistent_name: 'Former', role: 'Tester', universe: 'descriptive', status: 'retired', created_at: '2026-12-04T10:00:00Z', updated_at: '2026-12-04T10:00:00Z', retired_at: '2026-12-04T10:00:00Z' },
      invalid: { display_name: 'Invalid', status: 'working' },
    },
  }));
  await writeFile(join(squad, 'workstreams.json'), JSON.stringify({
    defaultWorkflow: 'direct',
    workstreams: [{ name: 'dashboard', labelFilter: 'team:dashboard', folderScope: ['extensions/squad-dashboard'] }],
  }));
  const snapshot = await readSquadFiles(scratch.dir);
  assert.equal(snapshot.team.provenance.revision, 3);
  assert.equal(snapshot.team.provenance.completeness, 'partial');
  assert.deepEqual(snapshot.team.provenance.agents.map(({ status }) => status), ['active', 'retired']);
  assert.equal(snapshot.team.workstreams[0].workflow, 'direct');
  assert.deepEqual(snapshot.team.workstreams[0].folderScope, ['extensions/squad-dashboard']);
  assert.ok(snapshot.errors.some((error) => error.includes('invalid agent record')));
  assert.equal(snapshot.roster.some(({ id }) => id === 'former'), false, 'retired provenance must not become current roster');
  assert.equal(snapshot.roster.find(({ id }) => id === 'lead').role, 'Architect', 'versioned registry takes precedence over Markdown');
});

test('v2 context rejects unknown schemas, oversized/symlink files and falls back only for absent workstreams', async (t) => {
  const scratch = await makeScratch('v2-invalid');
  t.after(scratch.cleanup);
  const squad = join(scratch.dir, '.squad');
  await mkdir(squad);
  await writeFile(join(squad, 'team.md'), FIXTURE_TEAM_MD);
  await writeFile(join(squad, 'casting-registry.json'), '{"schema":"future","agents":{}}');
  await writeFile(join(squad, 'streams.json'), JSON.stringify({ workstreams: [{ name: 'legacy', labelFilter: 'team:legacy' }] }));
  let snapshot = await readSquadFiles(scratch.dir);
  assert.equal(snapshot.team.provenance, null);
  assert.equal(snapshot.team.workstreams[0].name, 'legacy');
  assert.ok(snapshot.errors.some((error) => error.includes('unsupported provenance schema')));

  await writeFile(join(squad, 'workstreams.json'), 'x'.repeat(256 * 1024 + 1));
  snapshot = await readSquadFiles(scratch.dir);
  assert.deepEqual(snapshot.team.workstreams, [], 'invalid canonical config must not silently use older config');
  assert.ok(snapshot.errors.some((error) => error.includes('256 KiB')));

  await writeFile(join(scratch.dir, 'outside.json'), '{"workstreams":[{"name":"outside"}]}');
  await unlink(join(squad, 'workstreams.json'));
  await symlink('../outside.json', join(squad, 'workstreams.json'));
  snapshot = await readSquadFiles(scratch.dir);
  assert.deepEqual(snapshot.team.workstreams, []);
  assert.ok(snapshot.errors.some((error) => error.includes('must be a regular file')));
});

test('a v2 provenance-only project resolves without executing typed config or requiring Markdown roster', async (t) => {
  const scratch = await makeScratch('v2-registry-only');
  t.after(scratch.cleanup);
  await mkdir(join(scratch.dir, '.squad'));
  await writeFile(join(scratch.dir, '.squad/casting-registry.json'), JSON.stringify({
    schema: 'squad-agent-provenance/v1', schema_version: 1, revision: 1, generated_at: '2026-12-04T10:00:00Z', agents: {},
  }));
  await writeFile(join(scratch.dir, 'squad.config.ts'), 'throw new Error("never execute config")');
  assert.equal(await resolveProjectRoot({ projectPath: scratch.dir }), scratch.dir);
  const snapshot = await readSquadFiles(scratch.dir);
  assert.equal(snapshot.noSquad, false);
  assert.deepEqual(snapshot.roster, []);
  assert.equal(snapshot.team.provenance.revision, 1);
});

test('resolveProjectRoot walks upward to .squad/team.md and falls back to process cwd', async () => {
  const rootScratch = await makeTempDir('root-');
  const absentScratch = await makeTempDir('absent-');
  const root = rootScratch.dir;
  const nested = join(root, 'a/b/c');
  const absent = absentScratch.dir;
  await mkdir(join(root, '.squad'), { recursive: true });
  await mkdir(nested, { recursive: true });
  await writeFile(join(root, '.squad/team.md'), FIXTURE_TEAM_MD);

  try {
    assert.equal(await resolveProjectRoot({ projectPath: nested }), root);
    assert.equal(await resolveProjectRoot({ projectPath: absent }), await resolveProjectRoot({ cwd: process.cwd() }));
  } finally {
    await rootScratch.cleanup();
    await absentScratch.cleanup();
  }
});

test('readSquadFiles reads a partial .squad fixture, caps summaries, and parses dashboard pricing', async () => {
  const scratch = await makeTempDir('read-');
  const root = scratch.dir;
  try {
    await mkdir(join(root, '.squad/decisions/inbox'), { recursive: true });
    await mkdir(join(root, '.squad/orchestration-log'), { recursive: true });
    await mkdir(join(root, '.squad/log'), { recursive: true });
    await mkdir(join(root, '.squad/agents/tester'), { recursive: true });
    await mkdir(join(root, '.squad/identity'), { recursive: true });
    await writeFile(join(root, '.squad/team.md'), FIXTURE_TEAM_MD);
    await writeFile(join(root, '.squad/dashboard.json'), JSON.stringify({ usdPerAiu: 2.75 }));
    await writeFile(join(root, '.squad/decisions.md'), '# Decisions\n');
    await writeFile(join(root, '.squad/decisions/inbox/test.md'), '### Inbox\n');
    await writeFile(join(root, '.squad/orchestration-log/001.md'), `# Heading\n${'x'.repeat(8_000)}`);
    await writeFile(join(root, '.squad/log/001.md'), 'log\n');
    await writeFile(join(root, '.squad/agents/tester/history.md'), 'history\n');
    await writeFile(join(root, '.squad/identity/now.md'), 'identity\n');

    const full = await readSquadFiles(root, { maxItems: 10 });
    assert.ok(full && typeof full === 'object');
    assert.ok(Array.isArray(full.roster), 'SquadFilesSnapshot includes parsed roster');
    assert.equal(full.roster.some((member) => member.id === 'tester'), true);
    assert.equal(full.pricingUsdPerAiu, 2.75);
    assert.equal(full.activity.some((item) => item.text === 'Heading'), true);

    const partialScratch = await makeTempDir('partial-');
    const partial = partialScratch.dir;
    await mkdir(join(partial, '.squad'), { recursive: true });
    await writeFile(join(partial, '.squad/team.md'), FIXTURE_TEAM_MD);
    const partialSnapshot = await readSquadFiles(partial, { maxItems: 10 });
    assert.ok(partialSnapshot && typeof partialSnapshot === 'object');
    assert.ok(Array.isArray(partialSnapshot.roster));
    await partialScratch.cleanup();
  } finally {
    await scratch.cleanup();
  }
});

test('watchSquadFiles emits classified events, supports pause/resume, and close stops delivery', { timeout: 10000 }, async () => {
  const scratch = await makeTempDir('watch-');
  const root = scratch.dir;
  const events = [];
  let watcher;
  try {
    await mkdir(join(root, '.squad/orchestration-log'), { recursive: true });
    watcher = watchSquadFiles(root, (fileEvent) => events.push(fileEvent));

    await writeFile(join(root, '.squad/orchestration-log/001.md'), 'spawned frontend\n');
    const first = await waitFor(
      () => events.find((fileEvent) => fileEvent.path?.endsWith('.squad/orchestration-log/001.md') || fileEvent.path?.endsWith('orchestration-log/001.md')),
      { timeout: 7000 },
    );
    assert.equal(first.kind, 'orchestration-log');
    assert.match(first.type, /^file\.(created|changed)$/);
    assert.equal(typeof first.timestamp, 'string');

    watcher.pause();
    const countBeforePauseWrite = events.length;
    await writeFile(join(root, '.squad/orchestration-log/002.md'), 'paused\n');
    await assert.rejects(
      waitFor(() => events.length > countBeforePauseWrite, { timeout: 500, interval: 25 }),
      /Timed out/,
    );
    assert.equal(events.length, countBeforePauseWrite);

    watcher.resume();
    await writeFile(join(root, '.squad/orchestration-log/003.md'), 'resumed\n');
    const resumed = await waitFor(
      () => events.find((fileEvent) => fileEvent.path?.endsWith('.squad/orchestration-log/003.md') || fileEvent.path?.endsWith('orchestration-log/003.md')),
      { timeout: 7000 },
    );
    assert.equal(resumed.kind, 'orchestration-log');

    watcher.close();
    const countAfterClose = events.length;
    await writeFile(join(root, '.squad/orchestration-log/004.md'), 'should not be delivered\n');
    await assert.rejects(
      waitFor(() => events.length > countAfterClose, { timeout: 750, interval: 25 }),
      /Timed out/,
    );
    assert.equal(events.length, countAfterClose);
  } finally {
    watcher?.close?.();
    await scratch.cleanup();
  }
});
