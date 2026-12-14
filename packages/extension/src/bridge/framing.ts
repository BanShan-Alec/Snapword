/**
 * B-13 封帧：4 字节小端无符号长度前缀 + UTF-8 JSON 正文。
 *
 * 契约：docs/contracts/extension-bridge.md §4
 * 该格式同时是 Chromium Native Messaging 的原生格式，桥接进程两侧沿用同一套编解码，
 * 不做二次转换。
 */

const FRAME_LENGTH_BYTES = 4;

/**
 * 单帧上限。取 Chromium「宿主 → 扩展约 1 MB」的口径作为闸门；
 * 按 1,500 字符/段的实际量级（约 3 KB）远未触及。
 */
export const MAX_FRAME_BYTES = 1024 * 1024;

export interface DecodedFrames {
  /** 完整解出的消息（已 JSON.parse）。 */
  messages: unknown[];
  /** 不足一帧的尾部字节，需与后续 chunk 拼接后再解码。 */
  rest: Uint8Array;
}

/**
 * 把一条消息编码为一帧。
 *
 * 禁止把多条消息合并进一帧：B-13 §4 要求一段文本一条消息，
 * 合并会破坏"单段失败只污染单段"的语义。
 */
export function encodeFrame(message: unknown): Uint8Array {
  const payload = new TextEncoder().encode(JSON.stringify(message));

  if (payload.byteLength === 0) {
    throw new Error('帧长度为 0：消息序列化后为空');
  }
  if (payload.byteLength > MAX_FRAME_BYTES) {
    throw new Error(`帧过大：${payload.byteLength} 字节 > 上限 ${MAX_FRAME_BYTES}`);
  }

  const frame = new Uint8Array(FRAME_LENGTH_BYTES + payload.byteLength);
  new DataView(frame.buffer).setUint32(0, payload.byteLength, true);
  frame.set(payload, FRAME_LENGTH_BYTES);
  return frame;
}

/**
 * 从字节流中解出所有完整帧，返回剩余的不完整尾字节。
 *
 * 流式读取时调用方负责把 `rest` 与下一个 chunk 拼接后再次传入。
 * 非法长度（0 或超上限）直接抛错而不是跳过：静默跳过会掩盖协议失步。
 */
export function decodeFrames(buffer: Uint8Array): DecodedFrames {
  const messages: unknown[] = [];
  let offset = 0;

  while (buffer.byteLength - offset >= FRAME_LENGTH_BYTES) {
    const length = new DataView(
      buffer.buffer,
      buffer.byteOffset + offset,
      FRAME_LENGTH_BYTES,
    ).getUint32(0, true);

    if (length === 0) {
      throw new Error('帧长度为 0：协议失步');
    }
    if (length > MAX_FRAME_BYTES) {
      throw new Error(`帧过大：${length} 字节 > 上限 ${MAX_FRAME_BYTES}`);
    }

    const payloadStart = offset + FRAME_LENGTH_BYTES;
    if (buffer.byteLength - payloadStart < length) {
      break;
    }

    const payload = buffer.subarray(payloadStart, payloadStart + length);
    messages.push(JSON.parse(new TextDecoder().decode(payload)) as unknown);
    offset = payloadStart + length;
  }

  return { messages, rest: buffer.subarray(offset) };
}
