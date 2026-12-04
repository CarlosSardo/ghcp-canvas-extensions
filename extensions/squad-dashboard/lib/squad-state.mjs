import path from 'node:path';

const STATE_KEYS = new Set(['team.md', 'casting-registry.json', 'casting-history.json', 'workstreams.json', 'streams.json']);
const MAX_BYTES = 256 * 1024;

function textResult(result) {
  const parts = Array.isArray(result?.content) ? result.content.filter((item) => item?.type === 'text' && typeof item.text === 'string') : [];
  const text = parts.map((item) => item.text).join('\n');
  if (!parts.length || Buffer.byteLength(text) > MAX_BYTES) {
    throw new Error('Squad state bridge returned missing or oversized text.');
  }
  if (result.isError) throw new Error(text || 'Squad state bridge rejected the read.');
  return text;
}

async function bounded(operation, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      operation(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Squad state bridge timed out.')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Observe an already-connected bridge. Never start npx, configure servers, or
 * bypass MCP permission checks. Its team must match this canvas's resolved team.
 */
export function createSquadStateReader(session, { timeoutMs = 3_000 } = {}) {
  const mcp = session?.rpc?.mcp;
  return async function readBridge(expectedSquadDir) {
    if (typeof mcp?.listConfigured !== 'function' || typeof mcp?.callTool !== 'function') {
      return { state: 'unavailable', error: 'This host does not expose session MCP reads.' };
    }
    try {
      const configured = await bounded(() => mcp.listConfigured(), timeoutMs);
      const server = configured?.servers?.find((item) => item.name === 'squad_state');
      if (!server?.enabled || server.live?.status !== 'connected') {
        return { state: 'unavailable', error: server?.live?.error || 'squad_state is not already connected.' };
      }
      const call = (toolName, args) => bounded(() => mcp.callTool({
        serverName: 'squad_state', toolName, arguments: args,
      }), timeoutMs);
      const text = textResult(await call('squad_state_health', {}));
      const metadataLine = text.split('\n').find((line) => line.startsWith('Health metadata: '));
      const metadata = JSON.parse(metadataLine?.slice('Health metadata: '.length) ?? '{}');
      if (metadata.schema !== 'squad-state-health/v1') throw new Error('Unsupported Squad state health schema.');
      if (typeof metadata.resolvedSquadDir !== 'string' || !path.isAbsolute(metadata.resolvedSquadDir)
        || path.resolve(metadata.resolvedSquadDir) !== path.resolve(expectedSquadDir)) {
        return { state: 'unavailable', error: 'Connected squad_state belongs to a different resolved team.' };
      }
      return {
        state: 'ready',
        metadata: Object.fromEntries(['schema', 'cliVersion', 'sdkVersion', 'stateBackend', 'resolvedTeamDir',
          'resolvedTeamRoot', 'resolvedSquadDir', 'bridgeVersion', 'launchMode']
          .filter((key) => typeof metadata[key] === 'string').map((key) => [key, metadata[key]])),
        async read(key) {
          if (!STATE_KEYS.has(key)) throw new Error('Dashboard state key is not allowed.');
          try {
            return textResult(await call('squad_state_read', { key }));
          } catch (error) {
            if (/State key not found:/.test(error.message)) return undefined;
            throw error;
          }
        },
      };
    } catch (error) {
      return { state: 'error', error: error.message };
    }
  };
}
