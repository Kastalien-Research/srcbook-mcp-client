import { randomBytes } from 'node:crypto';
import {
  auth,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
} from '@modelcontextprotocol/client';
import { readTokens, writeTokens, type McpServerType } from './store.mjs';

/**
 * Thrown when a request cannot proceed until the user has signed in. Carries the URL to
 * send them to.
 */
export class AuthRequiredError extends Error {
  constructor(readonly authorizationUrl: string) {
    super('Sign-in required');
  }
}

// What has to survive between sending the user to the authorization server and their
// return to our callback: the PKCE verifier and what discovery found. Keyed by server URL.
type PendingSignIn = {
  state?: string;
  codeVerifier?: string;
  discovery?: OAuthDiscoveryState;
};

const pending = new Map<string, PendingSignIn>();
const waiters = new Map<string, Set<() => void>>();

function pendingFor(url: string) {
  let entry = pending.get(url);
  if (!entry) {
    entry = {};
    pending.set(url, entry);
  }
  return entry;
}

export function callbackUrl() {
  return `http://127.0.0.1:${process.env.PORT ?? 2150}/api/mcp/oauth/callback`;
}

/**
 * The OAuth client the SDK drives. The authorization server (Google) has no dynamic client
 * registration, so the client is the pre-registered one in OAUTH_CLIENT_ID and
 * OAUTH_CLIENT_SECRET.
 */
export class NotebookOAuthProvider implements OAuthClientProvider {
  authorizationUrl: string | undefined;

  constructor(private readonly server: McpServerType) {}

  get redirectUrl() {
    return callbackUrl();
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Srcbook',
      redirect_uris: [callbackUrl()],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_post',
      scope: 'openid email',
    };
  }

  state() {
    const state = randomBytes(16).toString('base64url');
    pendingFor(this.server.url).state = state;
    return state;
  }

  clientInformation(): StoredOAuthClientInformation | undefined {
    const client_id = process.env.OAUTH_CLIENT_ID;
    const client_secret = process.env.OAUTH_CLIENT_SECRET;
    if (!client_id) return undefined;
    return { client_id, client_secret };
  }

  tokens() {
    return readTokens(this.server.url);
  }

  saveTokens(tokens: StoredOAuthTokens) {
    return writeTokens(this.server.url, tokens);
  }

  redirectToAuthorization(authorizationUrl: URL) {
    // Google only issues a refresh token when asked for offline access, and only on a
    // consent screen.
    authorizationUrl.searchParams.set('access_type', 'offline');
    authorizationUrl.searchParams.set('prompt', 'consent');
    this.authorizationUrl = authorizationUrl.href;
  }

  saveCodeVerifier(codeVerifier: string) {
    pendingFor(this.server.url).codeVerifier = codeVerifier;
  }

  codeVerifier() {
    const verifier = pendingFor(this.server.url).codeVerifier;
    if (!verifier) throw new Error('No sign-in is in progress for this server');
    return verifier;
  }

  saveDiscoveryState(state: OAuthDiscoveryState) {
    pendingFor(this.server.url).discovery = state;
  }

  discoveryState() {
    return pendingFor(this.server.url).discovery;
  }

  async invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    if (scope === 'all' || scope === 'tokens') await writeTokens(this.server.url, undefined);
    if (scope === 'all' || scope === 'verifier') delete pendingFor(this.server.url).codeVerifier;
    if (scope === 'all' || scope === 'discovery') delete pendingFor(this.server.url).discovery;
  }
}

/** Finds the server a callback belongs to from the `state` we sent. */
export function serverUrlForState(state: string | null) {
  if (!state) return undefined;
  for (const [url, entry] of pending) {
    if (entry.state === state) return url;
  }
  return undefined;
}

/** Exchanges the authorization code for tokens, then wakes whatever was waiting on it. */
export async function finishSignIn(server: McpServerType, code: string, iss?: string) {
  const result = await auth(new NotebookOAuthProvider(server), {
    serverUrl: server.url,
    authorizationCode: code,
    iss,
  });
  if (result !== 'AUTHORIZED') throw new Error('The authorization server did not issue tokens');
  pending.delete(server.url);
  for (const wake of waiters.get(server.url) ?? []) wake();
  waiters.delete(server.url);
}

/** Resolves when a sign-in for this server completes; rejects if `signal` aborts first. */
export function waitForSignIn(server: McpServerType, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const set = waiters.get(server.url) ?? new Set();
    waiters.set(server.url, set);
    const wake = () => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    };
    const onAbort = () => {
      set.delete(wake);
      reject(signal.reason);
    };
    set.add(wake);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
