import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CellType,
  CellUpdatedPayloadType,
  McpAuthRequestPayloadType,
  McpErrorPayloadType,
  McpInputRequestPayloadType,
  McpProgressPayloadType,
  McpResourcesChangedPayloadType,
  McpResultPayloadType,
} from '@srcbook/shared';
import { SessionChannel } from '@/clients/websocket';
import {
  addMcpServer,
  listMcpResources,
  listMcpServers,
  listMcpTools,
  type McpResourceType,
  type McpServerType,
  type McpToolResultType,
  type McpToolType,
} from '@/lib/server';

export type McpRunType = {
  progress: McpProgressPayloadType | null;
  inputRequests: McpInputRequestPayloadType['inputRequests'] | null;
  authorizationUrl: string | null;
  result: McpToolResultType | null;
  error: string | null;
  // Resources the server has added since this run started.
  sources: McpResourceType[];
};

export const EMPTY_MCP_RUN: McpRunType = {
  progress: null,
  inputRequests: null,
  authorizationUrl: null,
  result: null,
  error: null,
  sources: [],
};

type TrackedRunType = {
  server: string;
  status: string;
  // URIs the server already listed when the run started; null until that list has loaded.
  baseline: Set<string> | null;
  latest: McpResourceType[] | null;
};

/**
 * The MCP servers the app knows, and the tools each one offers.
 */
export function useMcpServers() {
  const [servers, setServers] = useState<McpServerType[]>([]);
  const [tools, setTools] = useState<Record<string, McpToolType[]>>({});
  const [error, setError] = useState<string | null>(null);

  const loadTools = useCallback(async (serverId: string) => {
    try {
      const list = await listMcpTools(serverId);
      setTools((current) => ({ ...current, [serverId]: list }));
    } catch {
      // Listing needs a sign-in the user may not have done yet. The cell falls back to a
      // text field, and the list is asked for again after the next completed call.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    listMcpServers()
      .then((list) => {
        if (cancelled) return;
        setServers(list);
        list.forEach((server) => loadTools(server.id));
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [loadTools]);

  const addServer = useCallback(
    async (url: string) => {
      setError(null);
      try {
        const server = await addMcpServer(url);
        setServers((current) =>
          current.some((s) => s.id === server.id) ? current : [...current, server],
        );
        loadTools(server.id);
        return server;
      } catch (e) {
        setError((e as Error).message);
        return null;
      }
    },
    [loadTools],
  );

  return { servers, tools, error, addServer, loadTools };
}

/**
 * What each tool-call cell's current or last run has reported, keyed by cell id.
 *
 * Kept for the whole session rather than inside each cell: the server can create a cell and
 * run it at once, and its first messages may arrive before the cell has mounted.
 */
export function useMcpRuns(
  channel: SessionChannel | null,
  cells: Array<{ id: string; type: string }>,
  onCallCompleted: (serverId: string) => void,
) {
  const [runs, setRuns] = useState<Record<string, McpRunType>>({});
  const trackedRef = useRef<Record<string, TrackedRunType>>({});

  const cellsRef = useRef(cells);
  cellsRef.current = cells;

  const onCallCompletedRef = useRef(onCallCompleted);
  onCallCompletedRef.current = onCallCompleted;

  const patch = useCallback((cellId: string, changes: Partial<McpRunType>) => {
    setRuns((current) => ({
      ...current,
      [cellId]: { ...(current[cellId] ?? EMPTY_MCP_RUN), ...changes },
    }));
  }, []);

  const showSources = useCallback(
    (cellId: string) => {
      const tracked = trackedRef.current[cellId];
      if (!tracked || !tracked.baseline || !tracked.latest) return;
      const baseline = tracked.baseline;
      patch(cellId, { sources: tracked.latest.filter((r) => !baseline.has(r.uri)) });
    },
    [patch],
  );

  const setResult = useCallback(
    (cellId: string, result: McpToolResultType | null) => patch(cellId, { result }),
    [patch],
  );

  useEffect(() => {
    if (!channel) return;

    const onCellUpdated = ({ cell }: CellUpdatedPayloadType) => {
      if (cell.type !== 'mcp') return;

      const previous = trackedRef.current[cell.id];
      const wasIdle = !previous || previous.status === 'idle';

      if (cell.status === 'running' && wasIdle) {
        const tracked: TrackedRunType = {
          server: cell.server,
          status: cell.status,
          baseline: null,
          latest: null,
        };
        trackedRef.current[cell.id] = tracked;
        setRuns((current) => ({ ...current, [cell.id]: EMPTY_MCP_RUN }));

        // If the list cannot be read (no sign-in yet), everything reported during the run
        // counts as new.
        listMcpResources(cell.server)
          .catch(() => [] as McpResourceType[])
          .then((resources) => {
            if (trackedRef.current[cell.id] !== tracked) return;
            tracked.baseline = new Set(resources.map((r) => r.uri));
            showSources(cell.id);
          });
        return;
      }

      if (previous) {
        previous.status = cell.status;
      }

      if (cell.status === 'running' || cell.status === 'idle') {
        patch(cell.id, { inputRequests: null, authorizationUrl: null });
      }
    };

    const onProgress = (payload: McpProgressPayloadType) => {
      patch(payload.cellId, { progress: payload });
    };

    const onInputRequest = (payload: McpInputRequestPayloadType) => {
      patch(payload.cellId, { inputRequests: payload.inputRequests, error: null });
    };

    const onAuthRequest = (payload: McpAuthRequestPayloadType) => {
      patch(payload.cellId, { authorizationUrl: payload.authorizationUrl, error: null });
    };

    const onResult = (payload: McpResultPayloadType) => {
      patch(payload.cellId, { result: payload.result, error: null });
      const server = trackedRef.current[payload.cellId]?.server;
      if (server) onCallCompletedRef.current(server);
    };

    const onError = (payload: McpErrorPayloadType) => {
      patch(payload.cellId, { error: payload.message });
    };

    const onResourcesChanged = async (payload: McpResourcesChangedPayloadType) => {
      const active = Object.entries(trackedRef.current).filter(
        ([, tracked]) => tracked.server === payload.server && tracked.status !== 'idle',
      );
      if (active.length === 0) return;

      const resources =
        payload.resources ?? (await listMcpResources(payload.server).catch(() => null));
      if (!resources) return;

      for (const [cellId, tracked] of active) {
        tracked.latest = resources;
        showSources(cellId);
      }
    };

    channel.on('cell:updated', onCellUpdated);
    channel.on('mcp:progress', onProgress);
    channel.on('mcp:input:request', onInputRequest);
    channel.on('mcp:auth:request', onAuthRequest);
    channel.on('mcp:result', onResult);
    channel.on('mcp:error', onError);
    channel.on('mcp:resources:changed', onResourcesChanged);

    return () => {
      channel.off('cell:updated', onCellUpdated);
      channel.off('mcp:progress', onProgress);
      channel.off('mcp:input:request', onInputRequest);
      channel.off('mcp:auth:request', onAuthRequest);
      channel.off('mcp:result', onResult);
      channel.off('mcp:error', onError);
      channel.off('mcp:resources:changed', onResourcesChanged);
    };
  }, [channel, patch, showSources]);

  // A cell that was already mid-run when the page loaded is tracked from here on, so that
  // its later status changes are not mistaken for the start of a new run.
  useEffect(() => {
    for (const cell of cellsRef.current as CellType[]) {
      if (cell.type === 'mcp' && cell.status !== 'idle' && !trackedRef.current[cell.id]) {
        trackedRef.current[cell.id] = {
          server: cell.server,
          status: cell.status,
          baseline: new Set(),
          latest: null,
        };
      }
    }
  }, []);

  return { runs, setResult };
}
