import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CaptureService, type MessagePortLike } from '@app/main/capture/capture-service';
import { MockNativeAdapter } from '@app/main/capture/native-addon';
import { ConfigStore } from '@app/main/modules/config.module';
import { CAPTURE_PROTOCOL_VERSION } from '@app/shared/schemas/capture';
import { configSchema, DEFAULT_CONFIG, updateConfigInputSchema } from '@app/shared/schemas/config';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

class FakePort implements MessagePortLike {
  public posted: unknown[] = [];
  private listener: ((event: unknown) => void) | null = null;

  public postMessage(message: unknown): void {
    this.posted.push(message);
  }

  public on(_event: 'message', listener: (event: unknown) => void): this {
    this.listener = listener;
    return this;
  }

  public off(): this {
    this.listener = null;
    return this;
  }

  public emit(data: unknown): void {
    this.listener?.({ data });
  }
}

describe('Config contract: dot appearance (Issue #25 / #26)', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapword-config-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('defaults both dot switches to off', () => {
    expect(DEFAULT_CONFIG.dotShowLogo).toBe(false);
    expect(DEFAULT_CONFIG.dotInverted).toBe(false);
    expect(configSchema.parse({}).dotShowLogo).toBe(false);
    expect(configSchema.parse({}).dotInverted).toBe(false);
  });

  it('accepts partial updates and rejects wrong types', () => {
    const partial = updateConfigInputSchema.parse({ dotShowLogo: true });
    expect(partial.dotShowLogo).toBe(true);
    expect(partial.dotInverted).toBeUndefined();
    expect(updateConfigInputSchema.safeParse({ dotInverted: 'yes' }).success).toBe(false);
  });

  it('persists dot switches across reloads (round-trip)', () => {
    const store = new ConfigStore(dir);
    store.set({ dotShowLogo: true, dotInverted: true });
    const reloaded = new ConfigStore(dir);
    expect(reloaded.get('dotShowLogo')).toBe(true);
    expect(reloaded.get('dotInverted')).toBe(true);
  });

  it('reset restores both switches to off', () => {
    const store = new ConfigStore(dir);
    store.set({ dotShowLogo: true, dotInverted: true });
    const reset = store.reset();
    expect(reset.dotShowLogo).toBe(false);
    expect(reset.dotInverted).toBe(false);
    expect(store.get('dotShowLogo')).toBe(false);
  });

  it('pushes set_dot_appearance through to the native addon', () => {
    const port = new FakePort();
    const addon = new MockNativeAdapter();
    const calls: Array<[boolean, boolean]> = [];
    addon.setDotAppearance = (showLogo: boolean, inverted: boolean) => {
      calls.push([showLogo, inverted]);
    };
    const service = new CaptureService({ port, addon, exitOnShutdown: false });
    service.start();
    port.emit({
      type: 'hello_ack',
      protocolVersion: CAPTURE_PROTOCOL_VERSION,
      sentAt: new Date().toISOString(),
      appVersion: '1.0.0',
      configRevision: 1,
      config: service.getConfig(),
    });
    port.emit({
      type: 'set_dot_appearance',
      protocolVersion: CAPTURE_PROTOCOL_VERSION,
      sentAt: new Date().toISOString(),
      showLogo: true,
      inverted: true,
    });
    expect(calls).toEqual([[true, true]]);
    service.stop();
  });
});
