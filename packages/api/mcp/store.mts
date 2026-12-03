import fs from 'node:fs/promises';
import Path from 'node:path';
import { randomid } from '@srcbook/shared';
import type { StoredOAuthTokens } from '@modelcontextprotocol/client';
import { SRCBOOK_DIR } from '../constants.mjs';

export type McpServerType = { id: string; url: string };

const SERVERS_FILE = Path.join(SRCBOOK_DIR, 'mcp-servers.json');
const TOKENS_FILE = Path.join(SRCBOOK_DIR, 'mcp-tokens.json');

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(file: string, value: unknown) {
  await fs.mkdir(Path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function listServers() {
  return readJson<McpServerType[]>(SERVERS_FILE, []);
}

export async function findServer(id: string) {
  return (await listServers()).find((server) => server.id === id);
}

export async function addServer(url: string): Promise<McpServerType> {
  const href = new URL(url).href;
  const servers = await listServers();
  const existing = servers.find((server) => server.url === href);
  if (existing) return existing;
  const server = { id: randomid(8), url: href };
  await writeJson(SERVERS_FILE, [...servers, server]);
  return server;
}

// Tokens are keyed by the server's URL and read from disk on every request, so a sign-in
// completed by one request is seen by the next without anything being held in memory.
export async function readTokens(url: string) {
  return (await readJson<Record<string, StoredOAuthTokens>>(TOKENS_FILE, {}))[url];
}

export async function writeTokens(url: string, tokens: StoredOAuthTokens | undefined) {
  const all = await readJson<Record<string, StoredOAuthTokens>>(TOKENS_FILE, {});
  if (tokens) all[url] = tokens;
  else delete all[url];
  await writeJson(TOKENS_FILE, all);
}
