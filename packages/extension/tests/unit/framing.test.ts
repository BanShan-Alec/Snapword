import { describe, expect, it } from 'vitest';
import {
  BridgeFrameError,
  decodeFrames,
  encodeFrame,
  MAX_FRAME_BYTES,
} from '../../src/bridge/framing';

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

describe('B-13 长度前缀封帧与解帧', () => {
  it('单帧编码与解码往返一致（含多字节 UTF-8 中文）', () => {
    const msg = { type: 'translate.done', requestId: 'req-1', text: '敏捷的棕色狐狸' };
    const frame = encodeFrame(msg);
    const { messages, rest } = decodeFrames(frame);

    expect(messages).toEqual([msg]);
    expect(rest.byteLength).toBe(0);
  });

  it('多帧粘包在单次解码中按序完整输出', () => {
    const a = { type: 'bridge.hello', protocol: '1.0', extensionVersion: '0.1.0' };
    const b = { type: 'translate.abort', requestId: 'req-2' };
    const combined = concatBytes(encodeFrame(a), encodeFrame(b));

    const { messages, rest } = decodeFrames(combined);
    expect(messages).toEqual([a, b]);
    expect(rest.byteLength).toBe(0);
  });

  it('半帧拆包返回 rest，并与下一 chunk 拼接后可无损解出（含非零 byteOffset 视图）', () => {
    const msg1 = { type: 'translate.chunk', requestId: 'r1', seq: 0, delta: '你好' };
    const msg2 = { type: 'translate.chunk', requestId: 'r1', seq: 1, delta: '世界' };
    const stream = concatBytes(encodeFrame(msg1), encodeFrame(msg2));

    const cut = encodeFrame(msg1).byteLength + 6;
    const first = decodeFrames(stream.subarray(0, cut));
    expect(first.messages).toEqual([msg1]);
    expect(first.rest.byteLength).toBe(6);

    const secondInput = concatBytes(first.rest, stream.subarray(cut));
    const second = decodeFrames(secondInput);
    expect(second.messages).toEqual([msg2]);
    expect(second.rest.byteLength).toBe(0);
  });

  it('encodeFrame 拒绝 undefined 等不可序列化入参并抛出结构化 BridgeFrameError', () => {
    expect(() => encodeFrame(undefined)).toThrowError(BridgeFrameError);
    try {
      encodeFrame(undefined);
    } catch (err) {
      expect(err).toBeInstanceOf(BridgeFrameError);
      expect((err as BridgeFrameError).reason).toBe('unserializable');
    }
  });

  it('encodeFrame 拒绝超过 MAX_FRAME_BYTES 的超大载荷', () => {
    const huge = { text: 'a'.repeat(MAX_FRAME_BYTES + 1) };
    try {
      encodeFrame(huge);
      expect.unreachable('应抛出 too-large 错误');
    } catch (err) {
      expect(err).toBeInstanceOf(BridgeFrameError);
      expect((err as BridgeFrameError).reason).toBe('too-large');
    }
  });

  it('decodeFrames 遇到零长度帧或超限帧时抛出带帧序号与偏移量的 BridgeFrameError', () => {
    const valid = encodeFrame({ type: 'bridge.hello' });
    const zeroHeader = new Uint8Array(4);
    const badZero = concatBytes(valid, zeroHeader);

    try {
      decodeFrames(badZero);
      expect.unreachable('应抛出 zero-length 错误');
    } catch (err) {
      expect(err).toBeInstanceOf(BridgeFrameError);
      const frameErr = err as BridgeFrameError;
      expect(frameErr.reason).toBe('zero-length');
      expect(frameErr.frameIndex).toBe(1);
      expect(frameErr.offset).toBe(valid.byteLength);
      expect(frameErr.length).toBe(0);
    }

    const oversizedHeader = new Uint8Array(4);
    new DataView(oversizedHeader.buffer).setUint32(0, MAX_FRAME_BYTES + 1, true);
    try {
      decodeFrames(oversizedHeader);
      expect.unreachable('应抛出 too-large 错误');
    } catch (err) {
      expect(err).toBeInstanceOf(BridgeFrameError);
      const frameErr = err as BridgeFrameError;
      expect(frameErr.reason).toBe('too-large');
      expect(frameErr.frameIndex).toBe(0);
      expect(frameErr.offset).toBe(0);
      expect(frameErr.length).toBe(MAX_FRAME_BYTES + 1);
    }
  });
});
