/**
 * `@app/local-llm-service` 唯一公开出口。
 *
 * 本包是「端侧推理服务」的单一运行时产物来源：`dist/index.cjs` 是 Electron utilityProcess
 * 里运行的端侧推理守护进程入口，经动态 ESM import 加载外部依赖 `node-llama-cpp`。
 * 主进程只按包名解析它的路径并 fork，不 import 它的任何值（ADR-0012 / ADR-0015）。
 */
import {
  type CreateLocalLlmBackendOptions,
  createLocalLlmBackend,
  type ILocalLlmBackend,
  LocalLlmBackendError,
  type LocalLlmBackendInfo,
  type LocalLlmGenerateInput,
  type LocalLlmGenerateResult,
  type LocalLlmLoadModelInput,
  type LocalLlmLoadModelResult,
  MockLocalLlmBackend,
  type MockLocalLlmBackendOptions,
  NodeLlamaCppBackend,
  type NodeLlamaCppBackendOptions,
  type NodeLlamaCppChatSessionLike,
  type NodeLlamaCppContextLike,
  type NodeLlamaCppGrammarLike,
  type NodeLlamaCppInstanceLike,
  type NodeLlamaCppModelLike,
  type NodeLlamaCppModule,
  type NodeLlamaCppSequenceLike,
  normalizeJsonSchemaForLlama,
  shouldUseMockLocalLlm,
} from './backend.ts';
import {
  LOCAL_LLM_PROTOCOL_VERSION,
  type LocalLlmAbortedMessage,
  type LocalLlmAbortMessage,
  type LocalLlmAccelerator,
  type LocalLlmChunkMessage,
  type LocalLlmDoneMessage,
  type LocalLlmErrorCode,
  type LocalLlmErrorMessage,
  type LocalLlmFinishReason,
  type LocalLlmGenerateMessage,
  type LocalLlmGpuPreference,
  type LocalLlmHelloAckMessage,
  type LocalLlmHelloMessage,
  type LocalLlmLoadModelMessage,
  type LocalLlmMainMessage,
  type LocalLlmMessage,
  type LocalLlmMessageEnvelope,
  type LocalLlmModelLoadedMessage,
  type LocalLlmModelUnloadedMessage,
  type LocalLlmReadyMessage,
  type LocalLlmServiceMessage,
  type LocalLlmServiceState,
  type LocalLlmShutdownAckMessage,
  type LocalLlmShutdownMessage,
  type LocalLlmStatusMessage,
  type LocalLlmStatusResultMessage,
  type LocalLlmUnloadModelMessage,
} from './protocol.ts';
import {
  getParentPort,
  LOCAL_LLM_SERVICE_VERSION,
  LocalLlmService,
  type LocalLlmServiceOptions,
  type MessagePortLike,
} from './service.ts';

export {
  type CreateLocalLlmBackendOptions,
  createLocalLlmBackend,
  getParentPort,
  type ILocalLlmBackend,
  LOCAL_LLM_PROTOCOL_VERSION,
  LOCAL_LLM_SERVICE_VERSION,
  type LocalLlmAbortedMessage,
  type LocalLlmAbortMessage,
  type LocalLlmAccelerator,
  LocalLlmBackendError,
  type LocalLlmBackendInfo,
  type LocalLlmChunkMessage,
  type LocalLlmDoneMessage,
  type LocalLlmErrorCode,
  type LocalLlmErrorMessage,
  type LocalLlmFinishReason,
  type LocalLlmGenerateInput,
  type LocalLlmGenerateMessage,
  type LocalLlmGenerateResult,
  type LocalLlmGpuPreference,
  type LocalLlmHelloAckMessage,
  type LocalLlmHelloMessage,
  type LocalLlmLoadModelInput,
  type LocalLlmLoadModelMessage,
  type LocalLlmLoadModelResult,
  type LocalLlmMainMessage,
  type LocalLlmMessage,
  type LocalLlmMessageEnvelope,
  type LocalLlmModelLoadedMessage,
  type LocalLlmModelUnloadedMessage,
  type LocalLlmReadyMessage,
  LocalLlmService,
  type LocalLlmServiceMessage,
  type LocalLlmServiceOptions,
  type LocalLlmServiceState,
  type LocalLlmShutdownAckMessage,
  type LocalLlmShutdownMessage,
  type LocalLlmStatusMessage,
  type LocalLlmStatusResultMessage,
  type LocalLlmUnloadModelMessage,
  type MessagePortLike,
  MockLocalLlmBackend,
  type MockLocalLlmBackendOptions,
  NodeLlamaCppBackend,
  type NodeLlamaCppBackendOptions,
  type NodeLlamaCppChatSessionLike,
  type NodeLlamaCppContextLike,
  type NodeLlamaCppGrammarLike,
  type NodeLlamaCppInstanceLike,
  type NodeLlamaCppModelLike,
  type NodeLlamaCppModule,
  type NodeLlamaCppSequenceLike,
  normalizeJsonSchemaForLlama,
  shouldUseMockLocalLlm,
};

/**
 * 启动端侧推理守护进程（utilityProcess 自启与手动启动共用同一条路径）。
 */
export function runLocalLlmService(
  port?: MessagePortLike,
  options?: Omit<LocalLlmServiceOptions, 'port'>,
): LocalLlmService {
  const service = new LocalLlmService({
    ...options,
    port: port ?? getParentPort() ?? undefined,
  });
  service.start();
  return service;
}

// utilityProcess 独立启动入口：只有真实跑在 utilityProcess 里（存在 parentPort）才自启，
// 主进程 / 单测 import 本模块时保持无副作用。
const parentPort = getParentPort();
if (parentPort) {
  runLocalLlmService(parentPort);
}
