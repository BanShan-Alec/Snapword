/**
 * `@app/local-llm-service` 主进程 ↔ utilityProcess 结构化消息协议定义。
 */

export const LOCAL_LLM_PROTOCOL_VERSION = 1 as const;

export type LocalLlmAccelerator = 'vulkan' | 'metal' | 'cuda' | 'cpu' | 'mock';

export type LocalLlmGpuPreference = 'auto' | 'cpu';

export type LocalLlmServiceState =
  | 'starting'
  | 'ready'
  | 'loading'
  | 'generating'
  | 'stopping'
  | 'error';

export type LocalLlmErrorCode =
  | 'PROTOCOL_ERROR'
  | 'MODEL_NOT_LOADED'
  | 'MODEL_LOAD_FAILED'
  | 'GPU_INIT_FAILED'
  | 'GENERATION_FAILED'
  | 'ABORTED'
  | 'BUSY'
  | 'INVALID_SCHEMA'
  | 'BACKEND_UNAVAILABLE';

export type LocalLlmFinishReason = 'stop' | 'length';

export interface LocalLlmMessageEnvelope {
  protocolVersion: typeof LOCAL_LLM_PROTOCOL_VERSION;
  sentAt: string;
}

// ---------------------------------------------------------------------------
// Main → Service messages
// ---------------------------------------------------------------------------

export interface LocalLlmHelloAckMessage extends LocalLlmMessageEnvelope {
  type: 'hello_ack';
}

export interface LocalLlmLoadModelMessage extends LocalLlmMessageEnvelope {
  type: 'load_model';
  requestId: string;
  modelId: string;
  modelPath: string;
  gpuPreference?: LocalLlmGpuPreference;
  contextSize?: number;
}

export interface LocalLlmUnloadModelMessage extends LocalLlmMessageEnvelope {
  type: 'unload_model';
  requestId: string;
}

export interface LocalLlmGenerateMessage extends LocalLlmMessageEnvelope {
  type: 'generate';
  requestId: string;
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  disableThinking?: boolean;
  jsonSchema?: Record<string, unknown>;
  stream?: boolean;
}

export interface LocalLlmAbortMessage extends LocalLlmMessageEnvelope {
  type: 'abort';
  requestId: string;
  reason?: string;
}

export interface LocalLlmStatusMessage extends LocalLlmMessageEnvelope {
  type: 'status';
  requestId: string;
}

export interface LocalLlmShutdownMessage extends LocalLlmMessageEnvelope {
  type: 'shutdown';
  requestId: string;
}

export type LocalLlmMainMessage =
  | LocalLlmHelloAckMessage
  | LocalLlmLoadModelMessage
  | LocalLlmUnloadModelMessage
  | LocalLlmGenerateMessage
  | LocalLlmAbortMessage
  | LocalLlmStatusMessage
  | LocalLlmShutdownMessage;

// ---------------------------------------------------------------------------
// Service → Main messages
// ---------------------------------------------------------------------------

export interface LocalLlmHelloMessage extends LocalLlmMessageEnvelope {
  type: 'hello';
  serviceVersion: string;
  isMock: boolean;
  pid: number;
  startedAt: string;
}

export interface LocalLlmReadyMessage extends LocalLlmMessageEnvelope {
  type: 'ready';
  isMock: boolean;
  accelerator: LocalLlmAccelerator | null;
  activeModelId: string | null;
}

export interface LocalLlmModelLoadedMessage extends LocalLlmMessageEnvelope {
  type: 'model_loaded';
  requestId: string;
  modelId: string;
  accelerator: LocalLlmAccelerator;
  loadTimeMs: number;
  isMock: boolean;
}

export interface LocalLlmModelUnloadedMessage extends LocalLlmMessageEnvelope {
  type: 'model_unloaded';
  requestId: string;
  previousModelId: string | null;
}

export interface LocalLlmChunkMessage extends LocalLlmMessageEnvelope {
  type: 'chunk';
  requestId: string;
  delta: string;
  seq: number;
}

export interface LocalLlmDoneMessage extends LocalLlmMessageEnvelope {
  type: 'done';
  requestId: string;
  text: string;
  accelerator: LocalLlmAccelerator;
  elapsedMs: number;
  finishReason: LocalLlmFinishReason;
}

export interface LocalLlmAbortedMessage extends LocalLlmMessageEnvelope {
  type: 'aborted';
  requestId: string;
  reason?: string;
}

export interface LocalLlmErrorMessage extends LocalLlmMessageEnvelope {
  type: 'error';
  requestId?: string;
  code: LocalLlmErrorCode;
  message: string;
  retryable?: boolean;
  fallbackToCpuSuggested?: boolean;
}

export interface LocalLlmStatusResultMessage extends LocalLlmMessageEnvelope {
  type: 'status_result';
  requestId: string;
  state: LocalLlmServiceState;
  isMock: boolean;
  accelerator: LocalLlmAccelerator | null;
  activeModelId: string | null;
  uptimeMs: number;
}

export interface LocalLlmShutdownAckMessage extends LocalLlmMessageEnvelope {
  type: 'shutdown_ack';
  requestId: string;
}

export type LocalLlmServiceMessage =
  | LocalLlmHelloMessage
  | LocalLlmReadyMessage
  | LocalLlmModelLoadedMessage
  | LocalLlmModelUnloadedMessage
  | LocalLlmChunkMessage
  | LocalLlmDoneMessage
  | LocalLlmAbortedMessage
  | LocalLlmErrorMessage
  | LocalLlmStatusResultMessage
  | LocalLlmShutdownAckMessage;

export type LocalLlmMessage = LocalLlmMainMessage | LocalLlmServiceMessage;
