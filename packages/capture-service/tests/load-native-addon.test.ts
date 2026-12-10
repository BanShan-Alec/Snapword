import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  calculateDotPosition,
  DOT_HIT_SIZE,
  type INativeAddon,
  loadNativeAddon,
  MockNativeAdapter,
  MockSelectionEmitter,
  type NativeDotEvent,
  RealNativeAdapter,
  resolveNativeAddonCandidates,
} from '../src/index.ts';

describe('@app/capture-service · loadNativeAddon contract', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('falls back to MockNativeAdapter in the test environment without throwing', () => {
    const addon = loadNativeAddon();
    expect(addon).toBeInstanceOf(MockNativeAdapter);
    expect(addon.isMock).toBe(true);
  });

  it('honors the explicit forceMock option', () => {
    expect(loadNativeAddon({ forceMock: true })).toBeInstanceOf(MockNativeAdapter);
  });

  it('honors SNAPWORD_NATIVE_MOCK=1 switch', () => {
    vi.stubEnv('SNAPWORD_NATIVE_MOCK', '1');
    expect(loadNativeAddon()).toBeInstanceOf(MockNativeAdapter);
  });

  it('exposes an INativeAddon-compatible surface and DIP probe payload', () => {
    const addon: INativeAddon = loadNativeAddon({ forceMock: true });
    const first = addon.probeSelection();
    const second = addon.probeSelection();

    expect(first.success).toBe(true);
    expect(first.coordinateSpace).toBe('dip');
    expect(Array.isArray(first.rects)).toBe(true);
    expect(first.rects.length).toBeGreaterThan(0);
    expect(second.seq).toBe(first.seq + 1);

    const diag = addon.diagnose();
    expect(diag).toHaveProperty('uiaAvailable');
    expect(diag.addonVersion.length).toBeGreaterThan(0);
  });

  it('returns candidate paths that all target the uia-probe.node artifact', () => {
    const candidates = resolveNativeAddonCandidates();
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.some((c) => c.endsWith('uia-probe.node'))).toBe(true);
  });

  it('populates diagnostic warnings when falling back due to missing native addon', () => {
    const adapter = new MockNativeAdapter([
      'Native addon uia-probe.node not found or failed to load; run `pnpm native:build`',
    ]);
    const diag = adapter.diagnose();
    expect(adapter.isMock).toBe(true);
    expect(diag.warnings).toHaveLength(1);
    expect(diag.warnings[0]).toContain('pnpm native:build');
  });
});

describe('@app/capture-service · MockNativeAdapter dot lifecycle', () => {
  it('emits a clicked event carrying a dot-sourced probe payload', () => {
    const addon = new MockNativeAdapter();
    const events: NativeDotEvent[] = [];
    addon.startDot((evt) => events.push(evt));
    addon.triggerMockDotClick({ text: 'serendipity' });
    addon.stopDot();

    expect(events).toHaveLength(1);
    expect(events[0].eventType).toBe('clicked');
    expect(events[0].payload?.source).toBe('dot');
    expect(events[0].payload?.text).toBe('serendipity');
  });

  it('emits a hidden event on hideDot while visible', () => {
    const addon = new MockNativeAdapter();
    const events: NativeDotEvent[] = [];
    addon.startDot((evt) => events.push(evt));
    addon.hideDot();
    expect(events.at(-1)?.eventType).toBe('hidden');
  });
});

describe('@app/capture-service · RealNativeAdapter delegation', () => {
  it('forwards every method to the underlying N-API binding', () => {
    const calls: string[] = [];
    const raw = {
      probeSelection: () => {
        calls.push('probeSelection');
        return { source: 'hotkey' };
      },
      probeSelectionDetailed: () => {
        calls.push('probeSelectionDetailed');
        return { source: 'hotkey' };
      },
      probeExpandUnits: () => {
        calls.push('probeExpandUnits');
        return [];
      },
      probeRangeFromPoint: () => {
        calls.push('probeRangeFromPoint');
        return { source: 'dot' };
      },
      startDot: (cb: (e: NativeDotEvent) => void) => {
        calls.push('startDot');
        cb({ eventType: 'hidden', seq: 1 });
      },
      stopDot: () => calls.push('stopDot'),
      hideDot: () => calls.push('hideDot'),
      setDotTheme: () => calls.push('setDotTheme'),
      setDotAppearance: () => calls.push('setDotAppearance'),
      diagnose: () => {
        calls.push('diagnose');
        return {};
      },
    };

    const adapter = new RealNativeAdapter(raw);
    expect(adapter.isMock).toBe(false);

    adapter.probeSelection();
    adapter.probeSelectionDetailed();
    adapter.probeExpandUnits();
    adapter.probeRangeFromPoint(1, 2);
    adapter.startDot(() => {});
    adapter.stopDot();
    adapter.hideDot();
    adapter.setDotTheme(true);
    adapter.setDotAppearance(true, false);
    adapter.diagnose();

    expect(calls).toEqual([
      'probeSelection',
      'probeSelectionDetailed',
      'probeExpandUnits',
      'probeRangeFromPoint',
      'startDot',
      'stopDot',
      'hideDot',
      'setDotTheme',
      'setDotAppearance',
      'diagnose',
    ]);
  });
});

describe('@app/capture-service · MockSelectionEmitter', () => {
  it('increments seq and produces a well-formed DIP payload', () => {
    const emitter = new MockSelectionEmitter();
    const a = emitter.createMockSelection();
    const b = emitter.createMockSelection({ text: 'hello' });
    expect(b.seq).toBe(a.seq + 1);
    expect(a.coordinateSpace).toBe('dip');
    expect(b.text).toBe('hello');
  });
});

describe('@app/capture-service · calculateDotPosition', () => {
  it('prefers the selection bottom-right when it fits on screen', () => {
    const pos = calculateDotPosition(
      { x: 100, y: 100, width: 60, height: 20 },
      { x: 130, y: 110 },
      1920,
      1080,
    );
    expect(pos).toEqual({ x: 100 + 60 + 8, y: 100 + 20 + 8 });
  });

  it('flips to the top-left when the bottom-right would overflow', () => {
    const pos = calculateDotPosition(
      { x: 1900, y: 1070, width: 10, height: 10 },
      { x: 1905, y: 1075 },
      1920,
      1080,
    );
    // top-left candidate: x = 1900 - HIT - 8, y = 1070 - HIT - 8
    expect(pos).toEqual({ x: 1900 - DOT_HIT_SIZE - 8, y: 1070 - DOT_HIT_SIZE - 8 });
  });

  it('falls back to screen center when nothing fits', () => {
    const pos = calculateDotPosition(
      { x: 0, y: 0, width: 5000, height: 5000 },
      { x: 1918, y: 1078 },
      1920,
      1080,
    );
    expect(pos).toEqual({
      x: (1920 - DOT_HIT_SIZE) / 2,
      y: (1080 - DOT_HIT_SIZE) / 2,
    });
  });
});
