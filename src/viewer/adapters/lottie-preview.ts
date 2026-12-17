import type { AnimationItem, LottiePlayer } from 'lottie-web';
import { formatBytes } from '../components/toolbar';

type BgMode = 'checker' | 'dark' | 'light';

const BG_CYCLE: readonly BgMode[] = ['checker', 'dark', 'light'];
const SPEED_OPTIONS: readonly number[] = [0.25, 0.5, 1, 1.5, 2];
const SVG_NS = 'http://www.w3.org/2000/svg';
const EXPRESSION_SCAN_NODE_CAP = 20000;

export interface LottieMetadata {
  width: number;
  height: number;
  fps: number;
  inPoint: number;
  outPoint: number;
  totalFrames: number;
  durationSeconds: number;
  layerCount: number;
  version?: string;
  name?: string;
  hasExpressions: boolean;
}

export interface LottiePreviewOptions {
  fileUrl: string;
  data: Record<string, unknown>;
  byteLength: number | null;
  loadPlayer?: () => Promise<LottiePlayer>;
  onFallbackMode?: (mode: 'tree' | 'raw') => void;
  onStatusChange: (text: string) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks whether parsed JSON matches the Bodymovin/Lottie animation schema.
 */
export function isLottiePayload(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;

  const { v, fr, ip, op, w, h, layers } = value;
  if (typeof fr !== 'number' || !Number.isFinite(fr) || fr <= 0) return false;
  if (typeof ip !== 'number' || !Number.isFinite(ip)) return false;
  if (typeof op !== 'number' || !Number.isFinite(op) || op < ip) return false;
  if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) return false;
  if (typeof h !== 'number' || !Number.isFinite(h) || h <= 0) return false;
  if (!Array.isArray(layers)) return false;

  const hasVersion = typeof v === 'string' && v.trim().length > 0;
  const hasTypedLayer = layers.some((layer) => isRecord(layer) && typeof layer.ty === 'number');
  return hasVersion || hasTypedLayer;
}

function detectExpressions(root: Record<string, unknown>): boolean {
  const stack: unknown[] = [root];
  const visited = new Set<unknown>();
  let visitedCount = 0;

  while (stack.length > 0 && visitedCount < EXPRESSION_SCAN_NODE_CAP) {
    const current = stack.pop();
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);
    visitedCount++;

    if (Array.isArray(current)) {
      for (let i = 0; i < current.length; i++) {
        stack.push(current[i]);
      }
      continue;
    }

    const record = current as Record<string, unknown>;
    if (typeof record.x === 'string' && record.x.trim().length > 0) {
      return true;
    }
    for (const child of Object.values(record)) {
      if (child && typeof child === 'object') {
        stack.push(child);
      }
    }
  }
  return false;
}

/**
 * Extracts key animation metadata (dimensions, frame rate, duration, expressions) from a Lottie object.
 */
export function inspectLottieMetadata(data: Record<string, unknown>): LottieMetadata {
  const width = Math.max(1, Math.round(Number(data.w)));
  const height = Math.max(1, Math.round(Number(data.h)));
  const fps = Number(data.fr);
  const inPoint = Number(data.ip);
  const outPoint = Number(data.op);
  const totalFrames = Math.max(1, Math.floor(outPoint - inPoint));
  const durationSeconds = fps > 0 ? Math.max(0, (outPoint - inPoint) / fps) : 0;
  const layers = Array.isArray(data.layers) ? data.layers : [];
  const version = typeof data.v === 'string' && data.v.trim() ? data.v.trim() : undefined;
  const name = typeof data.nm === 'string' && data.nm.trim() ? data.nm.trim() : undefined;

  return {
    width,
    height,
    fps,
    inPoint,
    outPoint,
    totalFrames,
    durationSeconds,
    layerCount: layers.length,
    version,
    name,
    hasExpressions: detectExpressions(data),
  };
}

/**
 * Resolves base directory URL so external relative Lottie assets load from the source host.
 */
export function resolveLottieAssetsPath(fileUrl: string): string | undefined {
  try {
    const parsed = new URL(fileUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    const { origin, pathname } = parsed;
    if (pathname.endsWith('/')) {
      return `${origin}${pathname}`;
    }
    const slashIdx = pathname.lastIndexOf('/');
    const dirPath = slashIdx >= 0 ? pathname.slice(0, slashIdx + 1) : '/';
    return `${origin}${dirPath}`;
  } catch {
    return undefined;
  }
}

/**
 * Computes rendered canvas CSS pixel box for Fit mode or explicit scale multiplier.
 */
export function computeLottieDisplaySize(
  naturalW: number,
  naturalH: number,
  stageW: number,
  stageH: number,
  zoomScale: number | null
): { width: number; height: number } {
  const safeW = Math.max(1, naturalW);
  const safeH = Math.max(1, naturalH);

  if (zoomScale !== null) {
    return {
      width: Math.max(1, Math.round(safeW * zoomScale)),
      height: Math.max(1, Math.round(safeH * zoomScale)),
    };
  }

  const availW = Math.max(160, stageW - 40);
  const availH = Math.max(160, stageH - 40);
  const containScale = Math.min(availW / safeW, availH / safeH);
  // Upscale small icon animations cleanly for readability without blowing up full viewport
  const targetMaxDim = 420;
  const maxFitScale = Math.max(1, targetMaxDim / Math.max(safeW, safeH));
  const fitScale = Math.min(containScale, maxFitScale);

  return {
    width: Math.max(1, Math.round(safeW * fitScale)),
    height: Math.max(1, Math.round(safeH * fitScale)),
  };
}

function cloneLottieData(data: Record<string, unknown>): Record<string, unknown> {
  // lottie-web mutates animationData in place; cloning protects Tree/Pretty/Copy JSON fidelity.
  if (typeof structuredClone === 'function') {
    return structuredClone(data);
  }
  return JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
}

function createIconSvg(doc: Document, pathData: string, isStroke = false): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('cz-lottie-icon');

  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', pathData);
  if (isStroke) {
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.7');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
  } else {
    path.setAttribute('fill', 'currentColor');
  }
  svg.appendChild(path);
  return svg;
}

const PLAY_ICON_PATH = 'M4.5 3.25v9.5l8-4.75-8-4.75z';
const PAUSE_ICON_PATH = 'M4 3h2.8v10H4V3zm5.2 0H12v10H9.2V3z';
const RESTART_ICON_PATH = 'M3.5 8a4.5 4.5 0 1 0 1.2-3.05M3.5 3v2.5H6';

export async function defaultLoadLottiePlayer(): Promise<LottiePlayer> {
  const mod = await import('lottie-web/build/player/lottie_light');
  return ((mod as { default?: LottiePlayer }).default ?? mod) as LottiePlayer;
}

function formatFps(fps: number): string {
  return Number.isInteger(fps) ? `${fps} fps` : `${fps.toFixed(2)} fps`;
}

function formatSeconds(sec: number): string {
  return `${sec.toFixed(2)}s`;
}

/**
 * Mounts an interactive, CSP-safe SVG Lottie animation preview and player dock.
 */
export function mountLottiePreview(
  host: HTMLElement,
  options: LottiePreviewOptions
): { destroy: () => void } {
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  const meta = inspectLottieMetadata(options.data);
  const maxFrame = Math.max(0, meta.totalFrames - 1);

  let destroyed = false;
  let animation: AnimationItem | null = null;
  let isPlaying = true;
  let isLoop = true;
  let direction: 1 | -1 = 1;
  let speed = 1;
  let bgIndex = 0;
  let zoomScale: number | null = null; // null = Fit mode
  let currentFrame = 0;
  let isScrubbing = false;
  let loadFailedMessage: string | null = null;

  const shell = doc.createElement('div');
  shell.className = 'cz-lottie-shell';

  if (meta.hasExpressions) {
    const notice = doc.createElement('div');
    notice.className = 'cz-notice';
    notice.dataset.role = 'lottie-expression-notice';
    notice.textContent =
      'This animation includes After Effects expressions; czView uses CSP-safe SVG rendering so scripted expressions are skipped.';
    shell.appendChild(notice);
  }

  const stage = doc.createElement('div');
  stage.className = 'cz-lottie-stage';
  stage.dataset.bg = BG_CYCLE[bgIndex];

  const canvasWrap = doc.createElement('div');
  canvasWrap.className = 'cz-lottie-canvas-wrap';

  const canvasEl = doc.createElement('div');
  canvasEl.className = 'cz-lottie-canvas';
  canvasEl.dataset.role = 'lottie-canvas';

  const loadingBanner = doc.createElement('div');
  loadingBanner.className = 'cz-lottie-loading';
  loadingBanner.textContent = 'Starting Lottie animation...';

  canvasWrap.appendChild(canvasEl);
  stage.append(loadingBanner, canvasWrap);

  const controls = doc.createElement('div');
  controls.className = 'cz-lottie-controls';
  controls.dataset.role = 'lottie-controls';

  const playBtn = doc.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'cz-btn cz-btn-primary cz-lottie-btn-icon';
  playBtn.dataset.role = 'lottie-play-toggle';

  const restartBtn = doc.createElement('button');
  restartBtn.type = 'button';
  restartBtn.className = 'cz-btn cz-lottie-btn-icon';
  restartBtn.dataset.role = 'lottie-restart';
  restartBtn.title = 'Restart (R)';
  restartBtn.setAttribute('aria-label', 'Restart animation');
  restartBtn.appendChild(createIconSvg(doc, RESTART_ICON_PATH, true));

  const prevFrameBtn = doc.createElement('button');
  prevFrameBtn.type = 'button';
  prevFrameBtn.className = 'cz-btn';
  prevFrameBtn.dataset.role = 'lottie-prev-frame';
  prevFrameBtn.textContent = '-1f';
  prevFrameBtn.title = 'Previous frame (Left Arrow)';

  const nextFrameBtn = doc.createElement('button');
  nextFrameBtn.type = 'button';
  nextFrameBtn.className = 'cz-btn';
  nextFrameBtn.dataset.role = 'lottie-next-frame';
  nextFrameBtn.textContent = '+1f';
  nextFrameBtn.title = 'Next frame (Right Arrow)';

  const transportGroup = doc.createElement('div');
  transportGroup.className = 'cz-lottie-group';
  transportGroup.append(playBtn, restartBtn, prevFrameBtn, nextFrameBtn);

  const scrubber = doc.createElement('input');
  scrubber.type = 'range';
  scrubber.className = 'cz-lottie-scrubber';
  scrubber.dataset.role = 'lottie-scrubber';
  scrubber.min = '0';
  scrubber.max = String(maxFrame);
  scrubber.step = '1';
  scrubber.value = '0';
  scrubber.setAttribute('aria-label', 'Animation frame timeline');

  const frameReadout = doc.createElement('span');
  frameReadout.className = 'cz-lottie-readout';
  frameReadout.dataset.role = 'lottie-frame-readout';

  const timelineGroup = doc.createElement('div');
  timelineGroup.className = 'cz-lottie-group cz-lottie-timeline';
  timelineGroup.append(scrubber, frameReadout);

  const loopBtn = doc.createElement('button');
  loopBtn.type = 'button';
  loopBtn.className = 'cz-btn cz-btn-active';
  loopBtn.dataset.role = 'lottie-loop';
  loopBtn.textContent = 'Loop';
  loopBtn.title = 'Toggle loop (L)';
  loopBtn.setAttribute('aria-pressed', 'true');

  const dirBtn = doc.createElement('button');
  dirBtn.type = 'button';
  dirBtn.className = 'cz-btn';
  dirBtn.dataset.role = 'lottie-direction';
  dirBtn.textContent = 'Fwd →';
  dirBtn.title = 'Reverse playback direction';
  dirBtn.setAttribute('aria-pressed', 'false');

  const speedSelect = doc.createElement('select');
  speedSelect.className = 'cz-select cz-lottie-speed';
  speedSelect.dataset.role = 'lottie-speed';
  speedSelect.setAttribute('aria-label', 'Playback speed');
  for (const optionSpeed of SPEED_OPTIONS) {
    const opt = doc.createElement('option');
    opt.value = String(optionSpeed);
    opt.textContent = `${optionSpeed}x`;
    if (optionSpeed === 1) opt.selected = true;
    speedSelect.appendChild(opt);
  }

  const zoomOutBtn = doc.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'cz-btn';
  zoomOutBtn.dataset.role = 'lottie-zoom-out';
  zoomOutBtn.textContent = '-';
  zoomOutBtn.title = 'Zoom out';

  const zoomFitBtn = doc.createElement('button');
  zoomFitBtn.type = 'button';
  zoomFitBtn.className = 'cz-btn cz-btn-active';
  zoomFitBtn.dataset.role = 'lottie-zoom-fit';
  zoomFitBtn.textContent = 'Fit';
  zoomFitBtn.title = 'Fit animation to viewport';

  const zoom100Btn = doc.createElement('button');
  zoom100Btn.type = 'button';
  zoom100Btn.className = 'cz-btn';
  zoom100Btn.dataset.role = 'lottie-zoom-100';
  zoom100Btn.textContent = '100%';
  zoom100Btn.title = 'Actual JSON dimensions (1:1)';

  const zoomInBtn = doc.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'cz-btn';
  zoomInBtn.dataset.role = 'lottie-zoom-in';
  zoomInBtn.textContent = '+';
  zoomInBtn.title = 'Zoom in';

  const bgBtn = doc.createElement('button');
  bgBtn.type = 'button';
  bgBtn.className = 'cz-btn';
  bgBtn.dataset.role = 'lottie-bg';
  bgBtn.title = 'Cycle canvas background';

  const optionsGroup = doc.createElement('div');
  optionsGroup.className = 'cz-lottie-group';
  optionsGroup.append(
    loopBtn,
    dirBtn,
    speedSelect,
    zoomOutBtn,
    zoomFitBtn,
    zoom100Btn,
    zoomInBtn,
    bgBtn
  );

  controls.append(transportGroup, timelineGroup, optionsGroup);
  shell.append(stage, controls);
  host.textContent = '';
  host.appendChild(shell);

  const syncCanvasSize = () => {
    const stageW = stage.clientWidth || 720;
    const stageH = stage.clientHeight || 520;
    const { width, height } = computeLottieDisplaySize(
      meta.width,
      meta.height,
      stageW,
      stageH,
      zoomScale
    );
    canvasEl.style.width = `${width}px`;
    canvasEl.style.height = `${height}px`;
    animation?.resize?.();
  };

  const syncStatus = () => {
    if (loadFailedMessage) {
      options.onStatusChange(`Lottie preview error · ${formatBytes(options.byteLength)}`);
      return;
    }
    const verPart = meta.version ? `v${meta.version}` : 'Lottie';
    const namePart = meta.name ? `${meta.name} · ` : '';
    const zoomLabel = zoomScale === null ? 'Fit' : `${Math.round(zoomScale * 100)}%`;
    const stateLabel = isPlaying ? 'Playing' : 'Paused';
    options.onStatusChange(
      `${namePart}Lottie ${verPart} · ${meta.width} × ${meta.height} px · ${formatFps(meta.fps)} · ${formatSeconds(meta.durationSeconds)} · ${meta.layerCount} layers · ${speed}x · ${zoomLabel} · ${stateLabel} · ${formatBytes(options.byteLength)}`
    );
  };

  const syncTimeline = () => {
    const clampedFrame = Math.min(maxFrame, Math.max(0, Math.round(currentFrame)));
    if (!isScrubbing) {
      scrubber.value = String(clampedFrame);
    }
    const elapsedSec = meta.fps > 0 ? clampedFrame / meta.fps : 0;
    frameReadout.textContent = `${clampedFrame} / ${maxFrame}f · ${formatSeconds(elapsedSec)} / ${formatSeconds(meta.durationSeconds)}`;
  };

  const syncControlState = () => {
    const disabled = loadFailedMessage !== null || animation === null;
    playBtn.disabled = disabled;
    restartBtn.disabled = disabled;
    prevFrameBtn.disabled = disabled || maxFrame === 0;
    nextFrameBtn.disabled = disabled || maxFrame === 0;
    scrubber.disabled = disabled || maxFrame === 0;
    loopBtn.disabled = disabled;
    dirBtn.disabled = disabled;
    speedSelect.disabled = disabled;
    zoomOutBtn.disabled = loadFailedMessage !== null;
    zoomFitBtn.disabled = loadFailedMessage !== null;
    zoom100Btn.disabled = loadFailedMessage !== null;
    zoomInBtn.disabled = loadFailedMessage !== null;
    bgBtn.disabled = loadFailedMessage !== null;

    playBtn.textContent = '';
    playBtn.appendChild(createIconSvg(doc, isPlaying ? PAUSE_ICON_PATH : PLAY_ICON_PATH));
    playBtn.setAttribute('aria-label', isPlaying ? 'Pause animation' : 'Play animation');
    playBtn.setAttribute('aria-pressed', String(isPlaying));
    playBtn.title = isPlaying ? 'Pause (Space)' : 'Play (Space)';

    loopBtn.className = isLoop ? 'cz-btn cz-btn-active' : 'cz-btn';
    loopBtn.setAttribute('aria-pressed', String(isLoop));

    dirBtn.textContent = direction === 1 ? 'Fwd →' : '← Rev';
    dirBtn.className = direction === -1 ? 'cz-btn cz-btn-active' : 'cz-btn';
    dirBtn.setAttribute('aria-pressed', String(direction === -1));

    zoomFitBtn.className = zoomScale === null ? 'cz-btn cz-btn-active' : 'cz-btn';
    zoom100Btn.className = zoomScale === 1 ? 'cz-btn cz-btn-active' : 'cz-btn';

    bgBtn.textContent = `Bg: ${BG_CYCLE[bgIndex]}`;
    stage.dataset.bg = BG_CYCLE[bgIndex];

    syncTimeline();
    syncStatus();
  };

  const getCurrentScale = (): number => {
    if (zoomScale !== null) return zoomScale;
    const widthNow = parseFloat(canvasEl.style.width);
    if (Number.isFinite(widthNow) && widthNow > 0) {
      return widthNow / meta.width;
    }
    return 1;
  };

  const setZoom = (nextScale: number | null) => {
    zoomScale =
      nextScale === null ? null : Math.min(8, Math.max(0.1, Math.round(nextScale * 1000) / 1000));
    syncCanvasSize();
    syncControlState();
  };

  const togglePlay = () => {
    if (!animation) return;
    if (isPlaying) {
      animation.pause();
      isPlaying = false;
      syncControlState();
      return;
    }

    // When a non-looping playback completed at the boundary, restart from that edge
    if (!isLoop) {
      if (direction === 1 && currentFrame >= maxFrame) {
        currentFrame = 0;
        animation.goToAndPlay(0, true);
        isPlaying = true;
        syncControlState();
        return;
      }
      if (direction === -1 && currentFrame <= 0) {
        currentFrame = maxFrame;
        animation.goToAndPlay(maxFrame, true);
        isPlaying = true;
        syncControlState();
        return;
      }
    }

    animation.play();
    isPlaying = true;
    syncControlState();
  };

  const restartAnimation = () => {
    if (!animation) return;
    const startFrame = direction === 1 ? 0 : maxFrame;
    currentFrame = startFrame;
    animation.goToAndPlay(startFrame, true);
    isPlaying = true;
    syncControlState();
  };

  const stepFrame = (delta: number) => {
    if (!animation) return;
    const next = Math.min(maxFrame, Math.max(0, Math.round(currentFrame) + delta));
    currentFrame = next;
    isPlaying = false;
    animation.goToAndStop(next, true);
    syncControlState();
  };

  const toggleLoop = () => {
    if (!animation) return;
    isLoop = !isLoop;
    animation.setLoop(isLoop);
    syncControlState();
  };

  const showLoadFailure = (message: string) => {
    if (loadFailedMessage !== null) return;
    loadFailedMessage = message;
    try {
      animation?.destroy();
    } catch {
      // Ignore cleanup errors after failure
    }
    animation = null;
    loadingBanner.hidden = true;
    canvasWrap.hidden = true;
    const card = doc.createElement('section');
    card.className = 'cz-card';
    card.dataset.role = 'lottie-error';

    const title = doc.createElement('h2');
    title.textContent = 'Unable to Render Lottie Animation';
    const desc = doc.createElement('p');
    desc.textContent = message;

    const actions = doc.createElement('div');
    actions.className = 'cz-card-actions';

    if (options.onFallbackMode) {
      const treeBtn = doc.createElement('button');
      treeBtn.type = 'button';
      treeBtn.className = 'cz-btn cz-btn-primary';
      treeBtn.textContent = 'Inspect JSON Tree';
      treeBtn.addEventListener('click', () => options.onFallbackMode?.('tree'));

      const rawBtn = doc.createElement('button');
      rawBtn.type = 'button';
      rawBtn.className = 'cz-btn';
      rawBtn.textContent = 'View Raw JSON';
      rawBtn.addEventListener('click', () => options.onFallbackMode?.('raw'));

      actions.append(treeBtn, rawBtn);
    }

    card.append(title, desc, actions);
    stage.appendChild(card);
    syncControlState();
  };

  playBtn.addEventListener('click', togglePlay);
  restartBtn.addEventListener('click', restartAnimation);
  prevFrameBtn.addEventListener('click', () => stepFrame(-1));
  nextFrameBtn.addEventListener('click', () => stepFrame(1));
  loopBtn.addEventListener('click', toggleLoop);
  dirBtn.addEventListener('click', () => {
    if (!animation) return;
    direction = direction === 1 ? -1 : 1;
    animation.setDirection(direction);
    syncControlState();
  });
  speedSelect.addEventListener('change', () => {
    if (!animation) return;
    const parsed = Number(speedSelect.value);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    speed = parsed;
    animation.setSpeed(speed);
    syncControlState();
  });
  zoomOutBtn.addEventListener('click', () => setZoom(getCurrentScale() / 1.25));
  zoomInBtn.addEventListener('click', () => setZoom(getCurrentScale() * 1.25));
  zoomFitBtn.addEventListener('click', () => setZoom(null));
  zoom100Btn.addEventListener('click', () => setZoom(1));
  bgBtn.addEventListener('click', () => {
    bgIndex = (bgIndex + 1) % BG_CYCLE.length;
    syncControlState();
  });

  const onCanvasClick = () => {
    if (!loadFailedMessage && animation) {
      togglePlay();
    }
  };
  canvasWrap.addEventListener('click', onCanvasClick);

  const onScrubberStart = () => {
    isScrubbing = true;
  };
  const onScrubberEnd = () => {
    isScrubbing = false;
  };
  const onScrubberInput = () => {
    if (!animation) return;
    const targetFrame = Math.min(maxFrame, Math.max(0, Math.round(Number(scrubber.value) || 0)));
    currentFrame = targetFrame;
    isPlaying = false;
    animation.goToAndStop(targetFrame, true);
    syncControlState();
  };
  scrubber.addEventListener('pointerdown', onScrubberStart);
  scrubber.addEventListener('pointerup', onScrubberEnd);
  scrubber.addEventListener('change', onScrubberEnd);
  scrubber.addEventListener('input', onScrubberInput);

  const onKeyDown = (e: KeyboardEvent) => {
    if (destroyed || loadFailedMessage || !animation || e.ctrlKey || e.metaKey || e.altKey) {
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }
    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepFrame(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepFrame(1);
    } else if (e.key.toLowerCase() === 'r') {
      restartAnimation();
    } else if (e.key.toLowerCase() === 'l') {
      toggleLoop();
    }
  };
  doc.addEventListener('keydown', onKeyDown);

  let resizeObserver: ResizeObserver | null = null;
  const onResize = () => {
    if (zoomScale === null) {
      syncCanvasSize();
    }
  };
  if (typeof win?.ResizeObserver === 'function') {
    resizeObserver = new win.ResizeObserver(onResize);
    resizeObserver.observe(stage);
  }
  win?.addEventListener('resize', onResize);

  syncCanvasSize();
  syncControlState();

  const playerLoader = options.loadPlayer ?? defaultLoadLottiePlayer;
  void playerLoader()
    .then((lottie) => {
      if (destroyed) return;
      try {
        const anim = lottie.loadAnimation({
          container: canvasEl,
          renderer: 'svg',
          loop: isLoop,
          autoplay: true,
          animationData: cloneLottieData(options.data),
          assetsPath: resolveLottieAssetsPath(options.fileUrl),
          rendererSettings: {
            preserveAspectRatio: 'xMidYMid meet',
            progressiveLoad: false,
          },
        });
        animation = anim;
        loadingBanner.hidden = true;

        anim.addEventListener('DOMLoaded', () => {
          if (destroyed || loadFailedMessage !== null) return;
          if (!isPlaying) {
            anim.pause();
          }
          syncControlState();
        });
        anim.addEventListener('enterFrame', (ev) => {
          if (destroyed) return;
          currentFrame = ev?.currentTime ?? anim.currentFrame ?? 0;
          syncTimeline();
        });
        anim.addEventListener('complete', () => {
          if (destroyed) return;
          if (!isLoop) {
            isPlaying = false;
            syncControlState();
          }
        });
        anim.addEventListener('error', () => {
          if (destroyed) return;
          showLoadFailure('The Lottie player encountered an error while decoding this animation.');
        });
        anim.addEventListener('data_failed', () => {
          if (destroyed) return;
          showLoadFailure('The animation data or referenced assets could not be loaded.');
        });

        anim.setSpeed(speed);
        anim.setDirection(direction);
        syncControlState();
      } catch (err) {
        if (destroyed) return;
        const message = err instanceof Error ? err.message : 'Failed to initialize Lottie playback.';
        showLoadFailure(message);
      }
    })
    .catch((err) => {
      if (destroyed) return;
      const message = err instanceof Error ? err.message : 'Failed to load Lottie playback runtime.';
      showLoadFailure(message);
    });

  return {
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      resizeObserver?.disconnect();
      win?.removeEventListener('resize', onResize);
      doc.removeEventListener('keydown', onKeyDown);
      scrubber.removeEventListener('pointerdown', onScrubberStart);
      scrubber.removeEventListener('pointerup', onScrubberEnd);
      scrubber.removeEventListener('change', onScrubberEnd);
      scrubber.removeEventListener('input', onScrubberInput);
      canvasWrap.removeEventListener('click', onCanvasClick);
      try {
        animation?.destroy();
      } catch {
        // Ignore teardown errors from partially initialized animation
      }
      animation = null;
      host.textContent = '';
    },
  };
}
