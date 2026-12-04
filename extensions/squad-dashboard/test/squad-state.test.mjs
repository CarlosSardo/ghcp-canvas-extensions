import test from 'node:test';
import assert from 'node:assert/strict';
import { createSquadStateReader } from '../lib/squad-state.mjs';

const metadata = {
  schema: 'squad-state-health/v1', cliVersion: '2.0.0', sdkVersion: '2.0.0',
  bridgeVersion: '2.0.0', stateBackend: 'local', resolvedSquadDir: '/repo/.squad',
};
const text = (value, isError = false) => ({ content: [{ type: 'text', text: value }], isError });
const health = (value = metadata) => text(`squad-state 2.0.0\nHealth metadata: ${JSON.stringify(value)}\nState backend: local`);
const configured = { servers: [{ name: 'squad_state', enabled: true, live: { status: 'connected' } }] };

function harness({ config = configured, callTool = async () => health() } = {}) {
  const calls = [];
  const session = { rpc: { mcp: {
    async listConfigured() { calls.push('listConfigured'); return config; },
    async callTool(input) { calls.push(input); return callTool(input); },
    list() { throw new Error('Must never start a server'); },
  } } };
  return { calls, read: createSquadStateReader(session) };
}

test('bridge discovery is passive and unavailable hosts never start or call servers', async () => {
  assert.equal((await createSquadStateReader({})('/repo/.squad')).state, 'unavailable');
  for (const server of [undefined, { name: 'squad_state', enabled: false, live: { status: 'connected' } },
    { name: 'squad_state', enabled: true, live: { status: 'disconnected' } }]) {
    const { read, calls } = harness({ config: { servers: server ? [server] : [] } });
    assert.equal((await read('/repo/.squad')).state, 'unavailable');
    assert.deepEqual(calls, ['listConfigured']);
  }
});

test('connected bridge uses exact permission-checked RPC and an allowlisted read-only scope', async () => {
  const { read, calls } = harness({ callTool: async ({ toolName, arguments: args }) => toolName === 'squad_state_health'
    ? health({ ...metadata, ignored: 'not exposed' })
    : args.key === 'streams.json' ? text('State key not found: streams.json', true) : text('{"version":1}') });
  const bridge = await read('/repo/.squad');
  assert.equal(bridge.state, 'ready');
  assert.deepEqual(bridge.metadata, metadata);
  assert.equal(await bridge.read('casting-history.json'), '{"version":1}');
  assert.equal(await bridge.read('streams.json'), undefined);
  await assert.rejects(() => bridge.read('../secrets'), /not allowed/);
  assert.deepEqual(calls, ['listConfigured',
    { serverName: 'squad_state', toolName: 'squad_state_health', arguments: {} },
    { serverName: 'squad_state', toolName: 'squad_state_read', arguments: { key: 'casting-history.json' } },
    { serverName: 'squad_state', toolName: 'squad_state_read', arguments: { key: 'streams.json' } },
  ]);
});

test('bridge refuses a different resolved team and unknown schemas', async () => {
  const other = harness({ callTool: async () => health({ ...metadata, resolvedSquadDir: '/other/.squad' }) });
  assert.equal((await other.read('/repo/.squad')).state, 'unavailable');
  assert.equal(other.calls.length, 2, 'must not read any state from another team');
  for (const result of [health({ ...metadata, schema: 'future' }), text('not health'), text('Health metadata: not json')]) {
    const { read } = harness({ callTool: async () => result });
    assert.equal((await read('/repo/.squad')).state, 'error');
  }
});

test('permission failures and malformed, missing or oversized results remain explicit errors', async () => {
  for (const result of [text('Permission denied', true), { content: [] }, text('x'.repeat(256 * 1024 + 1))]) {
    const { read } = harness({ callTool: async () => result });
    assert.equal((await read('/repo/.squad')).state, 'error');
  }
  const { read } = harness({ callTool: async ({ toolName }) => {
    if (toolName === 'squad_state_health') return health();
    throw new Error('Permission denied');
  } });
  const bridge = await read('/repo/.squad');
  await assert.rejects(() => bridge.read('team.md'), /Permission denied/);
});

test('passive discovery and tool calls have bounded waits', async () => {
  for (const mcp of [
    { listConfigured: () => new Promise(() => {}), callTool() {} },
    { listConfigured: async () => configured, callTool: () => new Promise(() => {}) },
  ]) {
    const read = createSquadStateReader({ rpc: { mcp } }, { timeoutMs: 10 });
    const result = await read('/repo/.squad');
    assert.equal(result.state, 'error');
    assert.match(result.error, /timed out/);
  }
});
