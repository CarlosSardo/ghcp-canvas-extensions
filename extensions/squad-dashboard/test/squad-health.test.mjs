import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { createSquadHealthReader } from '../lib/squad-health.mjs';

const nativeReport = {
  schema: 'squad-health/v1',
  metadata: {
    cliVersion: '2.0.0',
    sdkVersion: '2.0.0',
    stateBackend: 'local',
    resolvedTeamDir: '/repo',
    resolvedTeamRoot: '/repo',
    resolvedSquadDir: '/repo/.squad',
    bridgeVersion: '2.0.0',
    launchMode: 'cli',
  },
  status: 'pass',
  checks: [{ id: 'team', status: 'pass', message: 'team.md is valid (10 members)' }],
};
const timestamp = Date.parse('2026-12-04T12:00:00Z');

function readerFor(error, stdout, options = {}) {
  return createSquadHealthReader({
    now: () => timestamp,
    execFile: (_file, _args, _options, callback) => callback(error, stdout, ''),
    ...options,
  });
}

test('normalizes native v2 health and executes only the installed local command', async () => {
  let calls = 0;
  const read = readerFor(null, '', {
    execFile(file, args, options, callback) {
      calls++;
      assert.equal(file, 'squad');
      assert.deepEqual(args, ['health', '--json']);
      assert.deepEqual(options, {
        cwd: resolve('project with spaces;echo unsafe'),
        shell: false,
        windowsHide: true,
        encoding: 'utf8',
        timeout: 3_000,
        maxBuffer: 256 * 1024,
      });
      callback(null, JSON.stringify({
        ...nativeReport,
        ignored: 'not exposed',
        metadata: { ...nativeReport.metadata, ignored: 'not exposed' },
        checks: nativeReport.checks.map(check => ({ ...check, ignored: 'not exposed' })),
      }));
    },
  });
  assert.deepEqual(await read('project with spaces;echo unsafe'), {
    state: 'ready', ...nativeReport, fetchedAt: new Date(timestamp).toISOString(),
  });
  assert.equal(calls, 1);
});

test('preserves valid failing health reports on nonzero process exit', async () => {
  const report = {
    ...nativeReport,
    status: 'fail',
    checks: [{ id: 'team', status: 'fail', message: 'team.md is missing' }],
  };
  const read = readerFor(Object.assign(new Error('exit 1'), { code: 1 }), JSON.stringify(report));
  assert.deepEqual(await read('/repo'), {
    state: 'ready', ...report, fetchedAt: new Date(timestamp).toISOString(),
  });
});

test('reports missing executable as unavailable and caches the result', async () => {
  let calls = 0;
  const read = readerFor(null, '', {
    execFile(_file, _args, _options, callback) {
      calls++;
      callback(Object.assign(new Error('spawn squad ENOENT'), { code: 'ENOENT' }), '');
    },
  });
  const result = await read('/repo');
  assert.equal(result.state, 'unavailable');
  assert.match(result.error, /not found/);
  assert.equal(await read('/repo'), result);
  assert.equal(calls, 1);
});

test('rejects malformed, unsupported, and incomplete health reports explicitly', async () => {
  for (const [stdout, message] of [
    ['', /malformed JSON/],
    ['not json', /malformed JSON/],
    ['null', /unsupported schema/],
    [JSON.stringify({ ...nativeReport, schema: 'squad-health/v2' }), /unsupported schema/],
    [JSON.stringify({ ...nativeReport, checks: {} }), /invalid squad-health/],
    [JSON.stringify({ ...nativeReport, status: null }), /invalid squad-health/],
    [JSON.stringify({ ...nativeReport, checks: [{ id: 'team' }] }), /invalid squad-health/],
  ]) {
    const result = await readerFor(null, stdout)('/repo');
    assert.equal(result.state, 'error');
    assert.match(result.error, message);
  }
});

test('timeouts and output overflow stay errors even when stdout contains valid JSON', async () => {
  for (const [error, message] of [
    [Object.assign(new Error('killed'), { killed: true, signal: 'SIGTERM' }), /timed out/],
    [Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }), /timed out/],
    [Object.assign(new Error('too big'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true }), /256 KiB/],
  ]) {
    const result = await readerFor(error, JSON.stringify(nativeReport))('/repo');
    assert.equal(result.state, 'error');
    assert.match(result.error, message);
  }
  const oversized = JSON.stringify({ ...nativeReport, padding: 'é'.repeat(140_000) });
  const result = await readerFor(null, oversized)('/repo');
  assert.equal(result.state, 'error');
  assert.match(result.error, /256 KiB/);
});

test('normalizes other execution errors and synchronous executor failures', async () => {
  const error = Object.assign(new Error('permission denied'), { code: 'EACCES' });
  for (const read of [
    readerFor(error, ''),
    readerFor(null, '', { execFile() { throw error; } }),
  ]) {
    const result = await read('/repo');
    assert.equal(result.state, 'error');
    assert.match(result.error, /permission denied/);
  }
});

test('shares concurrent work, including force refreshes, and isolates project roots', async () => {
  const callbacks = [];
  const read = readerFor(null, '', {
    execFile(_file, _args, options, callback) {
      callbacks.push({ cwd: options.cwd, callback });
    },
  });
  const first = read('/repo');
  const concurrent = read('/repo/.');
  const forced = read('/repo', { force: true });
  const other = read('/other');
  assert.equal(callbacks.length, 2);
  callbacks[0].callback(null, JSON.stringify(nativeReport));
  callbacks[1].callback(null, JSON.stringify(nativeReport));
  const result = await first;
  assert.equal(await concurrent, result);
  assert.equal(await forced, result);
  assert.notEqual(await other, result);
  assert.equal(await read('/repo'), result);

  const refresh = read('/repo', { force: true });
  const sharedRefresh = read('/repo');
  const forcedRefresh = read('/repo', { force: true });
  assert.equal(callbacks.length, 3);
  callbacks[2].callback(null, JSON.stringify(nativeReport));
  const refreshed = await refresh;
  assert.notEqual(refreshed, result);
  assert.equal(await sharedRefresh, refreshed);
  assert.equal(await forcedRefresh, refreshed);
});

test('cache TTL starts at completion and expires at 30 seconds', async () => {
  let time = timestamp;
  let calls = 0;
  let callback;
  const read = createSquadHealthReader({
    now: () => time,
    execFile(_file, _args, _options, done) { calls++; callback = done; },
  });
  const pending = read('/repo');
  time += 2_000;
  callback(null, JSON.stringify(nativeReport));
  const first = await pending;
  assert.equal(first.fetchedAt, new Date(time).toISOString());
  time += 29_999;
  assert.equal(await read('/repo'), first);
  assert.equal(calls, 1);
  time += 1;
  const expired = read('/repo');
  assert.equal(calls, 2);
  callback(null, JSON.stringify(nativeReport));
  assert.notEqual(await expired, first);
});

test('accepts custom cache and timeout bounds and never runs without a project root', async () => {
  let time = timestamp;
  let calls = 0;
  const read = readerFor(null, '', {
    now: () => time,
    ttlMs: 100,
    timeoutMs: 50,
    execFile(_file, _args, options, callback) {
      calls++;
      assert.equal(options.timeout, 50);
      callback(null, JSON.stringify(nativeReport));
    },
  });
  for (const root of [undefined, '', '  ']) {
    const result = await read(root);
    assert.equal(result.state, 'error');
    assert.match(result.error, /project root/);
  }
  assert.equal(calls, 0);
  const first = await read('/repo');
  time += 100;
  assert.notEqual(await read('/repo'), first);
  assert.equal(calls, 2);
});
