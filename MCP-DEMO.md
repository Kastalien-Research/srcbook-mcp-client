# Running the MCP research demo

This walks through the notebook's MCP client in the UI: one tool call as a cell, and the
research orchestrator, which runs tool-call cells itself and ends with an assessment.

It needs the research server running, a Google OAuth client (the same one the research server
uses), an Exa API key and an Anthropic API key. Node 24 and pnpm.

## Before you open the app

1. Clone and start the research server,
   [example-research-server](https://github.com/Kastalien-Research/example-research-server),
   with the OAuth client's ID in the environment:

   ```sh
   git clone https://github.com/Kastalien-Research/example-research-server
   cd example-research-server
   pnpm install
   OAUTH_CLIENT_ID=<client ID> pnpm start
   ```

   It listens at `http://localhost:2160/mcp`. Its README says how to create the OAuth client.

2. Build and start the notebook app from this folder, with the same OAuth client in the
   environment:

   ```sh
   pnpm build
   OAUTH_CLIENT_ID=<client ID> OAUTH_CLIENT_SECRET=<client secret> \
     node srcbook/dist/bin/cli.mjs start --port 2150
   ```

   It opens `http://localhost:2150` in your browser. The sign-in comes back to
   `http://127.0.0.1:2150/api/mcp/oauth/callback`, so the port matters if the OAuth client
   restricts redirects.

## One-time setup in the app

3. Open Settings (the gear in the left rail), choose Anthropic as the AI provider, enter the
   API key and save. Check that the model field reads `claude-opus-5-5`. If it still says
   `gpt-4o`, change it, or every model call fails.
4. Create a new TypeScript notebook from the home page.
5. In the "Research orchestrator" panel under the title, the server URL field is pre-filled
   with `http://localhost:2160/mcp`. Click **Add server**. The field is replaced by
   "MCP server: http://localhost:2160/mcp" at the top right of the panel.

The app remembers the server in `~/.srcbook/mcp-servers.json` and the sign-in in
`~/.srcbook/mcp-tokens.json`.

## The orchestrator run

6. Type a question into the panel's field, for example:

   > Do Claude Code, Codex, OpenCode and Cursor support the 2026-07-28 MCP specification yet?

   Press Enter or click **Start**. The status line shows "Working · Connecting to the research
   server".

7. If you are not signed in, the status changes to "Waiting for you · Sign in to the research
   server to continue" with a **Sign in** link. Click it, sign in with Google in the new tab,
   then return to the notebook tab. The run continues by itself.
8. A "Question" cell appears, then an MCP cell with `research` selected and the question in
   its arguments. The cell goes to "Running".
9. If no Exa key is linked on the research server, the cell asks you to visit a link. Open
   it, enter the Exa key on that page, then come back and confirm in the cell.
10. The cell shows the terms form. Fill in **criteria** (what would make the answer yes),
    choose **recency** and **depth**, and click **Submit**. `quick` reads 3 sources in about
    15 seconds.
11. The cell shows a progress bar ("6/7 · Read: …") and a "Sources read" list that grows as
    the server reads. When it finishes, the result appears under "Result", with "Structured
    content" expandable.
12. The orchestrator may add more MCP cells (`web_search`, `fetch_page`) and run them. You
    only act if one of them asks for input.
13. Markdown cells then appear in order: "Evidence gathered", "First assessment", "The case
    against it", and last "Assessment", with the sources listed. The status line reads "Done".
    Expect two to four minutes in total.

## Stopping

14. **Stop** in the orchestrator panel ends the whole run and the cell it is running. The
    status reads "Stopped".
15. **Stop** on a single running cell cancels just that call. The research server records the
    run as cancelled.

## One tool call by hand

16. Hover between two cells, or go to the bottom of the notebook, and choose **MCP tool call**
    from the add-cell options.
17. Pick a tool from the dropdown, edit the JSON arguments (for `web_search`, for example,
    `{ "query": "MCP 2026-07-28 client support" }`), and click **Run**. The sign-in, link,
    form, progress and result behave as in the orchestrator run.

Each tool-call cell is saved in the notebook's folder as `src/<name>.mcp.json`, and its result
as `src/<name>.result.json`, which a TypeScript cell can import.
