// Forge — TypeScript interfaces and data model types

// ─── Task Status ─────────────────────────────────────────────────────────────

export type TaskStatus = 'accepted' | 'running' | 'completed' | 'failed';

// ─── Task Payload (Request Body) ─────────────────────────────────────────────

export interface TaskPayload {
  /** Task description, 1–100,000 characters */
  description: string;

  /** Context for the task, 1–500,000 characters */
  context: string;

  /** Permitted tool names, 1–50 items */
  toolConstraints: string[];

  /** File/directory path patterns, 0–100 items */
  contextBoundaries: string[];

  /** Optional: max execution turns, 1–200 */
  maxTurns?: number;

  /** Optional: system prompt prepended to session, max 50,000 chars */
  systemPrompt?: string;

  /** Optional: key-value metadata, max 20 entries */
  metadata?: Record<string, string>;
}

// ─── Task Error and Result ───────────────────────────────────────────────────

export interface TaskError {
  category: 'sdk_error' | 'timeout' | 'tool_failure' | 'context_limit' | 'unknown';
  message: string;
}

export interface TaskResult {
  summary: string;
  totalToolCalls: number;
  durationMs: number;
}

// ─── Task Record (Internal State) ────────────────────────────────────────────

export interface TaskRecord {
  id: string;
  status: TaskStatus;
  payload: TaskPayload;
  createdAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  events: ExecutionEvent[];
  abortController: AbortController;
  error?: TaskError;
  result?: TaskResult;
  subscribers: Set<SSESubscriber>;
}

/** Callback type for SSE subscribers */
export type SSESubscriber = (event: ExecutionEvent) => void;

// ─── Execution Events (SSE Payload) ──────────────────────────────────────────

export interface ExecutionEvent {
  type: 'tool_call' | 'stdout' | 'stderr' | 'progress' | 'result' | 'error';
  sequence: number;
  timestamp: string;
  data: ToolCallEvent | OutputEvent | ProgressEvent | ResultEvent | ErrorEvent;
}

export interface ToolCallEvent {
  toolName: string;
  input: Record<string, unknown>;
  result?: string;
  durationMs: number;
}

export interface OutputEvent {
  content: string;
}

export interface ProgressEvent {
  phase: 'initializing' | 'executing' | 'finalizing';
}

export interface ResultEvent {
  status: 'completed' | 'failed';
  summary: string;
  totalToolCalls: number;
}

export interface ErrorEvent {
  category: 'sdk_error' | 'timeout' | 'tool_failure' | 'context_limit' | 'unknown';
  message: string;
}

// ─── Tool Call Log Entry (Execution Log) ─────────────────────────────────────

export interface ToolCallLogEntry {
  taskId: string;
  timestamp: string;
  toolName: string;
  durationMs: number;
  outcome: 'success' | 'failure';
  errorCategory?: 'timeout' | 'permission_denied' | 'api_error' | 'tool_error' | 'unknown';
  // Metadata fields for log organization
  projectId?: string;
  caller?: string;
  sessionId?: string;
}

// ─── API Responses ───────────────────────────────────────────────────────────

/** POST /tasks — 201 */
export interface TaskSubmitResponse {
  taskId: string;
  status: 'accepted';
  streamUrl: string;
}

/** GET /tasks/:id/status — 200 */
export interface TaskStatusResponse {
  taskId: string;
  status: TaskStatus;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  error?: TaskError;
  result?: TaskResult;
  metadata?: Record<string, string>;
}

/** GET /tasks/:id/output — 200 */
export interface TaskOutputResponse {
  taskId: string;
  events: ExecutionEvent[];
  totalEvents: number;
  bufferOverflow: boolean;
}

/** GET /health — 200 */
export interface HealthResponse {
  status: 'healthy' | 'degraded';
  version: string;
  runningTasks: number;
  availableSlots: number;
  uptime: number;
}

/** Error responses */
export interface ErrorResponse {
  error: string;
  details?: ValidationError[];
}

export interface ValidationError {
  field: string;
  reason: string;
}

// ─── Configuration ───────────────────────────────────────────────────────────

export interface ForgeConfig {
  port: number;
  apiKey: string;
  openrouterApiKey: string;
  openrouterModel: string;
  openrouterBaseUrl: string;
  openrouterMaxTokens: number;
  maxConcurrent: number;
  outputRetentionMs: number;
  maxEventsPerTask: number;
  maxPayloadBytes: number;
  logFilePath: string;
  maxLogFileBytes: number;
  sessionTimeoutMs: number;
}
