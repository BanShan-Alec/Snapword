import type { ModelCapability } from './model-presets';

/**
 * 内置端侧模型目录清单（数据驱动，#108）：
 * - 首期提供 Qwen3.5-2B（极速轻量）与 Qwen3.5-4B（均衡高质）两档 Q4_K_M 量化预设；
 * - 默认优先 ModelScope 国内直连镜像源，失败自动故障转移至 HuggingFace 备源；
 * - 磁盘预检阈值恒为模型体积的 1.2 倍（覆盖 `.part` 临时文件与文件系统开销）。
 */

export const LOCAL_MODEL_DISK_SPACE_MULTIPLIER = 1.2 as const;

export const LOCAL_MODEL_IDS = {
  QWEN_3_5_2B: 'qwen3.5-2b',
  QWEN_3_5_4B: 'qwen3.5-4b',
} as const;

export type LocalModelId = (typeof LOCAL_MODEL_IDS)[keyof typeof LOCAL_MODEL_IDS];
export type LocalModelTier = 'lightweight' | 'balanced';

export interface LocalModelCatalogEntry {
  /** 模型唯一标识（与 snapword-local 服务商可用模型名一一对应） */
  readonly id: string;
  /** 面向用户的展示名称 */
  readonly displayName: string;
  /** 模型档位（极速轻量 / 均衡高质） */
  readonly tier: LocalModelTier;
  /** GGUF 量化精度标记 */
  readonly quantization: string;
  /** 具备的协议能力集合 */
  readonly capabilities: readonly ModelCapability[];
  /** 预计文件体积（字节） */
  readonly sizeBytes: number;
  /** 硬件与运行环境建议 */
  readonly recommendedHardware: string;
  /** 64 位小写 SHA-256 完整性校验哈希 */
  readonly sha256: string;
  /** 主下载源（ModelScope 国内直连） */
  readonly primaryUrl: string;
  /** 备用下载源（HuggingFace 故障转移） */
  readonly fallbackUrl: string;
  /** 落盘在 local-models/models/ 下的本地文件名 */
  readonly fileName: string;
}

export const LOCAL_MODEL_CATALOG: readonly LocalModelCatalogEntry[] = [
  {
    id: LOCAL_MODEL_IDS.QWEN_3_5_2B,
    displayName: 'Qwen3.5-2B',
    tier: 'lightweight',
    quantization: 'Q4_K_M',
    capabilities: ['translate', 'judge'],
    sizeBytes: 1_270_808_032,
    recommendedHardware: '8GB+ 内存，轻薄本 / 纯 CPU 流畅运行',
    sha256: 'aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223',
    primaryUrl:
      'https://modelscope.cn/models/unsloth/Qwen3.5-2B-GGUF/resolve/master/Qwen3.5-2B-Q4_K_M.gguf',
    fallbackUrl:
      'https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/main/Qwen3.5-2B-Q4_K_M.gguf',
    fileName: 'Qwen3.5-2B-Q4_K_M.gguf',
  },
  {
    id: LOCAL_MODEL_IDS.QWEN_3_5_4B,
    displayName: 'Qwen3.5-4B',
    tier: 'balanced',
    quantization: 'Q4_K_M',
    capabilities: ['translate', 'judge'],
    sizeBytes: 2_740_937_888,
    recommendedHardware: '16GB+ 内存，核显 / 独显推荐',
    sha256: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4',
    primaryUrl:
      'https://modelscope.cn/models/unsloth/Qwen3.5-4B-GGUF/resolve/master/Qwen3.5-4B-Q4_K_M.gguf',
    fallbackUrl:
      'https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf',
    fileName: 'Qwen3.5-4B-Q4_K_M.gguf',
  },
];

export function findLocalModelCatalogEntry(modelId: string): LocalModelCatalogEntry | undefined {
  return LOCAL_MODEL_CATALOG.find((entry) => entry.id === modelId);
}
