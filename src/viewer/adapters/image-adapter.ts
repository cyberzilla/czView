import type {
  AdapterContext,
  FileDescriptor,
  MountedAdapter,
  ToolbarAction,
  ViewerAdapter,
} from '../../shared/types';
import { formatBytes } from '../components/toolbar';

type BgMode = 'checker' | 'dark' | 'light';

const BG_CYCLE: BgMode[] = ['checker', 'dark', 'light'];

export function computeFitScale(
  naturalW: number,
  naturalH: number,
  viewW: number,
  viewH: number
): number {
  if (naturalW <= 0 || naturalH <= 0 || viewW <= 0 || viewH <= 0) return 1;
  const ratio = Math.min(viewW / naturalW, viewH / naturalH);
  return Math.min(1, Math.round(ratio * 1000) / 1000);
}

function clampScale(value: number): number {
  return Math.min(16, Math.max(0.05, Math.round(value * 1000) / 1000));
}

function normalizeDisplayAngle(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export const imageAdapter: ViewerAdapter = {
  format: 'image',
  label: 'Image',
  mount(container: HTMLElement, file: FileDescriptor, ctx: AdapterContext): MountedAdapter {
    const doc = container.ownerDocument;
    const win = doc.defaultView;
    const isSvg = Boolean(file.text && file.contentType.includes('svg'));

    let scale = 1;
    let rotation = 0;
    let bgIndex = 0;
    let panX = 0;
    let panY = 0;
    let isFitMode = true;
    let loadFailed = false;
    let showSvgSource = false;
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let animTimer: ReturnType<typeof setTimeout> | null = null;

    const stage = doc.createElement('div');
    stage.className = 'cz-img-stage';
    stage.dataset.bg = BG_CYCLE[bgIndex];

    const img = doc.createElement('img');
    img.className = 'cz-img-element';
    img.alt = file.filename;
    img.draggable = false;
    if (file.blobUrl) {
      img.src = file.blobUrl;
    } else {
      img.src = file.url;
    }

    const sourcePre = doc.createElement('pre');
    sourcePre.className = 'cz-code-raw cz-img-source';
    sourcePre.hidden = true;
    if (isSvg && file.text) {
      sourcePre.textContent = file.text;
    }

    stage.append(img);
    container.textContent = '';
    container.append(stage, sourcePre);

    const stopAnimation = () => {
      if (animTimer !== null) {
        clearTimeout(animTimer);
        animTimer = null;
      }
      img.classList.remove('cz-img-animate');
    };

    const applyTransform = (animate = false) => {
      if (loadFailed) return;
      if (animate) {
        if (animTimer !== null) clearTimeout(animTimer);
        img.classList.add('cz-img-animate');
        animTimer = setTimeout(() => {
          img.classList.remove('cz-img-animate');
          animTimer = null;
        }, 180);
      } else {
        stopAnimation();
      }

      img.style.transform = `translate(calc(-50% + ${panX}px), calc(-50% + ${panY}px)) scale(${scale}) rotate(${rotation}deg)`;
      const dims =
        img.naturalWidth > 0 ? `${img.naturalWidth} × ${img.naturalHeight} px` : 'Loading dimensions';
      const displayDeg = normalizeDisplayAngle(rotation);
      ctx.onStatusChange(
        `${dims} · ${Math.round(scale * 100)}% · ${displayDeg}° · ${file.contentType} · ${formatBytes(file.byteLength)}`
      );
    };

    const fitToViewport = (animate = false) => {
      const baseW = img.naturalWidth || img.clientWidth;
      const baseH = img.naturalHeight || img.clientHeight;
      if (baseW > 0 && baseH > 0 && stage.clientWidth > 0 && stage.clientHeight > 0) {
        const swapped = Math.abs(rotation) % 180 !== 0;
        const w = swapped ? baseH : baseW;
        const h = swapped ? baseW : baseH;
        scale = computeFitScale(w, h, stage.clientWidth - 32, stage.clientHeight - 32);
      } else {
        scale = 1;
      }
      panX = 0;
      panY = 0;
      applyTransform(animate);
    };

    const rotateBy = (delta: 90 | -90) => {
      if (loadFailed) return;
      rotation += delta;
      if (isFitMode) {
        fitToViewport(true);
        return;
      }
      const prevX = panX;
      const prevY = panY;
      if (delta === 90) {
        panX = -prevY;
        panY = prevX;
      } else {
        panX = prevY;
        panY = -prevX;
      }
      applyTransform(true);
    };

    const syncActions = () => {
      const disabled = showSvgSource || loadFailed;
      const actions: ToolbarAction[] = [
        {
          id: 'img-zoom-out',
          label: '-',
          title: 'Zoom out',
          disabled,
          onClick: () => {
            isFitMode = false;
            scale = clampScale(scale / 1.25);
            applyTransform(true);
          },
        },
        {
          id: 'img-zoom-in',
          label: '+',
          title: 'Zoom in',
          disabled,
          onClick: () => {
            isFitMode = false;
            scale = clampScale(scale * 1.25);
            applyTransform(true);
          },
        },
        {
          id: 'img-fit',
          label: 'Fit',
          disabled,
          onClick: () => {
            isFitMode = true;
            fitToViewport(true);
          },
        },
        {
          id: 'img-100',
          label: '100%',
          disabled,
          onClick: () => {
            isFitMode = false;
            scale = 1;
            panX = 0;
            panY = 0;
            applyTransform(true);
          },
        },
        {
          id: 'img-rotate-left',
          label: '↺',
          title: 'Rotate left 90° (Shift+R)',
          disabled,
          onClick: () => rotateBy(-90),
        },
        {
          id: 'img-rotate',
          label: '↻ Rotate',
          title: 'Rotate right 90° (R)',
          disabled,
          onClick: () => rotateBy(90),
        },
        {
          id: 'img-bg',
          label: `Bg: ${BG_CYCLE[bgIndex]}`,
          disabled,
          onClick: () => {
            bgIndex = (bgIndex + 1) % BG_CYCLE.length;
            stage.dataset.bg = BG_CYCLE[bgIndex];
            syncActions();
          },
        },
      ];

      if (isSvg) {
        actions.push(
          { kind: 'divider', id: 'img-div-1' },
          {
            id: 'img-svg-source',
            label: showSvgSource ? 'Preview SVG' : 'SVG Source',
            active: showSvgSource,
            onClick: () => {
              showSvgSource = !showSvgSource;
              stage.hidden = showSvgSource;
              sourcePre.hidden = !showSvgSource;
              syncActions();
            },
          }
        );
      }

      ctx.onHeaderActions(actions);
    };

    const onLoad = () => {
      loadFailed = false;
      isFitMode = true;
      fitToViewport(false);
    };
    const onError = () => {
      loadFailed = true;
      stopAnimation();
      const card = doc.createElement('section');
      card.className = 'cz-card';
      const heading = doc.createElement('h2');
      heading.textContent = 'Unable to Display Image';
      const desc = doc.createElement('p');
      desc.textContent = `The browser could not decode this image (${file.contentType}).`;
      card.append(heading, desc);
      stage.textContent = '';
      stage.appendChild(card);
      ctx.onStatusChange(
        `Failed to load image · ${file.contentType} · ${formatBytes(file.byteLength)}`
      );
      syncActions();
    };
    img.addEventListener('load', onLoad);
    img.addEventListener('error', onError);

    const onWheel = (e: WheelEvent) => {
      if (showSvgSource || loadFailed) return;
      e.preventDefault();
      isFitMode = false;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      scale = clampScale(scale * factor);
      applyTransform(false);
    };
    stage.addEventListener('wheel', onWheel, { passive: false });

    const onPointerDown = (e: PointerEvent) => {
      if (showSvgSource || loadFailed || e.button !== 0) return;
      dragging = true;
      stopAnimation();
      dragStartX = e.clientX - panX;
      dragStartY = e.clientY - panY;
      stage.classList.add('cz-dragging');
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      isFitMode = false;
      panX = e.clientX - dragStartX;
      panY = e.clientY - dragStartY;
      applyTransform(false);
    };
    const onPointerUp = () => {
      dragging = false;
      stage.classList.remove('cz-dragging');
    };

    stage.addEventListener('pointerdown', onPointerDown);
    doc.addEventListener('pointermove', onPointerMove);
    doc.addEventListener('pointerup', onPointerUp);

    const onResize = () => {
      if (isFitMode && !showSvgSource && !loadFailed) {
        fitToViewport(false);
      }
    };
    win?.addEventListener('resize', onResize);

    const onKeyDown = (e: KeyboardEvent) => {
      if (showSvgSource || loadFailed || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.key === '+' || e.key === '=') {
        isFitMode = false;
        scale = clampScale(scale * 1.2);
        applyTransform(true);
      } else if (e.key === '-') {
        isFitMode = false;
        scale = clampScale(scale / 1.2);
        applyTransform(true);
      } else if (e.key === '0') {
        isFitMode = true;
        fitToViewport(true);
      } else if (e.key === '1') {
        isFitMode = false;
        scale = 1;
        panX = 0;
        panY = 0;
        applyTransform(true);
      } else if (e.key.toLowerCase() === 'r') {
        rotateBy(e.shiftKey ? -90 : 90);
      }
    };
    doc.addEventListener('keydown', onKeyDown);

    syncActions();
    applyTransform(false);

    return {
      destroy: () => {
        stopAnimation();
        img.removeEventListener('load', onLoad);
        img.removeEventListener('error', onError);
        stage.removeEventListener('wheel', onWheel);
        stage.removeEventListener('pointerdown', onPointerDown);
        doc.removeEventListener('pointermove', onPointerMove);
        doc.removeEventListener('pointerup', onPointerUp);
        win?.removeEventListener('resize', onResize);
        doc.removeEventListener('keydown', onKeyDown);
        if (file.blobUrl) {
          URL.revokeObjectURL(file.blobUrl);
        }
      },
    };
  },
};
