/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

let overlay: HTMLDivElement | null = null;
let img: HTMLImageElement | null = null;

let scale = 1;
let translateX = 0;
let translateY = 0;
let lastPinchDist = 0;
let isPanning = false;
let panStartX = 0;
let panStartY = 0;
let panBaseX = 0;
let panBaseY = 0;
let lastTapTime = 0;
const activePointers: Map<number, PointerEvent> = new Map();

function resetTransform() {
  scale = 1;
  translateX = 0;
  translateY = 0;
  lastPinchDist = 0;
  applyTransform();
}

function applyTransform() {
  if (!img) return;
  img.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scale})`;
}

function clampTranslate() {
  if (!img || scale <= 1) {
    translateX = 0;
    translateY = 0;
    return;
  }
  const rect = img.getBoundingClientRect();
  const maxX = ((rect.width / scale) * (scale - 1)) / 2;
  const maxY = ((rect.height / scale) * (scale - 1)) / 2;
  translateX = Math.max(-maxX, Math.min(maxX, translateX));
  translateY = Math.max(-maxY, Math.min(maxY, translateY));
}

function getPinchDist(a: PointerEvent, b: PointerEvent) {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

function onPointerDown(e: PointerEvent) {
  e.preventDefault();
  activePointers.set(e.pointerId, e);

  if (activePointers.size === 1 && scale > 1) {
    isPanning = true;
    panStartX = e.clientX;
    panStartY = e.clientY;
    panBaseX = translateX;
    panBaseY = translateY;
  }

  if (activePointers.size === 2) {
    isPanning = false;
    const [a, b] = [...activePointers.values()];
    lastPinchDist = getPinchDist(a, b);
  }
}

function onPointerMove(e: PointerEvent) {
  if (!activePointers.has(e.pointerId)) return;
  activePointers.set(e.pointerId, e);

  if (activePointers.size === 2) {
    const [a, b] = [...activePointers.values()];
    const dist = getPinchDist(a, b);
    if (lastPinchDist > 0) {
      const delta = dist / lastPinchDist;
      scale = Math.max(0.5, Math.min(10, scale * delta));
      clampTranslate();
      applyTransform();
    }
    lastPinchDist = dist;
    return;
  }

  if (isPanning && activePointers.size === 1 && scale > 1) {
    translateX = panBaseX + (e.clientX - panStartX);
    translateY = panBaseY + (e.clientY - panStartY);
    clampTranslate();
    applyTransform();
  }
}

function onPointerUp(e: PointerEvent) {
  activePointers.delete(e.pointerId);

  if (activePointers.size < 2) {
    lastPinchDist = 0;
  }

  if (activePointers.size === 0) {
    if (isPanning) {
      isPanning = false;
      return;
    }

    const now = Date.now();
    if (now - lastTapTime < 300) {
      lastTapTime = 0;
      if (scale > 1.05) {
        resetTransform();
      } else {
        scale = 3;
        clampTranslate();
        applyTransform();
      }
      return;
    }
    lastTapTime = now;

    setTimeout(() => {
      if (Date.now() - lastTapTime >= 280 && activePointers.size === 0 && scale <= 1.05) {
        hideLightbox();
      }
    }, 300);
  }
}

function getOrCreateOverlay(): HTMLDivElement {
  if (overlay && document.body.contains(overlay)) return overlay;

  overlay = document.createElement('div');
  overlay.id = 'ttu-image-lightbox';

  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '99999',
    display: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.9)',
    touchAction: 'none',
    writingMode: 'horizontal-tb',
    overflow: 'hidden'
  });

  img = document.createElement('img');
  Object.assign(img.style, {
    maxWidth: '95vw',
    maxHeight: '95vh',
    objectFit: 'contain',
    userSelect: 'none',
    pointerEvents: 'auto',
    transformOrigin: 'center center',
    transition: 'none'
  });
  img.draggable = false;

  overlay.appendChild(img);
  document.body.appendChild(overlay);

  overlay.addEventListener('pointerdown', onPointerDown);
  overlay.addEventListener('pointermove', onPointerMove);
  overlay.addEventListener('pointerup', onPointerUp);
  overlay.addEventListener('pointercancel', onPointerUp);

  return overlay;
}

export function showImageLightbox(src: string) {
  const el = getOrCreateOverlay();
  resetTransform();
  img!.src = src;
  el.style.display = 'flex';
  activePointers.clear();
  lastTapTime = 0;
}

function hideLightbox() {
  if (overlay) {
    overlay.style.display = 'none';
    resetTransform();
    activePointers.clear();
  }
}
