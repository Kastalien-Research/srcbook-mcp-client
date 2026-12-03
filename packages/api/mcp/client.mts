import {
  Client,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  isInputRequiredResult,
  type CallToolResult,
  type DiscoverResult,
  type Progress,
} from '@modelcontextprotocol/client';
import { AuthRequiredError, NotebookOAuthProvider } from './auth.mjs';
import type { McpServerType } from './store.mjs';

const PROTOCOL_VERSION = '2026-07-28';

// A research run reports progress for a minute or more; the SDK's default is 60 seconds.
const CALL_TIMEOUT_MS = 10 * 60_000;

// server/discover is the same for every request, so its answer is reused. Nothing else is
// kept between requests: each one gets its own Client and transport.
const discovered = new Map<string, DiscoverResult>();

export type InputRequired = {
  inputRequests: Record<string, any>;
  requestState?: string;
};

export type ToolCallOutcome =
  | { kind: 'complete'; result: CallToolResult }
  | ({ kind: 'input_required' } & InputRequired);

/**
 * Connects, runs `fn` and closes. A 401 that needs the user becomes an AuthRequiredError
 * carrying the URL to send them to.
 */
export async function withClient<T>(
  server: McpServerType,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const authProvider = new NotebookOAuthProvider(server);
  const client = new Client(
    { name: 'srcbook', version: '0.0.18' },
    {
      capabilities: { elicitation: { form: {}, url: {} } },
      versionNegotiation: { mode: { pin: PROTOCOL_VERSION } },
      // Input requests are answered by the person at the notebook, which can take minutes,
      // so the retry is ours to make and not the SDK's.
      inputRequired: { autoFulfill: false },
    },
  );
  const transport = new StreamableHTTPClientTransport(new URL(server.url), { authProvider });

  try {
    const prior = discovered.get(server.url);
    await client.connect(transport, prior ? { prior: { kind: 'modern', discover: prior } } : {});
    const discover = client.getDiscoverResult();
    if (discover) discovered.set(server.url, discover);
    return await fn(client);
  } catch (e) {
    if (authProvider.authorizationUrl && isUnauthorized(e)) {
      throw new AuthRequiredError(authProvider.authorizationUrl);
    }
    throw e;
  } finally {
    await client.close().catch(() => {});
  }
}

function isUnauthorized(e: unknown) {
  return e instanceof UnauthorizedError || (e instanceof Error && e.name === 'UnauthorizedError');
}

export function listTools(server: McpServerType) {
  return withClient(server, (client) => client.listTools());
}

export function listPrompts(server: McpServerType) {
  return withClient(server, (client) => client.listPrompts());
}

export function listResources(server: McpServerType) {
  return withClient(server, (client) => client.listResources(undefined, { cacheMode: 'bypass' }));
}

export function getPrompt(server: McpServerType, name: string, args: Record<string, string>) {
  return withClient(server, (client) => client.getPrompt({ name, arguments: args }));
}

export function readResource(server: McpServerType, uri: string) {
  return withClient(server, (client) => client.readResource({ uri }, { cacheMode: 'bypass' }));
}

type CallToolOptions = {
  signal: AbortSignal;
  onProgress?: (progress: Progress) => void;
  // Set on a retry: the answers to the server's input requests, and the state it handed us.
  inputResponses?: Record<string, any>;
  requestState?: string;
};

/**
 * One tools/call. If the server needs input first, it says so in its result and this
 * returns `input_required`; the caller gathers the answers and calls again with them.
 * Aborting `signal` closes the request's stream, which is how a call is cancelled.
 */
export function callTool(
  server: McpServerType,
  name: string,
  args: Record<string, any>,
  options: CallToolOptions,
): Promise<ToolCallOutcome> {
  return withClient(server, async (client) => {
    const params = {
      name,
      arguments: args,
      ...(options.inputResponses ? { inputResponses: options.inputResponses } : {}),
      ...(options.requestState ? { requestState: options.requestState } : {}),
    };
    const result: unknown = await client.callTool(params, {
      signal: options.signal,
      onprogress: options.onProgress,
      timeout: CALL_TIMEOUT_MS,
      resetTimeoutOnProgress: true,
      allowInputRequired: true,
    });
    if (isInputRequiredResult(result)) {
      return {
        kind: 'input_required',
        inputRequests: (result.inputRequests ?? {}) as Record<string, any>,
        requestState: result.requestState,
      };
    }
    return { kind: 'complete', result: result as CallToolResult };
  });
}

/**
 * Opens a subscriptions/listen stream and calls `onChange` each time the server says its
 * list of resources changed. Returns a function that closes the stream.
 */
export async function listenForResourceChanges(server: McpServerType, onChange: () => void) {
  const authProvider = new NotebookOAuthProvider(server);
  const client = new Client(
    { name: 'srcbook', version: '0.0.18' },
    { versionNegotiation: { mode: { pin: PROTOCOL_VERSION } } },
  );
  const transport = new StreamableHTTPClientTransport(new URL(server.url), { authProvider });
  const prior = discovered.get(server.url);
  let subscription;
  try {
    await client.connect(transport, prior ? { prior: { kind: 'modern', discover: prior } } : {});
    client.setNotificationHandler('notifications/resources/list_changed', () => onChange());
    subscription = await client.listen({ resourcesListChanged: true });
  } catch (e) {
    await client.close().catch(() => {});
    throw e;
  }
  return async () => {
    await subscription.close().catch(() => {});
    await client.close().catch(() => {});
  };
}
