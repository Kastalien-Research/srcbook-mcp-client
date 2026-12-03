import fs from 'node:fs/promises';
import type { CallToolResult } from '@modelcontextprotocol/client';
import type { McpCellType } from '@srcbook/shared';
import type { SessionType } from '../types.mjs';
import { pathToCodeFile } from '../srcbook/path.mjs';
import { AuthRequiredError, waitForSignIn } from './auth.mjs';
import { callTool, listenForResourceChanges, listResources } from './client.mjs';
import { findServer, type McpServerType } from './store.mjs';

type Broadcast = (event: string, payload: Record<string, any>) => void;

export type McpRunOutcome =
  | { kind: 'result'; result: CallToolResult }
  | { kind: 'stopped' }
  | { kind: 'error'; message: string };

type Run = {
  abort: AbortController;
  // Set while the run is waiting for the person at the notebook to answer input requests.
  answer?: (inputResponses: Record<string, any>) => void;
  done: Promise<McpRunOutcome>;
};

const runs = new Map<string, Run>();

const runKey = (sessionId: string, cellId: string) => `${sessionId}:${cellId}`;

class Stopped extends Error {}

export function resultFilename(cell: McpCellType) {
  return cell.filename.replace(/\.mcp\.json$/, '') + '.result.json';
}

export async function readMcpResult(session: SessionType, cell: McpCellType) {
  try {
    const text = await fs.readFile(pathToCodeFile(session.dir, resultFilename(cell)), 'utf8');
    return JSON.parse(text) as CallToolResult;
  } catch {
    return null;
  }
}

export function isMcpCellRunning(session: SessionType, cellId: string) {
  return runs.has(runKey(session.id, cellId));
}

/**
 * Runs a tool-call cell to the end: makes the call, and each time the server asks for
 * something first (a sign-in, a form, a visit to a URL) puts the cell in the matching
 * status, waits for the notebook, and calls again.
 */
export function runMcpCell(
  session: SessionType,
  cellId: string,
  broadcast: Broadcast,
): Promise<McpRunOutcome> {
  const key = runKey(session.id, cellId);
  const existing = runs.get(key);
  if (existing) return existing.done;

  const abort = new AbortController();
  const run: Run = { abort, done: Promise.resolve({ kind: 'stopped' }) };

  const current = () => session.cells.find((c) => c.id === cellId) as McpCellType | undefined;
  const setStatus = (status: McpCellType['status']) => {
    const cell = current();
    if (!cell) return;
    cell.status = status;
    broadcast('cell:updated', { cell });
  };

  run.done = (async (): Promise<McpRunOutcome> => {
    let stopListening: (() => Promise<void>) | undefined;
    try {
      const cell = current();
      if (!cell) return { kind: 'error', message: 'The cell no longer exists' };
      const server = await findServer(cell.server);
      if (!server) throw new Error(`No MCP server with id "${cell.server}" has been added`);
      if (!cell.tool) throw new Error('The cell names no tool');

      setStatus('running');

      let retry: { inputResponses?: Record<string, any>; requestState?: string } = {};

      for (;;) {
        if (abort.signal.aborted) throw new Stopped();
        try {
          // Not being able to listen (no sign-in yet, say) must not stop the call itself.
          stopListening ??= await listen(server, broadcast).catch(() => undefined);
          const outcome = await callTool(server, cell.tool, cell.arguments, {
            signal: abort.signal,
            onProgress: (progress) => broadcast('mcp:progress', { cellId, ...progress }),
            ...retry,
          });

          if (outcome.kind === 'complete') {
            await fs.writeFile(
              pathToCodeFile(session.dir, resultFilename(cell)),
              JSON.stringify(outcome.result, null, 2) + '\n',
              'utf8',
            );
            broadcast('mcp:result', { cellId, result: outcome.result });
            return { kind: 'result', result: outcome.result };
          }

          setStatus('needs-input');
          broadcast('mcp:input:request', { cellId, inputRequests: outcome.inputRequests });
          const inputResponses = await new Promise<Record<string, any>>((resolve, reject) => {
            run.answer = resolve;
            abort.signal.addEventListener('abort', () => reject(new Stopped()), { once: true });
          });
          run.answer = undefined;
          retry = { inputResponses, requestState: outcome.requestState };
          setStatus('running');
        } catch (e) {
          if (!(e instanceof AuthRequiredError)) throw e;
          setStatus('needs-auth');
          broadcast('mcp:auth:request', { cellId, authorizationUrl: e.authorizationUrl });
          await waitForSignIn(server, abort.signal).catch(() => {
            throw new Stopped();
          });
          setStatus('running');
        }
      }
    } catch (e) {
      if (e instanceof Stopped || abort.signal.aborted) return { kind: 'stopped' };
      const message = e instanceof Error ? e.message : String(e);
      broadcast('mcp:error', { cellId, message });
      return { kind: 'error', message };
    } finally {
      runs.delete(key);
      await stopListening?.().catch(() => {});
      setStatus('idle');
    }
  })();

  runs.set(key, run);
  return run.done;
}

// While a call runs, the server's resource list is watched: a research run adds a resource
// for every source it reads, and the notebook shows them as they arrive.
async function listen(server: McpServerType, broadcast: Broadcast) {
  let latest = 0;
  return listenForResourceChanges(server, () => {
    const mine = ++latest;
    listResources(server)
      .then(({ resources }) => {
        // A burst of changes produces a burst of lists; only the newest is worth sending.
        if (mine !== latest) return;
        broadcast('mcp:resources:changed', {
          server: server.id,
          resources: resources.map(({ uri, name, title }) => ({ uri, name, title })),
        });
      })
      .catch(() => broadcast('mcp:resources:changed', { server: server.id }));
  });
}

export function answerMcpCell(
  session: SessionType,
  cellId: string,
  inputResponses: Record<string, any>,
) {
  const run = runs.get(runKey(session.id, cellId));
  if (!run?.answer) return false;
  run.answer(inputResponses);
  return true;
}

export function stopMcpCell(session: SessionType, cellId: string) {
  const run = runs.get(runKey(session.id, cellId));
  if (!run) return false;
  run.abort.abort(new Stopped());
  return true;
}
