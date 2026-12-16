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

export const imageAdapter: ViewerAdapter = {
  format: 'image',
  label: 'Image',
  mount(container: HTMLElement, file: FileDescriptor, ctx: AdapterContext): MountedAdapter {
    const doc = container.ownerDocument;
    const isSvg = Boolean(file.text && file.contentType.includes('svg'));

    let scale = 1;
    let rotation = 0;
    let bgIndex = 0;
    let panX = 0;
    let panY = 0;
    let showSvgSource = false;
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;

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

    const applyTransform = () => {
      img.style.transform = `translate(${panX}px, ${panY}px) scale(${scale}) rotate(${rotation}deg)`;
      const dims =
        img.naturalWidth > 0 ? `${img.naturalWidth} × ${img.naturalHeight} px` : 'Loading dimensions';
      ctx.onStatusChange(
        `${dims} · ${Math.round(scale * 100)}% · ${rotation}° · ${file.contentType} · ${formatBytes(file.byteLength)}`
      );
    };

    const fitToViewport = () => {
      if (img.naturalWidth > 0 && stage.clientWidth > 0 && stage.clientHeight > 0) {
        const swapped = rotation % 180 !== 0;
        const w = swapped ? img.naturalHeight : img.naturalWidth;
        const h = swapped ? img.naturalWidth : img.naturalHeight;
        scale = computeFitScale(w, h, stage.clientWidth - 32, stage.clientHeight - 32);
      } else {
        scale = 1;
      }
      panX = 0;
      panY = 0;
      applyTransform();
    };

    const syncActions = () => {
      const actions: ToolbarAction[] = [
        {
          id: 'img-zoom-out',
          label: '-',
          title: 'Zoom out',
          disabled: showSvgSource,
          onClick: () => {
            scale = clampScale(scale / 1.25);
            applyTransform();
          },
        },
        {
          id: 'img-zoom-in',
          label: '+',
          title: 'Zoom in',
          disabled: showSvgSource,
          onClick: () => {
            scale = clampScale(scale * 1.25);
            applyTransform();
          },
        },
        {
          id: 'img-fit',
          label: 'Fit',
          disabled: showSvgSource,
          onClick: fitToViewport,
        },
        {
          id: 'img-100',
          label: '100%',
          disabled: showSvgSource,
          onClick: () => {
            scale = 1;
            panX = 0;
            panY = 0;
            applyTransform();
          },
        },
        {
          id: 'img-rotate',
          label: 'Rotate',
          disabled: showSvgSource,
          onClick: () => {
            rotation = (rotation + 90) % 360;
            applyTransform();
          },
        },
        {
          id: 'img-bg',
          label: `Bg: ${BG_CYCLE[bgIndex]}`,
          disabled: showSvgSource,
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
      fitToViewport();
    };
    img.addEventListener('load', onLoad);

    const onWheel = (e: WheelEvent) => {
      if (showSvgSource) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      scale = clampScale(scale * factor);
      applyTransform();
    };
    stage.addEventListener('wheel', onWheel, { passive: false });

    const onPointerDown = (e: PointerEvent) => {
      if (showSvgSource || e.button !== 0) return;
      dragging = true;
      dragStartX = e.clientX - panX;
      dragStartY = e.clientY - panY;
      stage.classList.add('cz-dragging');
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      panX = e.clientX - dragStartX;
      panY = e.clientY - dragStartY;
      applyTransform();
    };
    const onPointerUp = () => {
      dragging = false;
      stage.classList.remove('cz-dragging');
    };

    stage.addEventListener('pointerdown', onPointerDown);
    doc.addEventListener('pointermove', onPointerMove);
    doc.addEventListener('pointerup', onPointerUp);

    const onKeyDown = (e: KeyboardEvent) => {
      if (showSvgSource) return;
      if (e.key === '+' || e.key === '=') {
        scale = clampScale(scale * 1.2);
        applyTransform();
      } else if (e.key === '-') {
        scale = clampScale(scale / 1.2);
        applyTransform();
      } else if (e.key === '0') {
        fitToViewport();
      } else if (e.key === '1') {
        scale = 1;
        panX = 0;
        panY = 0;
        applyTransform();
      } else if (e.key.toLowerCase() === 'r') {
        rotation = (rotation + 90) % 360;
        applyTransform();
      }
    };
    doc.addEventListener('keydown', onKeyDown);

    syncActions();
    applyTransform();

    return {
      destroy: () => {
        img.removeEventListener('load', onLoad);
        stage.removeEventListener('wheel', onWheel);
        stage.removeEventListener('pointerdown', onPointerDown);
        doc.removeEventListener('pointermove', onPointerMove);
        doc.removeEventListener('pointerup', onPointerUp);
        doc.removeEventListener('keydown', onKeyDown);
        if (file.blobUrl) {
          URL.revokeObjectURL(file.blobUrl);
        }
      },
    };
  },
};
