import test from 'node:test';
import assert from 'node:assert/strict';
import { createDashboardStore } from '../lib/store.mjs';

test('refresh updates read-only v2 context without replacing live agent state or usage', async (t) => {
  const team = {
    provenance: { schema: 'squad-agent-provenance/v1', revision: 1, agents: [{ id: 'lead', displayName: 'Lead', status: 'active' }] },
    workstreams: [], defaultWorkflow: null,
  };
  const files = {
    projectRoot: '/project', noSquad: false, roster: [{ id: 'lead', name: 'Lead', kind: 'member' }],
    files: {}, activity: [], errors: [], team,
  };
  const store = createDashboardStore({ readFiles: () => files });
  t.after(() => store.close());
  store.initializeFromFiles(files);
  store.ingestSessionEvent({ id: 'usage', type: 'assistant.usage', timestamp: new Date().toISOString(), data: { inputTokens: 10, outputTokens: 5 } });
  assert.equal(store.getSnapshot().team.provenance.revision, 1);
  assert.equal(store.getSnapshot().agents[0].status, 'idle', 'active membership does not imply runtime work');
  files.team = { ...team, provenance: { ...team.provenance, revision: 2 } };
  store.ingestSessionEvent({ id: 'started', agentId: 'live-lead', type: 'subagent.started', timestamp: new Date().toISOString(),
    data: { agentName: 'Lead', toolCallId: 'task-lead', agentDescription: 'Working on v2' } });
  files.roster = [];
  await store.refresh();
  assert.equal(store.getSnapshot().team.provenance.revision, 2);
  assert.equal(store.getSnapshot().usage.session.totalTokens, 15);
  assert.equal(store.getSnapshot().agents.find(({ id }) => id === 'lead').status, 'working', 'observed runtime work survives a backend roster change');
  assert.equal(store.getSnapshot().agents.find(({ id }) => id === 'lead').roster, false);
});
