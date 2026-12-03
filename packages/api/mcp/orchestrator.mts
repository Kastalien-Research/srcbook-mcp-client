import { generateText, jsonSchema, stepCountIs, tool, type ModelMessage, type ToolSet } from 'ai';
import type { PromptMessage } from '@modelcontextprotocol/client';
import { randomid, type MarkdownCellType, type McpCellType } from '@srcbook/shared';
import { getModel } from '../ai/config.mjs';
import { addCell } from '../session.mjs';
import type { SessionType } from '../types.mjs';
import { AuthRequiredError, waitForSignIn } from './auth.mjs';
import { runMcpCell, stopMcpCell } from './cells.mjs';
import { getPrompt, listPrompts, listTools, readResource } from './client.mjs';
import { listServers, type McpServerType } from './store.mjs';

type Broadcast = (event: string, payload: Record<string, any>) => void;

type Run = { abort: AbortController; cellId?: string };

const runs = new Map<string, Run>();

// Enough for a research run, a follow-up or two and a counter-search; a loop that has not
// settled by then is not going to.
const MAX_STEPS = 8;
const MAX_OUTPUT_TOKENS = 16_000;

const SYSTEM = `You are the research orchestrator inside a notebook. A person has asked a question about how things stand right now, and you gather the evidence that will be used to answer it.

You work by calling the tools of a research server. Every call you make becomes a cell in the notebook that the person can see, so they are watching the evidence come in.

Gather evidence with the research tool. Give it the question and leave the terms of the run (what would settle the question, how recent the evidence must be, how much to read) unset: the person at the notebook is asked for those, and their answer is the standard the evidence will be judged against. Use the other tools when a specific page or a specific search would fill a gap the research run left.

You are gathering, not answering: a separate assessment is made from the sources once you are done. When the evidence covers the question, stop calling tools and write two or three sentences on what was gathered and what is still missing.`;

class Stopped extends Error {}

export function stopOrchestrator(session: SessionType) {
  const run = runs.get(session.id);
  if (!run) return false;
  run.abort.abort(new Stopped());
  if (run.cellId) stopMcpCell(session, run.cellId);
  return true;
}

/**
 * The agent loop. A model decides which tools to call; each call is made by adding a
 * tool-call cell to the notebook and running it, so the loop advances through cells. It then
 * gets each of the server's prompts answered by a model call that starts from nothing but
 * that prompt and the sources, and ends by adding the assessment as the last cell.
 */
export function startOrchestrator(session: SessionType, question: string, broadcast: Broadcast) {
  if (runs.has(session.id)) return;
  const run: Run = { abort: new AbortController() };
  runs.set(session.id, run);
  const { signal } = run.abort;

  const update = (status: string, extra: Record<string, any> = {}) =>
    broadcast('orchestrator:updated', { status, ...extra });

  const addMarkdown = async (text: string) => {
    const cell: MarkdownCellType = { id: randomid(), type: 'markdown', text };
    const index = session.cells.length;
    await addCell(session, cell, index);
    broadcast('cell:created', { index, cell });
    return cell;
  };

  (async () => {
    update('running', { message: 'Connecting to the research server' });

    const server = (await listServers())[0];
    if (!server) throw new Error('No MCP server has been added to the app');

    const model = await getModel();
    const freshCall = async (messages: ModelMessage[]) => {
      const { text } = await generateText({
        model,
        messages,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        abortSignal: signal,
      });
      return text;
    };

    const { tools: mcpTools } = await signedIn(server, signal, update, () => listTools(server));

    // The collection of the most recent research run: what the prompts are asked about.
    let collection: { id: string; uri: string } | undefined;
    let cellCount = 0;

    const runAsCell = async (name: string, args: Record<string, any>) => {
      const cell: McpCellType = {
        id: randomid(),
        type: 'mcp',
        filename: `${name.replace(/[^a-zA-Z0-9_-]/g, '-')}-${++cellCount}-${randomid(4)}.mcp.json`,
        server: server.id,
        tool: name,
        arguments: args,
        status: 'idle',
      };
      const index = session.cells.length;
      await addCell(session, cell, index);
      broadcast('cell:created', { index, cell });
      run.cellId = cell.id;
      update('running', { message: `Running ${name}` });

      const outcome = await runMcpCell(session, cell.id, (event, payload) => {
        // The loop is the cell's while it runs: when the cell waits on the person, so does it.
        if (event === 'cell:updated' && payload.cell?.id === cell.id) {
          const status = payload.cell.status;
          if (status === 'needs-input') update('waiting', { message: `${name} needs your input` });
          if (status === 'needs-auth') update('waiting', { message: `${name} needs a sign-in` });
          if (status === 'running') update('running', { message: `Running ${name}` });
        }
        broadcast(event, payload);
      });
      run.cellId = undefined;

      if (outcome.kind === 'stopped') throw new Stopped();
      if (outcome.kind === 'error') return { error: outcome.message };

      const structured = outcome.result.structuredContent as Record<string, any> | undefined;
      if (
        typeof structured?.collection === 'string' &&
        typeof structured.collectionUri === 'string'
      ) {
        collection = { id: structured.collection, uri: structured.collectionUri };
      }
      return structured ?? { content: outcome.result.content, isError: outcome.result.isError };
    };

    const tools: ToolSet = {};
    for (const mcpTool of mcpTools) {
      tools[mcpTool.name] = tool({
        description: mcpTool.description,
        inputSchema: jsonSchema(mcpTool.inputSchema as Parameters<typeof jsonSchema>[0]),
        execute: (args) => runAsCell(mcpTool.name, args as Record<string, any>),
      });
    }

    await addMarkdown(`## Question\n\n${question}`);

    const gathered = await generateText({
      model,
      system: SYSTEM,
      prompt: question,
      tools,
      stopWhen: stepCountIs(MAX_STEPS),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      abortSignal: signal,
    });

    if (!collection) {
      throw new Error('No research run completed, so there are no sources to assess');
    }
    const run_ = collection as { id: string; uri: string };
    if (gathered.text.trim()) await addMarkdown(`## Evidence gathered\n\n${gathered.text.trim()}`);

    update('running', { message: 'Reading the sources' });
    const sources = await readSources(server, run_.uri);
    const evidence = sourcesAsText(sources);

    const { prompts } = await listPrompts(server);
    const has = (name: string) => prompts.some((prompt) => prompt.name === name);

    // Each prompt goes to a model call of its own, which sees the prompt and the sources and
    // nothing of how the evidence was gathered or what any other call concluded.
    update('running', { message: 'Assessing the sources' });
    const assess = await getPrompt(server, 'assess', { question, collection: run_.id });
    const assessment = await freshCall(withSources(assess.messages, evidence));
    await addMarkdown(`## First assessment\n\n${assessment.trim()}`);

    let challenge: string | undefined;
    if (has('red_team')) {
      update('running', { message: 'Arguing against the assessment' });
      const redTeam = await getPrompt(server, 'red_team', { question, answer: assessment });
      challenge = await freshCall(withSources(redTeam.messages, evidence));
      await addMarkdown(`## The case against it\n\n${challenge.trim()}`);
    }

    update('running', { message: 'Writing the assessment' });
    const verdict = await freshCall([
      {
        role: 'user',
        content: [
          `A question was researched, assessed, and then the assessment was argued against. Write the final assessment for the person who asked.`,
          `Question: ${question}`,
          `<assessment>\n${assessment}\n</assessment>`,
          challenge ? `<case_against>\n${challenge}\n</case_against>` : '',
          `Start with the answer in one sentence. Then say how confident it is and why, which points of the case against it held up and which did not, and what new evidence would change the answer. Keep it to what a reader needs; cite sources by title.`,
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ]);

    const sourceList = sources.map((source) => `- [${source.title}](${source.url})`).join('\n');
    const cell = await addMarkdown(
      `## Assessment\n\n${verdict.trim()}\n\n### Sources read\n\n${sourceList}`,
    );
    update('done', { assessmentCellId: cell.id });
  })()
    .catch((e) => {
      if (e instanceof Stopped || signal.aborted) return update('stopped');
      console.error(e);
      update('failed', { error: e instanceof Error ? e.message : String(e) });
    })
    .finally(() => runs.delete(session.id));
}

// Runs a request that is not a cell's. If it needs a sign-in, the loop waits for one.
async function signedIn<T>(
  server: McpServerType,
  signal: AbortSignal,
  update: (status: string, extra?: Record<string, any>) => void,
  request: () => Promise<T>,
): Promise<T> {
  for (;;) {
    try {
      return await request();
    } catch (e) {
      if (!(e instanceof AuthRequiredError)) throw e;
      update('waiting', {
        message: 'Sign in to the research server to continue',
        authorizationUrl: e.authorizationUrl,
      });
      await waitForSignIn(server, signal).catch(() => {
        throw new Stopped();
      });
      update('running', { message: 'Signed in' });
    }
  }
}

type Source = { uri: string; url: string; title: string; text: string };

// A research run's collection is a resource listing the sources it read; each source is a
// resource holding the page.
async function readSources(server: McpServerType, collectionUri: string): Promise<Source[]> {
  const collection = JSON.parse(await resourceText(server, collectionUri)) as {
    sources?: { uri: string; url: string; title: string }[];
  };
  return Promise.all(
    (collection.sources ?? []).map(async (source) => ({
      ...source,
      text: await resourceText(server, source.uri),
    })),
  );
}

async function resourceText(server: McpServerType, uri: string) {
  const { contents } = await readResource(server, uri);
  return contents.map((content) => ('text' in content ? content.text : '')).join('\n');
}

function sourcesAsText(sources: Source[]) {
  return sources
    .map(
      (source, i) =>
        `<source index="${i + 1}" title=${JSON.stringify(source.title)} url="${source.url}">\n${source.text}\n</source>`,
    )
    .join('\n\n');
}

// A prompt's messages, as the server wrote them, with the sources put first.
function withSources(messages: PromptMessage[], evidence: string): ModelMessage[] {
  const converted = messages.map((message): ModelMessage => {
    const text =
      message.content.type === 'text'
        ? message.content.text
        : message.content.type === 'resource' && 'text' in message.content.resource
          ? message.content.resource.text
          : '';
    return { role: message.role, content: text };
  });
  return [{ role: 'user', content: `<sources>\n${evidence}\n</sources>` }, ...converted];
}
