import { execFile as nodeExecFile } from 'node:child_process';
import { resolve } from 'node:path';

const MAX_OUTPUT_BYTES = 256 * 1024;
const METADATA_FIELDS = [
  'cliVersion', 'sdkVersion', 'stateBackend', 'resolvedTeamDir',
  'resolvedTeamRoot', 'resolvedSquadDir', 'bridgeVersion', 'launchMode',
];

function normalizeReport(stdout) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new Error('Squad health returned malformed JSON.');
  }
  if (report?.schema !== 'squad-health/v1') {
    throw new Error('Squad health returned an unsupported schema (expected squad-health/v1).');
  }
  if (typeof report.status !== 'string' || !report.status
      || !Array.isArray(report.checks)
      || report.checks.some(check => !check
        || ['id', 'status', 'message'].some(field => typeof check[field] !== 'string'))) {
    throw new Error('Squad health returned an invalid squad-health/v1 report.');
  }

  const result = {
    state: 'ready',
    schema: report.schema,
    status: report.status,
    checks: report.checks.map(({ id, status, message }) => ({ id, status, message })),
  };
  if (report.metadata && typeof report.metadata === 'object' && !Array.isArray(report.metadata)) {
    result.metadata = Object.fromEntries(METADATA_FIELDS
      .filter(field => typeof report.metadata[field] === 'string')
      .map(field => [field, report.metadata[field]]));
  }
  return result;
}

/**
 * Read installed Squad v2 health without a shell or package-manager fallback.
 * Cache successes and failures alike so dashboard events do not spawn commands.
 */
export function createSquadHealthReader({
  execFile = nodeExecFile,
  now = Date.now,
  ttlMs = 30_000,
  timeoutMs = 3_000,
} = {}) {
  const cache = new Map();
  const inFlight = new Map();

  function fetchHealth(projectRoot) {
    return new Promise(resolveResult => {
      function complete(error, stdout = '') {
        let result;
        if (error?.code === 'ENOENT') {
          result = { state: 'unavailable', error: 'Installed Squad CLI was not found.' };
        } else if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
            || Buffer.byteLength(stdout) > MAX_OUTPUT_BYTES) {
          result = { state: 'error', error: 'Squad health output exceeded 256 KiB.' };
        } else if (error?.killed || error?.code === 'ETIMEDOUT') {
          result = { state: 'error', error: `Squad health timed out after ${timeoutMs} ms.` };
        } else if (error && typeof error.code !== 'number') {
          result = { state: 'error', error: `Squad health could not run: ${error.message}` };
        } else {
          // A failing health check exits nonzero while still returning a valid report.
          try {
            result = normalizeReport(stdout);
          } catch (parseError) {
            result = { state: 'error', error: parseError.message };
          }
        }
        resolveResult({ ...result, fetchedAt: new Date(now()).toISOString() });
      }

      try {
        execFile('squad', ['health', '--json'], {
          cwd: projectRoot,
          shell: false,
          windowsHide: true,
          encoding: 'utf8',
          timeout: timeoutMs,
          maxBuffer: MAX_OUTPUT_BYTES,
        }, complete);
      } catch (error) {
        complete(error);
      }
    });
  }

  return async function readHealth(projectRoot, { force = false } = {}) {
    if (typeof projectRoot !== 'string' || !projectRoot.trim()) {
      return {
        state: 'error',
        error: 'A project root is required to read Squad health.',
        fetchedAt: new Date(now()).toISOString(),
      };
    }
    const root = resolve(projectRoot);
    if (inFlight.has(root)) return inFlight.get(root);
    const cached = cache.get(root);
    if (!force && cached && now() - cached.completedAt < ttlMs) return cached.result;

    const pending = fetchHealth(root).then(result => {
      cache.set(root, { result, completedAt: now() });
      return result;
    }).finally(() => {
      inFlight.delete(root);
    });
    inFlight.set(root, pending);
    return pending;
  };
}
