import { useState } from 'react';
import { LoaderCircle, Play, Square } from 'lucide-react';
import type { OrchestratorUpdatedPayloadType } from '@srcbook/shared';
import { Button } from '@srcbook/components/src/components/ui/button';
import { Input } from '@srcbook/components/src/components/ui/input';
import { cn } from '@/lib/utils';
import type { McpServerType } from '@/lib/server';

const DEFAULT_SERVER_URL = 'http://localhost:2160/mcp';
const EXAMPLE_QUESTION =
  'Do Claude Code, Codex, OpenCode and Cursor support the 2026-07-28 MCP specification yet?';

const STATUS_LABELS: Record<OrchestratorUpdatedPayloadType['status'], string> = {
  running: 'Working',
  waiting: 'Waiting for you: a cell below needs input or a sign-in',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
};

type PropsType = {
  servers: McpServerType[];
  serverError: string | null;
  addServer: (url: string) => Promise<McpServerType | null>;
  state: OrchestratorUpdatedPayloadType | null;
  onStart: (question: string) => void;
  onStop: () => void;
};

export default function OrchestratorPanel(props: PropsType) {
  const { servers, serverError, addServer, state } = props;
  const [question, setQuestion] = useState('');
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [adding, setAdding] = useState(false);

  const busy = state?.status === 'running' || state?.status === 'waiting';
  const server = servers[0];

  async function onAddServer() {
    setAdding(true);
    await addServer(serverUrl.trim());
    setAdding(false);
  }

  function start() {
    const text = question.trim();
    if (text && server && !busy) {
      props.onStart(text);
    }
  }

  return (
    <div className="my-4 rounded-md border p-3 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h5 className="text-sm font-mono font-bold">Research orchestrator</h5>
        {server ? (
          <span className="text-xs text-tertiary-foreground truncate" title={server.url}>
            MCP server: {server.url}
          </span>
        ) : null}
      </div>

      {!server ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Input
              aria-label="MCP server URL"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder={DEFAULT_SERVER_URL}
            />
            <Button
              className="shrink-0"
              onClick={onAddServer}
              disabled={adding || serverUrl.trim() === ''}
            >
              Add server
            </Button>
          </div>
          {serverError ? <p className="text-xs text-sb-red-80">{serverError}</p> : null}
        </div>
      ) : null}

      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
      >
        <Input
          data-testid="orchestrator-question"
          aria-label="Question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={EXAMPLE_QUESTION}
          disabled={busy}
        />
        {busy ? (
          <Button
            type="button"
            variant="run"
            size="default-with-icon"
            className="shrink-0"
            onClick={props.onStop}
          >
            <Square size={16} /> Stop
          </Button>
        ) : null}
        <Button
          type="submit"
          data-testid="orchestrator-start"
          size="default-with-icon"
          className="shrink-0"
          disabled={busy || !server || question.trim() === ''}
        >
          <Play size={16} /> Start
        </Button>
      </form>

      {state ? (
        <div
          data-testid="orchestrator-status"
          data-status={state.status}
          className={cn(
            'flex items-start gap-1.5 text-sm text-tertiary-foreground',
            state.status === 'running' && 'text-run',
            state.status === 'failed' && 'text-sb-red-80',
          )}
        >
          {state.status === 'running' ? (
            <LoaderCircle size={14} className="mt-0.5 shrink-0 animate-spin" />
          ) : null}
          <p className="min-w-0 break-words">
            {STATUS_LABELS[state.status]}
            {state.message ? ` · ${state.message}` : ''}
            {state.error ? ` · ${state.error}` : ''}
            {state.status === 'waiting' && state.authorizationUrl ? (
              <>
                {' · '}
                <a
                  className="underline"
                  href={state.authorizationUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Sign in
                </a>
              </>
            ) : null}
          </p>
        </div>
      ) : null}
    </div>
  );
}
