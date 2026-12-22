import { describe, expect, it, vi } from 'vitest';
import type { AnimationEventCallback, AnimationEventName, LottiePlayer } from 'lottie-web';
import {
  computeLottieDisplaySize,
  inspectLottieMetadata,
  isLottiePayload,
  mountLottiePreview,
  resolveLottieAssetsPath,
} from '../../../src/viewer/adapters/lottie-preview';

function sampleLottieData(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: '5.12.2',
    nm: 'Pulse Check',
    fr: 60,
    ip: 0,
    op: 120,
    w: 200,
    h: 100,
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: 'Shape Layer 1',
        sr: 1,
        ks: {},
        shapes: [],
        ip: 0,
        op: 120,
        st: 0,
      },
    ],
    ...overrides,
  };
}

function createMockLottiePlayer() {
  const listeners = new Map<AnimationEventName, Set<AnimationEventCallback<unknown>>>();
  let lastConfig: Record<string, unknown> | null = null;

  const animation = {
    currentFrame: 0,
    play: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(),
    destroy: vi.fn(),
    resize: vi.fn(),
    goToAndStop: vi.fn((frame: number) => {
      animation.currentFrame = frame;
    }),
    goToAndPlay: vi.fn((frame: number) => {
      animation.currentFrame = frame;
    }),
    setSpeed: vi.fn(),
    setDirection: vi.fn(),
    setLoop: vi.fn(),
    addEventListener: vi.fn((name: AnimationEventName, cb: AnimationEventCallback<unknown>) => {
      let bucket = listeners.get(name);
      if (!bucket) {
        bucket = new Set();
        listeners.set(name, bucket);
      }
      bucket.add(cb);
      return () => {
        bucket?.delete(cb);
      };
    }),
  };

  const player = {
    loadAnimation: vi.fn((cfg: Record<string, unknown>) => {
      lastConfig = cfg;
      // Simulate lottie-web mutating the passed animationData object in place
      const data = cfg.animationData as { layers?: unknown[]; __mutatedByPlayer?: boolean };
      data.__mutatedByPlayer = true;
      data.layers?.push({ injected: true });
      const container = cfg.container as HTMLElement;
      const svg = container.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
      container.appendChild(svg);
      return animation;
    }),
  } as unknown as LottiePlayer;

  const emit = (name: AnimationEventName, payload?: unknown) => {
    for (const cb of listeners.get(name) ?? []) {
      cb(payload);
    }
  };

  return {
    player,
    animation,
    emit,
    getLastConfig: () => lastConfig,
  };
}

describe('Lottie payload detection & helpers', () => {
  it('identifies valid Lottie JSON schemas and rejects non-Lottie JSON', () => {
    expect(isLottiePayload(sampleLottieData())).toBe(true);
    expect(isLottiePayload({ fr: 30, ip: 0, op: 60, w: 64, h: 64, layers: [{ ty: 4 }] })).toBe(true);
    expect(isLottiePayload({ v: '5.5.0', fr: 30, ip: 0, op: 0, w: 64, h: 64, layers: [] })).toBe(true);

    expect(isLottiePayload(null)).toBe(false);
    expect(isLottiePayload([])).toBe(false);
    expect(isLottiePayload({ name: 'czview', scripts: {} })).toBe(false);
    // Missing version string and no typed layers
    expect(isLottiePayload({ fr: 30, ip: 0, op: 60, w: 64, h: 64, layers: [] })).toBe(false);
    // Invalid frame rate or dimensions or frame range
    expect(isLottiePayload(sampleLottieData({ fr: 0 }))).toBe(false);
    expect(isLottiePayload(sampleLottieData({ w: -10 }))).toBe(false);
    expect(isLottiePayload(sampleLottieData({ op: -5, ip: 0 }))).toBe(false);
  });

  it('extracts metadata including expressions flag safely', () => {
    const plainMeta = inspectLottieMetadata(sampleLottieData());
    expect(plainMeta).toEqual({
      width: 200,
      height: 100,
      fps: 60,
      inPoint: 0,
      outPoint: 120,
      totalFrames: 120,
      durationSeconds: 2,
      layerCount: 1,
      version: '5.12.2',
      name: 'Pulse Check',
      hasExpressions: false,
    });

    const exprMeta = inspectLottieMetadata(
      sampleLottieData({
        layers: [{ ty: 4, ks: { o: { a: 0, k: 100, x: 'var $bm_rt = time * 10;' } } }],
      })
    );
    expect(exprMeta.hasExpressions).toBe(true);
  });

  it('resolves HTTP/HTTPS and file:// directory paths and display scale cleanly', () => {
    expect(resolveLottieAssetsPath('https://cdn.example.com/anims/loader/badge.json?v=2')).toBe(
      'https://cdn.example.com/anims/loader/'
    );
    expect(resolveLottieAssetsPath('file:///D:/PRIVATE/anims/loader.json')).toBe(
      'file:///D:/PRIVATE/anims/'
    );
    expect(resolveLottieAssetsPath('javascript:alert(1)')).toBeUndefined();

    // Small icon scales up toward target readability box without distorting 2:1 ratio
    expect(computeLottieDisplaySize(40, 20, 900, 700, null)).toEqual({ width: 420, height: 210 });
    // Large hero scales down inside viewport padding (800 - 40 = 760 max)
    expect(computeLottieDisplaySize(1600, 800, 800, 600, null)).toEqual({ width: 760, height: 380 });
    // Explicit 100% zoom keeps exact natural pixel size
    expect(computeLottieDisplaySize(200, 100, 800, 600, 1)).toEqual({ width: 200, height: 100 });
  });
});

describe('mountLottiePreview', () => {
  it('auto-plays on mount, clones animationData, and wires transport/canvas controls', async () => {
    const data = sampleLottieData();
    const originalLayerCount = (data.layers as unknown[]).length;
    const mock = createMockLottiePlayer();
    const host = document.createElement('div');
    const statuses: string[] = [];

    const mounted = mountLottiePreview(host, {
      fileUrl: 'https://cdn.example.com/assets/pulse.json',
      data,
      byteLength: 1024,
      loadPlayer: async () => mock.player,
      onStatusChange: (s) => statuses.push(s),
    });

    await vi.waitFor(() => {
      expect(mock.player.loadAnimation).toHaveBeenCalledTimes(1);
    });

    // Original JSON data must never be mutated by player internals
    expect((data as { __mutatedByPlayer?: boolean }).__mutatedByPlayer).toBeUndefined();
    expect(data.layers).toHaveLength(originalLayerCount);

    const cfg = mock.getLastConfig()!;
    expect(cfg.autoplay).toBe(true);
    expect(cfg.loop).toBe(true);
    expect(cfg.renderer).toBe('svg');
    expect(cfg.assetsPath).toBe('https://cdn.example.com/assets/');
    expect(host.querySelector('.cz-lottie-canvas svg')).not.toBeNull();
    expect(statuses.at(-1)).toContain('Playing');
    expect(statuses.at(-1)).toContain('200 × 100 px');

    // Pause and resume via Play button
    const playBtn = host.querySelector('[data-role="lottie-play-toggle"]') as HTMLButtonElement;
    expect(playBtn.getAttribute('aria-pressed')).toBe('true');
    playBtn.click();
    expect(mock.animation.pause).toHaveBeenCalledTimes(1);
    expect(playBtn.getAttribute('aria-pressed')).toBe('false');
    expect(statuses.at(-1)).toContain('Paused');

    // Disable loop, simulate playback completion at end frame, verify Play replays from frame 0
    const loopBtn = host.querySelector('[data-role="lottie-loop"]') as HTMLButtonElement;
    loopBtn.click();
    expect(mock.animation.setLoop).toHaveBeenCalledWith(false);

    mock.emit('enterFrame', { type: 'enterFrame', currentTime: 119, totalTime: 120, direction: 1 });
    mock.emit('complete', { type: 'complete', direction: 1 });
    playBtn.click();
    expect(mock.animation.goToAndPlay).toHaveBeenCalledWith(0, true);

    // Step forward/backward & scrubber
    const nextBtn = host.querySelector('[data-role="lottie-next-frame"]') as HTMLButtonElement;
    nextBtn.click();
    expect(mock.animation.goToAndStop).toHaveBeenCalledWith(1, true);

    const scrubber = host.querySelector('[data-role="lottie-scrubber"]') as HTMLInputElement;
    scrubber.value = '45';
    scrubber.dispatchEvent(new Event('input'));
    expect(mock.animation.goToAndStop).toHaveBeenCalledWith(45, true);
    expect(host.querySelector('[data-role="lottie-frame-readout"]')?.textContent).toContain('45 / 119f');

    // Speed, direction, zoom, and background cycle
    const speedSelect = host.querySelector('[data-role="lottie-speed"]') as HTMLSelectElement;
    speedSelect.value = '2';
    speedSelect.dispatchEvent(new Event('change'));
    expect(mock.animation.setSpeed).toHaveBeenCalledWith(2);

    const dirBtn = host.querySelector('[data-role="lottie-direction"]') as HTMLButtonElement;
    dirBtn.click();
    expect(mock.animation.setDirection).toHaveBeenCalledWith(-1);

    const bgBtn = host.querySelector('[data-role="lottie-bg"]') as HTMLButtonElement;
    const stage = host.querySelector('.cz-lottie-stage') as HTMLElement;
    expect(stage.dataset.bg).toBe('checker');
    bgBtn.click();
    expect(stage.dataset.bg).toBe('dark');
    bgBtn.click();
    expect(stage.dataset.bg).toBe('light');

    const zoom100Btn = host.querySelector('[data-role="lottie-zoom-100"]') as HTMLButtonElement;
    zoom100Btn.click();
    const canvas = host.querySelector('[data-role="lottie-canvas"]') as HTMLElement;
    expect(canvas.style.width).toBe('200px');
    expect(canvas.style.height).toBe('100px');

    mounted.destroy();
    expect(mock.animation.destroy).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe('');
  });

  it('shows expression safety notice and handles playback errors cleanly with fallback buttons', async () => {
    const dataWithExpr = sampleLottieData({
      layers: [{ ty: 4, ks: { r: { a: 0, k: 0, x: 'time * 20' } } }],
    });
    const mock = createMockLottiePlayer();
    const host = document.createElement('div');
    const onFallbackMode = vi.fn();

    const mounted = mountLottiePreview(host, {
      fileUrl: 'https://cdn.example.com/expr.json',
      data: dataWithExpr,
      byteLength: 512,
      loadPlayer: async () => mock.player,
      onFallbackMode,
      onStatusChange: () => {},
    });

    expect(host.querySelector('[data-role="lottie-expression-notice"]')?.textContent).toMatch(
      /expressions/i
    );

    await vi.waitFor(() => {
      expect(mock.player.loadAnimation).toHaveBeenCalledTimes(1);
    });

    mock.emit('error');
    const errorCard = host.querySelector('[data-role="lottie-error"]');
    expect(errorCard).not.toBeNull();
    const fallbackButtons = Array.from(errorCard?.querySelectorAll('button') ?? []);
    fallbackButtons[0]?.click();
    expect(onFallbackMode).toHaveBeenCalledWith('tree');
    fallbackButtons[1]?.click();
    expect(onFallbackMode).toHaveBeenCalledWith('raw');

    mounted.destroy();
  });

  it('ignores late player load if unmounted before async player resolves', async () => {
    let resolveLoader!: (player: LottiePlayer) => void;
    const loaderPromise = new Promise<LottiePlayer>((resolve) => {
      resolveLoader = resolve;
    });
    const mock = createMockLottiePlayer();
    const host = document.createElement('div');

    const mounted = mountLottiePreview(host, {
      fileUrl: 'https://cdn.example.com/late.json',
      data: sampleLottieData(),
      byteLength: 256,
      loadPlayer: () => loaderPromise,
      onStatusChange: () => {},
    });

    mounted.destroy();
    resolveLoader(mock.player);
    await Promise.resolve();
    await Promise.resolve();

    expect(mock.player.loadAnimation).not.toHaveBeenCalled();
  });

  it('renders real bundled lottie_light SVG runtime cleanly without eval', async () => {
    // Provide lightweight 2D context stub required by lottie_light ImagePreloader static probe in jsdom
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => ({
      fillStyle: '',
      fillRect: () => {},
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    try {
      const host = document.createElement('div');
      const statuses: string[] = [];
      const mounted = mountLottiePreview(host, {
        fileUrl: 'https://cdn.example.com/real.json',
        data: sampleLottieData({
          layers: [
            {
              ddd: 0,
              ind: 1,
              ty: 4,
              nm: 'Rect',
              sr: 1,
              ks: {
                o: { a: 0, k: 100 },
                r: { a: 0, k: 0 },
                p: { a: 0, k: [100, 50, 0] },
                a: { a: 0, k: [0, 0, 0] },
                s: { a: 0, k: [100, 100, 100] },
              },
              ao: 0,
              shapes: [
                {
                  ty: 'rc',
                  d: 1,
                  s: { a: 0, k: [60, 40] },
                  p: { a: 0, k: [0, 0] },
                  r: { a: 0, k: 6 },
                  nm: 'Rect Path',
                },
                {
                  ty: 'fl',
                  c: { a: 0, k: [0.15, 0.39, 0.92, 1] },
                  o: { a: 0, k: 100 },
                  r: 1,
                  nm: 'Fill',
                },
              ],
              ip: 0,
              op: 120,
              st: 0,
              bm: 0,
            },
          ],
        }),
        byteLength: 800,
        onStatusChange: (s) => statuses.push(s),
      });

      await vi.waitFor(() => {
        const svg = host.querySelector('.cz-lottie-canvas svg');
        expect(svg).not.toBeNull();
        expect(svg?.getAttribute('viewBox')).toBe('0 0 200 100');
      });

      expect(statuses.at(-1)).toContain('Playing');
      mounted.destroy();
    } finally {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    }
  });
});
