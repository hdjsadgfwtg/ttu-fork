/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

let overlay: HTMLDivElement | null = null;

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
    cursor: 'zoom-out',
    touchAction: 'none',
    writingMode: 'horizontal-tb'
  });

  const img = document.createElement('img');
  Object.assign(img.style, {
    maxWidth: '95vw',
    maxHeight: '95vh',
    objectFit: 'contain',
    userSelect: 'none',
    pointerEvents: 'none'
  });
  img.draggable = false;

  overlay.appendChild(img);
  document.body.appendChild(overlay);

  overlay.addEventListener('click', hideLightbox);
  overlay.addEventListener('pointerup', hideLightbox);

  return overlay;
}

export function showImageLightbox(src: string) {
  const el = getOrCreateOverlay();
  const img = el.querySelector('img')!;
  img.src = src;
  el.style.display = 'flex';
}

function hideLightbox() {
  if (overlay) {
    overlay.style.display = 'none';
  }
}
