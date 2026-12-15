/**
 * B-13 封帧：4 字节小端无符号长度前缀 + UTF-8 JSON 正文。
 * 与 `@app/extension/src/bridge/framing.ts` 保持同一线格式（契约 §4）。
 */
export const BRIDGE_FRAME_LENGTH_BYTES = 4;
export const BRIDGE_MAX_FRAME_BYTES = 1024 * 1024;

export type BridgeFrameErrorReason = 'unserializable' | 'zero-length' | 'too-large';

export class BridgeFrameError extends Error {
  readonly reason: BridgeFrameErrorReason;
  readonly offset?: number;
  readonly length?: number;

  constructor(
    message: string,
    details: { reason: BridgeFrameErrorReason; offset?: number; length?: number },
  ) {
    super(message);
    this.name = 'BridgeFrameError';
    this.reason = details.reason;
    this.offset = details.offset;
    this.length = details.length;
  }
}

/** 把一条出站消息编码为完整帧。 */
export function encodeBridgeFrame(message: unknown): Buffer {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(message);
  } catch (err) {
    throw new BridgeFrameError(
      `帧编码失败：消息无法序列化为 JSON（${err instanceof Error ? err.message : String(err)}）`,
      { reason: 'unserializable' },
    );
  }
  if (typeof serialized !== 'string') {
    throw new BridgeFrameError('帧编码失败：消息序列化结果为 undefined，无法编码为 JSON 帧', {
      reason: 'unserializable',
    });
  }
  const payload = Buffer.from(serialized, 'utf8');
  if (payload.byteLength === 0) {
    throw new BridgeFrameError('帧长度为 0：消息序列化后为空', {
      reason: 'zero-length',
      length: 0,
    });
  }
  if (payload.byteLength > BRIDGE_MAX_FRAME_BYTES) {
    throw new BridgeFrameError(
      `帧过大：${payload.byteLength} 字节 > 上限 ${BRIDGE_MAX_FRAME_BYTES}`,
      {
        reason: 'too-large',
        length: payload.byteLength,
      },
    );
  }
  const frame = Buffer.allocUnsafe(BRIDGE_FRAME_LENGTH_BYTES + payload.byteLength);
  frame.writeUInt32LE(payload.byteLength, 0);
  payload.copy(frame, BRIDGE_FRAME_LENGTH_BYTES);
  return frame;
}

/**
 * 流式解帧器：支持半帧粘包/拆包；零长度与超限帧直接抛 `BridgeFrameError`，
 * 由连接层关闭并中止在途请求（不静默跳过，避免协议失步）。
 */
export class BridgeFrameDecoder {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Uint8Array): Buffer[] {
    const incoming = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    this.buffer = this.buffer.length > 0 ? Buffer.concat([this.buffer, incoming]) : incoming;
    // 任一合法帧的最大在途字节为 4 + MAX_FRAME_BYTES；超过说明对端从未补齐 header 或发出病态分片
    if (this.buffer.length > BRIDGE_MAX_FRAME_BYTES + BRIDGE_FRAME_LENGTH_BYTES) {
      throw new BridgeFrameError('帧过长：累积缓冲超过单帧上限', {
        reason: 'too-large',
        length: this.buffer.length,
      });
    }

    const payloads: Buffer[] = [];
    let offset = 0;
    while (this.buffer.length - offset >= BRIDGE_FRAME_LENGTH_BYTES) {
      const length = this.buffer.readUInt32LE(offset);
      if (length === 0) {
        throw new BridgeFrameError('帧长度为 0：协议失步', {
          reason: 'zero-length',
          offset,
          length: 0,
        });
      }
      if (length > BRIDGE_MAX_FRAME_BYTES) {
        throw new BridgeFrameError(`帧过大：${length} 字节 > 上限 ${BRIDGE_MAX_FRAME_BYTES}`, {
          reason: 'too-large',
          offset,
          length,
        });
      }
      const payloadStart = offset + BRIDGE_FRAME_LENGTH_BYTES;
      if (this.buffer.length - payloadStart < length) {
        break;
      }
      payloads.push(Buffer.from(this.buffer.subarray(payloadStart, payloadStart + length)));
      offset = payloadStart + length;
    }

    this.buffer =
      offset === 0
        ? this.buffer
        : offset >= this.buffer.length
          ? Buffer.alloc(0)
          : Buffer.from(this.buffer.subarray(offset));
    return payloads;
  }

  get pendingBytes(): number {
    return this.buffer.length;
  }
}
