import { MODEL_PROTOCOL_CAPABILITIES, type ModelCapability } from '@shared/constants/model-presets';
import type { ModelProviderDto } from '@shared/schemas/model-providers';

/**
 * 服务商 × 模型按协议能力过滤的共享纯逻辑（ADR-0011）：
 * 重译气泡（features/card/lib/retranslate.ts）、命令面板（components/layout/CommandPalette/lib/palette.ts）
 * 与设置页指派下拉（features/settings/lib/model-options.ts）三处消费，
 * 统一「协议不在能力表 → 视为无该能力」的空值兜底语义（不再各自 ?? [] / 直接索引）。
 * 零 IPC / 零 React，供组件与无头测试直接复用。
 */

export interface CapabilityModelEntry {
  provider: ModelProviderDto;
  modelId: string;
}

/** 协议是否具备目标能力（未知协议按无能力兜底，不抛错） */
export function protocolSupportsCapability(
  protocol: ModelProviderDto['protocol'],
  capability: ModelCapability,
): boolean {
  return MODEL_PROTOCOL_CAPABILITIES[protocol]?.includes(capability) ?? false;
}

/**
 * 展平服务商池为「服务商 × 模型」条目：仅保留具备目标能力协议下的模型，
 * 顺序沿用服务商池与各服务商 models 的既有顺序；entries 中同一服务商对象引用连续排列。
 */
export function filterModelsByCapability(
  providers: readonly ModelProviderDto[],
  capability: ModelCapability,
): CapabilityModelEntry[] {
  const entries: CapabilityModelEntry[] = [];
  for (const provider of providers) {
    if (!protocolSupportsCapability(provider.protocol, capability)) continue;
    for (const modelId of provider.models) {
      entries.push({ provider, modelId });
    }
  }
  return entries;
}
