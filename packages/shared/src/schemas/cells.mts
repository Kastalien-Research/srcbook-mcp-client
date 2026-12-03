import z from 'zod';

export const TitleCellSchema = z.object({
  id: z.string(),
  type: z.literal('title'),
  text: z.string(),
});

export const MarkdownCellSchema = z.object({
  id: z.string(),
  type: z.literal('markdown'),
  text: z.string(),
});

export const PackageJsonCellSchema = z.object({
  id: z.string(),
  type: z.literal('package.json'),
  source: z.string(),
  filename: z.literal('package.json'),
  status: z.enum(['idle', 'running', 'failed']),
});

export const CodeCellSchema = z.object({
  id: z.string(),
  type: z.literal('code'),
  source: z.string(),
  language: z.enum(['javascript', 'typescript']),
  filename: z.string(),
  status: z.enum(['idle', 'running']),
});

// A tool call on an MCP server. `server` is the id of a server added through /api/mcp/servers.
// It is saved as src/<filename>, and a completed run writes its result beside it.
export const McpCellSchema = z.object({
  id: z.string(),
  type: z.literal('mcp'),
  filename: z.string(),
  server: z.string(),
  tool: z.string(),
  arguments: z.record(z.string(), z.any()),
  status: z.enum(['idle', 'running', 'needs-input', 'needs-auth']),
});

// Placeholder cells are used when instructing AI where to insert generated cell(s).
export const PlaceholderCellSchema = z.object({
  id: z.string(),
  type: z.literal('placeholder'),
  text: z.string(),
});

export const CellSchema = z.union([
  TitleCellSchema,
  MarkdownCellSchema,
  PackageJsonCellSchema,
  CodeCellSchema,
  McpCellSchema,
]);

export const CellWithPlaceholderSchema = z.union([
  TitleCellSchema,
  MarkdownCellSchema,
  PackageJsonCellSchema,
  CodeCellSchema,
  McpCellSchema,
  PlaceholderCellSchema,
]);

// Used to parse metadata from a srcbook header in .src.md.
//
// i.e. <!-- srcbook:{"language": "javascript"} -->
//
export const SrcbookMetadataSchema = z.object({
  language: z.enum(['javascript', 'typescript']),
  'tsconfig.json': z.optional(z.string()),
});

///////////////////////////////////////////
// ATTRIBUTES ALLOWED IN UPDATE REQUESTS //
///////////////////////////////////////////

export const TitleCellUpdateAttrsSchema = z.object({
  text: z.string().max(44, 'Title must be 44 characters or fewer'),
});

export const MarkdownCellUpdateAttrsSchema = z.object({
  text: z.string(),
});

export const PackageJsonCellUpdateAttrsSchema = z.object({
  source: z.string(),
});

// filename not allowed here because renaming
// a file has a separate websocket message.
export const CodeCellUpdateAttrsSchema = z.object({
  source: z.string(),
});

export const McpCellUpdateAttrsSchema = z.object({
  server: z.string().optional(),
  tool: z.string(),
  arguments: z.record(z.string(), z.any()),
});

export const CellUpdateAttrsSchema = z.union([
  TitleCellUpdateAttrsSchema,
  MarkdownCellUpdateAttrsSchema,
  PackageJsonCellUpdateAttrsSchema,
  CodeCellUpdateAttrsSchema,
  McpCellUpdateAttrsSchema,
]);
