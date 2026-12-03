import { useEffect, useRef, useState } from 'react';
import { CircleAlert, ExternalLink, LoaderCircle, Play, Square, Trash2 } from 'lucide-react';
import type { CellType, CellUpdateAttrsType, McpCellType } from '@srcbook/shared';
import { Button } from '@srcbook/components/src/components/ui/button';
import { Input } from '@srcbook/components/src/components/ui/input';
import DeleteCellWithConfirmation from '@srcbook/components/src/components/delete-cell-dialog';
import { SessionChannel } from '@/clients/websocket';
import { cn } from '@/lib/utils';
import { loadMcpCellResult, type McpServerType, type McpToolType } from '@/lib/server';
import { EMPTY_MCP_RUN, type McpRunType } from '@/components/use-mcp';
import McpInputRequests from '@/components/cells/mcp-input';

type McpCellProps = {
  cell: McpCellType;
  sessionId: string;
  channel: SessionChannel;
  run: McpRunType | undefined;
  servers: McpServerType[];
  tools: Record<string, McpToolType[]>;
  setResult: (cellId: string, result: Record<string, unknown> | null) => void;
  updateCellOnClient: (cell: McpCellType) => void;
  updateCellOnServer: (cell: CellType, attrs: CellUpdateAttrsType) => void;
  onDeleteCell: (cell: CellType) => void;
};

const STATUS_LABELS: Record<McpCellType['status'], string> = {
  idle: 'Idle',
  running: 'Running',
  'needs-input': 'Waiting for your input',
  'needs-auth': 'Waiting for sign-in',
};

function formatArguments(args: McpCellType['arguments']) {
  return JSON.stringify(args, null, 2);
}

function parseArguments(text: string): McpCellType['arguments'] | null {
  try {
    const value = JSON.parse(text.trim() === '' ? '{}' : text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export default function McpCell(props: McpCellProps) {
  const { cell, channel, servers, sessionId, setResult } = props;
  const run = props.run ?? EMPTY_MCP_RUN;
  const tools = props.tools[cell.server];
  const busy = cell.status !== 'idle';

  const [argumentsText, setArgumentsText] = useState(() => formatArguments(cell.arguments));
  const [argumentsError, setArgumentsError] = useState<string | null>(null);
  const pushTimeoutRef = useRef<number | null>(null);

  // The arguments can change underneath the editor: the server writes them for cells it
  // creates. Only replace the text when it no longer says the same thing.
  useEffect(() => {
    setArgumentsText((text) => {
      const parsed = parseArguments(text);
      return parsed && JSON.stringify(parsed) === JSON.stringify(cell.arguments)
        ? text
        : formatArguments(cell.arguments);
    });
  }, [cell.arguments]);

  // A cell added before any server was, or by the insert button, has no server yet.
  const firstServerId = servers[0]?.id;
  useEffect(() => {
    if (!cell.server && firstServerId) {
      save({ server: firstServerId });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cell.server, firstServerId]);

  useEffect(() => {
    let cancelled = false;
    loadMcpCellResult(sessionId, cell.id)
      .then((result) => {
        if (!cancelled && result) setResult(cell.id, result);
      })
      .catch(() => {
        // No saved result is the ordinary case for a cell that has not run.
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, cell.id, setResult]);

  function save(changes: Partial<Pick<McpCellType, 'server' | 'tool' | 'arguments'>>) {
    const updated = { ...cell, ...changes };
    props.updateCellOnClient(updated);

    // Typing in the arguments would otherwise write the notebook to disk on every key.
    if (pushTimeoutRef.current !== null) {
      window.clearTimeout(pushTimeoutRef.current);
    }
    pushTimeoutRef.current = window.setTimeout(() => {
      pushTimeoutRef.current = null;
      props.updateCellOnServer(updated, {
        server: updated.server,
        tool: updated.tool,
        arguments: updated.arguments,
      });
    }, 300);
  }

  function onArgumentsChange(text: string) {
    setArgumentsText(text);
    const parsed = parseArguments(text);
    if (parsed === null) {
      setArgumentsError('Arguments must be a JSON object');
    } else {
      setArgumentsError(null);
      save({ arguments: parsed });
    }
  }

  function runCell() {
    // The server runs what it has saved, so a pending edit has to land first.
    if (pushTimeoutRef.current !== null) {
      window.clearTimeout(pushTimeoutRef.current);
      pushTimeoutRef.current = null;
      props.updateCellOnServer(cell, {
        server: cell.server,
        tool: cell.tool,
        arguments: cell.arguments,
      });
    }
    channel.push('cell:exec', { cellId: cell.id });
  }

  function stopCell() {
    channel.push('cell:stop', { cellId: cell.id });
  }

  const canRun = !busy && cell.server !== '' && cell.tool !== '' && argumentsError === null;
  const description = tools?.find((tool) => tool.name === cell.tool)?.description;

  return (
    <div
      id={`cell-${cell.id}`}
      data-testid="mcp-cell"
      data-status={cell.status}
      className={cn(
        'relative w-full rounded-md border bg-background transition-all',
        cell.status === 'running' && 'ring-1 ring-run-ring border-run-ring',
        (cell.status === 'needs-input' || cell.status === 'needs-auth') &&
          'ring-1 ring-ring border-ring',
      )}
    >
      <div className="p-1 flex items-center justify-between gap-2 border-b">
        <div className="flex items-center gap-2 min-w-0">
          <h5 className="pl-2 text-sm font-mono font-bold shrink-0">MCP</h5>
          {tools && tools.length > 0 ? (
            <select
              aria-label="Tool"
              className="h-8 max-w-56 rounded-sm border border-input bg-transparent px-2 text-sm font-mono disabled:opacity-50"
              value={cell.tool}
              disabled={busy}
              onChange={(e) => save({ tool: e.target.value })}
            >
              <option value="">Choose a tool</option>
              {!tools.some((tool) => tool.name === cell.tool) && cell.tool !== '' ? (
                <option value={cell.tool}>{cell.tool}</option>
              ) : null}
              {tools.map((tool) => (
                <option key={tool.name} value={tool.name}>
                  {tool.name}
                </option>
              ))}
            </select>
          ) : (
            <Input
              aria-label="Tool"
              className="w-48 font-mono"
              placeholder="tool name"
              value={cell.tool}
              disabled={busy}
              onChange={(e) => save({ tool: e.target.value })}
            />
          )}
          <DeleteCellWithConfirmation onDeleteCell={() => props.onDeleteCell(cell)}>
            <Button variant="secondary" size="icon" className="border-transparent" disabled={busy}>
              <Trash2 size={16} />
            </Button>
          </DeleteCellWithConfirmation>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={cn(
              'flex items-center gap-1.5 text-xs text-tertiary-foreground',
              cell.status === 'running' && 'text-run',
            )}
          >
            {cell.status === 'running' ? <LoaderCircle size={14} className="animate-spin" /> : null}
            {STATUS_LABELS[cell.status]}
          </span>
          {busy ? (
            <Button variant="run" size="default-with-icon" onClick={stopCell}>
              <Square size={16} /> Stop
            </Button>
          ) : (
            <Button size="default-with-icon" onClick={runCell} disabled={!canRun}>
              <Play size={16} /> Run
            </Button>
          )}
        </div>
      </div>

      <div className="p-3 flex flex-col gap-3">
        {description ? <p className="text-sm text-tertiary-foreground">{description}</p> : null}

        {servers.length === 0 ? (
          <p className="text-sm text-tertiary-foreground">
            No MCP server has been added yet. Add one at the top of the notebook.
          </p>
        ) : null}

        <div>
          <textarea
            aria-label="Arguments"
            className="w-full min-h-20 rounded-sm border border-input bg-transparent p-2 text-sm font-mono focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
            rows={Math.min(12, Math.max(3, argumentsText.split('\n').length))}
            spellCheck={false}
            value={argumentsText}
            disabled={busy}
            onChange={(e) => onArgumentsChange(e.target.value)}
          />
          {argumentsError ? (
            <p className="flex items-center gap-1.5 text-xs text-sb-red-80">
              <CircleAlert size={14} /> {argumentsError}
            </p>
          ) : null}
        </div>

        {run.authorizationUrl && cell.status === 'needs-auth' ? (
          <div className="rounded-sm border p-3 flex items-center justify-between gap-3">
            <p className="text-sm">This server needs you to sign in before the tool can run.</p>
            <Button asChild>
              <a href={run.authorizationUrl} target="_blank" rel="noreferrer">
                Sign in <ExternalLink size={14} className="ml-1.5" />
              </a>
            </Button>
          </div>
        ) : null}

        {run.inputRequests && cell.status === 'needs-input' ? (
          <McpInputRequests
            inputRequests={run.inputRequests}
            onRespond={(inputResponses) =>
              channel.push('mcp:input:response', { cellId: cell.id, inputResponses })
            }
          />
        ) : null}

        {run.progress && busy ? <Progress progress={run.progress} /> : null}

        {run.sources.length > 0 ? (
          <div className="text-sm">
            <p className="font-medium mb-1">Sources read ({run.sources.length})</p>
            <ul className="max-h-40 overflow-y-auto space-y-0.5 text-tertiary-foreground">
              {run.sources.map((source) => (
                <li key={source.uri} className="truncate" title={source.uri}>
                  {source.title ?? source.name}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {run.error ? (
          <div className="flex items-start gap-2 rounded-sm bg-sb-red-30 text-sb-red-80 p-2 text-sm">
            <CircleAlert size={16} className="mt-0.5 shrink-0" />
            <p className="whitespace-pre-wrap break-words min-w-0">{run.error}</p>
          </div>
        ) : null}

        {run.result ? <Result result={run.result} /> : null}
      </div>
    </div>
  );
}

function Progress({ progress }: { progress: NonNullable<McpRunType['progress']> }) {
  const percent =
    progress.total && progress.total > 0
      ? Math.min(100, Math.round((progress.progress / progress.total) * 100))
      : null;

  return (
    <div className="text-sm">
      <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
        <div
          className={cn('h-full bg-run transition-all', percent === null && 'animate-pulse')}
          style={{ width: `${percent ?? 100}%` }}
        />
      </div>
      <p className="mt-1 text-tertiary-foreground">
        {progress.total ? `${progress.progress}/${progress.total}` : progress.progress}
        {progress.message ? ` · ${progress.message}` : ''}
      </p>
    </div>
  );
}

function Result({ result }: { result: NonNullable<McpRunType['result']> }) {
  const content: Array<{ type: string; text?: string }> = Array.isArray(result.content)
    ? result.content
    : [];
  const text = content
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n\n');
  const structured = result.structuredContent;

  return (
    <div
      className={cn(
        'rounded-sm border text-sm',
        result.isError && 'border-sb-red-30 text-sb-red-80',
      )}
    >
      <p className="px-2 py-1 border-b font-medium">
        {result.isError ? 'The tool reported an error' : 'Result'}
      </p>
      {structured !== undefined && structured !== null ? (
        <details className="p-2">
          <summary className="cursor-pointer text-tertiary-foreground">Structured content</summary>
          <pre className="mt-2 max-h-96 overflow-auto text-xs font-mono whitespace-pre-wrap break-words">
            {JSON.stringify(structured, null, 2)}
          </pre>
        </details>
      ) : (
        <pre className="p-2 max-h-96 overflow-auto text-xs font-mono whitespace-pre-wrap break-words">
          {text || JSON.stringify(result, null, 2)}
        </pre>
      )}
    </div>
  );
}
