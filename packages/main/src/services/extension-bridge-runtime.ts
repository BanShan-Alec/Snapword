import {
  DEFAULT_PERSONA_ID,
  DEFAULT_PERSONA_NAME,
  DEFAULT_PERSONA_PROMPT,
} from '@app/shared/constants/preferences';
import type { ModelRef } from '@app/shared/schemas/model-providers';
import { configService } from './config.service';
import type {
  BridgeHistoryRecordInput,
  BridgePersona,
  ExtensionBridgeHandlerDeps,
} from './extension-bridge-handler';
import { pageTranslationHistoryService } from './page-translation-history.service';
import { personasService } from './personas.service';
import { translationService } from './translation.service';
import { translationCacheService } from './translation-cache.service';

function resolveBridgePersona(personaId?: string | null): BridgePersona {
  const trimmedId = personaId?.trim();

  try {
    const personas = personasService.listPersonas();
    const defaultPersona =
      personas.find((p) => p.isDefault) ?? personasService.getActiveDefaultPersona();
    const matched = trimmedId ? personas.find((p) => p.id === trimmedId) : undefined;
    if (matched) {
      return { id: matched.id, name: matched.name, prompt: matched.prompt };
    }
    if (trimmedId) {
      return {
        id: trimmedId,
        name: defaultPersona.name,
        prompt: defaultPersona.prompt,
      };
    }
    return {
      id: defaultPersona.id,
      name: defaultPersona.name,
      prompt: defaultPersona.prompt,
    };
  } catch {
    return {
      id: trimmedId || DEFAULT_PERSONA_ID,
      name: DEFAULT_PERSONA_NAME,
      prompt: DEFAULT_PERSONA_PROMPT,
    };
  }
}

/**
 * 生产装配：桥接处理器复用主进程既有句子翻译管线、持久化缓存与网页翻译记录仓储。
 * 刻意不经过桌面端划词协调器（本次运行 200 条内存 LRU）——两者职责正交。
 */
export function createExtensionBridgeRuntimeDeps(options?: {
  appVersion?: string;
}): ExtensionBridgeHandlerDeps {
  return {
    translate: (input, callbacks) => translationService.translate(input, callbacks),
    resolvePersona: resolveBridgePersona,
    resolveModel: (modelOverride?: ModelRef) => {
      const runtime = configService.getEffectiveModelRuntimeConfig(modelOverride);
      return runtime.primary?.modelId ?? null;
    },
    contextVersion: () => translationCacheService.resolveContextVersion(),
    cacheLookup: ({ sourceText, model, contextVersion }) =>
      translationCacheService.getRepository().lookup(sourceText, model, contextVersion)
        ?.resultText ?? null,
    cacheStore: ({ sourceText, model, contextVersion, resultText }) => {
      translationCacheService.store({ sourceText, model, contextVersion, resultText });
    },
    recordHistory: (input: BridgeHistoryRecordInput) => {
      pageTranslationHistoryService.upsertRecord(input);
    },
    appVersion: options?.appVersion,
  };
}
