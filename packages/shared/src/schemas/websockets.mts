import z from 'zod';
import {
  CellSchema,
  MarkdownCellSchema,
  CodeCellSchema,
  McpCellSchema,
  CellUpdateAttrsSchema,
} from './cells.mjs';
import {
  TsServerDefinitionLocationSchema,
  TsServerDiagnosticSchema,
  TsServerQuickInfoRequestSchema,
  TsServerQuickInfoResponseSchema,
  TsServerCompletionEntriesSchema,
} from './tsserver.mjs';

// A _message_ over websockets
export const WebSocketMessageSchema = z.tuple([
  z.string(), // The _topic_, eg: "sessions:123"
  z.string(), // The _event_, eg: "cell:updated"
  z.record(z.string(), z.any()), // The _payload_, eg: "{cell: {<cell properties>}}"
]);

export const CellExecPayloadSchema = z.object({
  cellId: z.string(),
});

export const CellStopPayloadSchema = z.object({
  cellId: z.string(),
});

export const CellCreatePayloadSchema = z.object({
  index: z.number(),
  cell: z.union([MarkdownCellSchema, CodeCellSchema, McpCellSchema]),
});

export const CellUpdatePayloadSchema = z.object({
  cellId: z.string(),
  updates: CellUpdateAttrsSchema,
});

export const CellFormatPayloadSchema = z.object({
  cellId: z.string(),
});

export const AiGenerateCellPayloadSchema = z.object({
  cellId: z.string(),
  prompt: z.string(),
});

export const AiFixDiagnosticsPayloadSchema = z.object({
  cellId: z.string(),
  diagnostics: z.string(),
});

export const CellRenamePayloadSchema = z.object({
  cellId: z.string(),
  filename: z.string(),
});

export const CellDeletePayloadSchema = z.object({
  cellId: z.string(),
});

export const CellErrorPayloadSchema = z.object({
  cellId: z.string(),
  errors: z.array(
    z.object({
      message: z.string(),
      attribute: z.string().optional(),
    }),
  ),
});

export const CellUpdatedPayloadSchema = z.object({
  cell: CellSchema,
});

export const CellFormattedPayloadSchema = z.object({
  cellId: z.string(),
  cell: CellSchema,
});
export const AiGeneratedCellPayloadSchema = z.object({
  cellId: z.string(),
  output: z.string(),
});

export const CellOutputPayloadSchema = z.object({
  cellId: z.string(),
  output: z.object({
    type: z.enum(['stdout', 'stderr']),
    data: z.string(),
  }),
});

export const DepsValidatePayloadSchema = z.object({});

export const DepsValidateResponsePayloadSchema = z.object({
  packages: z.array(z.string()).optional(),
});

export const TsServerStartPayloadSchema = z.object({});

export const TsServerStopPayloadSchema = z.object({});

export const TsServerCellDiagnosticsPayloadSchema = z.object({
  cellId: z.string(),
  diagnostics: z.array(TsServerDiagnosticSchema),
});

export const TsServerCellSuggestionsPayloadSchema = z.object({
  cellId: z.string(),
  diagnostics: z.array(TsServerDiagnosticSchema),
});

export const TsServerQuickInfoRequestPayloadSchema = z.object({
  cellId: z.string(),
  request: TsServerQuickInfoRequestSchema,
});

export const TsServerQuickInfoResponsePayloadSchema = z.object({
  response: TsServerQuickInfoResponseSchema,
});

export const TsServerDefinitionLocationRequestPayloadSchema = z.object({
  cellId: z.string(),
  request: TsServerQuickInfoRequestSchema,
});

export const TsServerDefinitionLocationResponsePayloadSchema = z.object({
  response: TsServerDefinitionLocationSchema,
});

export const TsServerCompletionEntriesPayloadSchema = z.object({
  response: TsServerCompletionEntriesSchema,
});

export const TsConfigUpdatePayloadSchema = z.object({
  source: z.string(),
});

export const TsConfigUpdatedPayloadSchema = z.object({
  source: z.string(),
});

///////////////////////
// APPS & NOTEBOOKS //
///////////////////////
export const DepsInstallPayloadSchema = z.object({
  packages: z.array(z.string()).optional(),
});

/////////
// MCP //
/////////

// Sent by the server when it adds a cell itself (the orchestrator does).
export const CellCreatedPayloadSchema = z.object({
  index: z.number(),
  cell: CellSchema,
});

export const McpProgressPayloadSchema = z.object({
  cellId: z.string(),
  progress: z.number(),
  total: z.number().optional(),
  message: z.string().optional(),
});

// `inputRequests` and `inputResponses` are passed through in the shapes the MCP
// specification gives them, keyed by the identifiers the server chose.
export const McpInputRequestPayloadSchema = z.object({
  cellId: z.string(),
  inputRequests: z.record(z.string(), z.any()),
});

export const McpInputResponsePayloadSchema = z.object({
  cellId: z.string(),
  inputResponses: z.record(z.string(), z.any()),
});

export const McpAuthRequestPayloadSchema = z.object({
  cellId: z.string(),
  authorizationUrl: z.string(),
});

export const McpResultPayloadSchema = z.object({
  cellId: z.string(),
  result: z.record(z.string(), z.any()),
});

export const McpErrorPayloadSchema = z.object({
  cellId: z.string(),
  message: z.string(),
});

export const McpResourcesChangedPayloadSchema = z.object({
  server: z.string(),
  resources: z
    .array(z.object({ uri: z.string(), name: z.string(), title: z.string().optional() }))
    .optional(),
});

export const OrchestratorStartPayloadSchema = z.object({
  question: z.string(),
});

export const OrchestratorStopPayloadSchema = z.object({});

export const OrchestratorUpdatedPayloadSchema = z.object({
  status: z.enum(['running', 'waiting', 'done', 'failed', 'stopped']),
  message: z.string().optional(),
  assessmentCellId: z.string().optional(),
  authorizationUrl: z.string().optional(),
  error: z.string().optional(),
});
