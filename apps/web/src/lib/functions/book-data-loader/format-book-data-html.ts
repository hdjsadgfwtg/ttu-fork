/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { BlurMode } from '$lib/data/blur-mode';
import type { BooksDbBookData } from '$lib/data/database/books-db/versions/books-db';
import { Observable } from 'rxjs';
import { BaseStorageHandler } from '$lib/data/storage/handler/base-handler';
import buildDummyBookImage from '$lib/functions/file-loaders/utils/build-dummy-book-image';
import { isElementGaiji } from '$lib/functions/is-element-gaiji';
import { map } from 'rxjs/operators';
import {
  readerImageGalleryPictures$,
  type ReaderImageGalleryPicture
} from '$lib/components/book-reader/book-reader-image-gallery/book-reader-image-gallery';

// ── Lazy image loading ──────────────────────────────────────────────
// blob map: key → Blob (populated per book, cleared on teardown)
const pendingBlobs = new Map<string, Blob>();
let lazyObserver: IntersectionObserver | null = null;
const activeObjectUrls = new Set<string>();

function extractBlobKey(src: string): string | null {
  const m = src.match(/ttu:([^;]+)/);
  return m ? m[1] : null;
}

function resolveElement(el: Element): void {
  const key = (el as HTMLElement).dataset?.ttuBlobKey;
  if (!key) return;
  const blob = pendingBlobs.get(key);
  if (!blob) return;

  const url = URL.createObjectURL(blob);
  activeObjectUrls.add(url);

  if (el instanceof HTMLImageElement) {
    el.src = url;
  } else if (el instanceof SVGImageElement) {
    el.href.baseVal = url;
  }
  (el as HTMLElement).removeAttribute('data-ttu-blob-key');
  lazyObserver?.unobserve(el);
}

/**
 * Attach IntersectionObserver to all <img> and SVG <image> with deferred
 * blob sources inside `contentEl`. Returns a teardown function.
 */
export function setupLazyImages(contentEl: HTMLElement): () => void {
  lazyObserver?.disconnect();

  // rootMargin: 2 screens ahead so images resolve before user scrolls to them
  lazyObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          resolveElement(entry.target);
        }
      }
    },
    { rootMargin: '200% 200%' }
  );

  const imgs = contentEl.querySelectorAll('[data-ttu-blob-key]');
  imgs.forEach((el) => lazyObserver!.observe(el));

  console.log('[hibiki-perf] Lazy image observer attached to ' + imgs.length + ' elements');

  return () => {
    lazyObserver?.disconnect();
    lazyObserver = null;
    activeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    activeObjectUrls.clear();
    pendingBlobs.clear();
  };
}

// ── End lazy image loading ──────────────────────────────────────────

export default function formatBookDataHtml(
  bookData: BooksDbBookData,
  document: Document,
  isPaginated: boolean,
  blurMode: BlurMode
) {
  return prepareHtmlWithDeferredImages(bookData, isPaginated).pipe(
    map((elementHtml) => {
      performance.clearMarks();
      performance.clearMeasures();
      performance.mark('hibiki:dom-parse-start');
      const element = document.createElement('div');
      element.innerHTML = elementHtml;
      performance.mark('hibiki:dom-parse-end');
      performance.measure('hibiki:dom-parse', 'hibiki:dom-parse-start', 'hibiki:dom-parse-end');

      addImageContainerClass(element);
      addLazyBlobKeyToSvgImages(element);
      // combineImagePairs(element);
      removeSvgDimensions(element);
      addSpoilerTags(element, document, blurMode);
      removeOldBrTagSolution(element);

      const result = element.innerHTML;
      performance.mark('hibiki:format-done');
      performance.measure('hibiki:format-total', 'hibiki:dom-parse-start', 'hibiki:format-done');
      console.log(
        '[hibiki-perf] DOM parse: ' +
          performance.getEntriesByName('hibiki:dom-parse')[0]?.duration.toFixed(0) +
          'ms' +
          ', format total: ' +
          performance.getEntriesByName('hibiki:format-total')[0]?.duration.toFixed(0) +
          'ms'
      );
      return result;
    })
  );
}

function prepareHtmlWithDeferredImages(bookData: BooksDbBookData, isPaginated: boolean) {
  return new Observable<string>((subscriber) => {
    const { blobs } = bookData;

    // Clear previous book's blobs
    pendingBlobs.clear();
    activeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    activeObjectUrls.clear();

    let { elementHtml } = bookData;
    const blobKeys: string[] = [];

    performance.mark('hibiki:img-prep-start');

    Object.entries(blobs).forEach(([key, value]) => {
      const blob = value.type
        ? value
        : new Blob([value], { type: BaseStorageHandler.getImageMimeTypeFromExtension(key) });
      pendingBlobs.set(key, blob);
      blobKeys.push(key);

      // Keep dummy URL as src but add data-ttu-blob-key for the observer.
      // The dummy URL is a valid 1x1 GIF, so no broken-image icon.
      // We also need to replace ttu:${key} references (used in SVG <image>
      // href attributes) with the dummy URL so SVGs render a placeholder too.
      const dummyUrl = buildDummyBookImage(key);
      elementHtml = elementHtml.split(`ttu:${key}`).join(dummyUrl);
    });

    // Inject data-ttu-blob-key attribute on <img> tags that have dummy src.
    // The dummy URL pattern: data:image/gif;ttu:KEY;base64,...
    // We match <img ...src="data:image/gif;ttu:KEY;..." and inject the attr.
    for (const key of blobKeys) {
      const dummySrc = buildDummyBookImage(key);
      // Find <img with this src and add data attribute
      const srcAttr = `src="${dummySrc}"`;
      const replacement = `src="${dummySrc}" data-ttu-blob-key="${key}"`;
      elementHtml = elementHtml.split(srcAttr).join(replacement);
    }

    performance.mark('hibiki:img-prep-end');
    performance.measure('hibiki:img-prep', 'hibiki:img-prep-start', 'hibiki:img-prep-end');
    console.log(
      '[hibiki-perf] Image prep (deferred, ' +
        blobKeys.length +
        ' images): ' +
        performance.getEntriesByName('hibiki:img-prep')[0]?.duration.toFixed(0) +
        'ms'
    );

    subscriber.next(elementHtml);

    // Gallery uses dummy URLs as placeholders. Images resolve when the
    // gallery component loads them (the observer handles in-book <img>).
    const galleryPictures: ReaderImageGalleryPicture[] = blobKeys.map((key) => ({
      url: buildDummyBookImage(key),
      unspoilered: !isPaginated
    }));
    readerImageGalleryPictures$.next(galleryPictures);

    return () => {
      // Teardown: revoke all ObjectURLs created by the lazy observer
      activeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
      activeObjectUrls.clear();
      pendingBlobs.clear();
      lazyObserver?.disconnect();
      lazyObserver = null;
    };
  });
}

function addLazyBlobKeyToSvgImages(el: HTMLElement) {
  Array.from(el.getElementsByTagName('image')).forEach((svgImg) => {
    const href = svgImg.href?.baseVal || svgImg.getAttribute('href') || '';
    const key = extractBlobKey(href);
    if (key && pendingBlobs.has(key)) {
      svgImg.setAttribute('data-ttu-blob-key', key);
    }
  });
}

function addImageContainerClass(el: HTMLElement) {
  Array.from(el.getElementsByTagName('img'))
    .map((imgEl) => ({ parentEl: imgEl.parentElement, isGaiji: isElementGaiji(imgEl) }))
    .forEach(({ parentEl, isGaiji }) => {
      parentEl?.classList.add('ttu-img-container');

      if (!isGaiji) {
        parentEl?.classList.add('ttu-illustration-container');
      }
    });
}

function removeSvgDimensions(el: HTMLElement) {
  Array.from(el.getElementsByTagName('svg')).forEach((tag) => {
    tag.removeAttribute('width');
    tag.removeAttribute('height');
  });
}

function addSpoilerTags(el: HTMLElement, document: Document, blurMode: BlurMode) {
  const getChildNodesAfterTableOfContents = () => {
    let childNodes = [...el.children];
    const afterContentsDivIndex =
      childNodes.findIndex((childNode) => childNode.getElementsByTagName('a').length > 1) + 1;
    if (afterContentsDivIndex > 0 && afterContentsDivIndex < childNodes.length) {
      childNodes = childNodes.slice(afterContentsDivIndex);
    }
    return childNodes;
  };

  const createWrapper = (tag: Element, childNode: Element) => {
    const imgWrapper = document.createElement('span');
    const parentElement = tag.parentElement || childNode;

    imgWrapper.classList.add('ttu-img-parent');
    imgWrapper.toggleAttribute('data-ttu-spoiler-img');

    parentElement.insertBefore(imgWrapper, tag);
    imgWrapper.appendChild(tag);
  };

  (blurMode === BlurMode.AFTER_TOC
    ? getChildNodesAfterTableOfContents()
    : [...el.children]
  ).forEach((childNode) => {
    Array.from(childNode.getElementsByTagName('img'))
      .filter((tag) => !isElementGaiji(tag))
      .forEach((tag) => createWrapper(tag, childNode));

    Array.from(childNode.getElementsByTagName('svg'))
      .filter((tag) => tag.getElementsByTagName('image').length)
      .forEach((tag) => createWrapper(tag, childNode));
  });
}

function removeOldBrTagSolution(el: HTMLElement) {
  el.querySelectorAll('.placeholder-br').forEach((placeholderEl) => {
    placeholderEl.parentElement!.removeChild(placeholderEl);
  });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function combineImagePairs(el: HTMLElement) {
  const imagePairs: [Element, Element][] = [];

  let startingIndex = 1;

  if (el.children.item(0)?.id.startsWith('ttu-')) {
    // Skip first page (index 0) as it's probably cover
    startingIndex = 2;
  }

  for (let i = startingIndex; i < el.children.length; i += 2) {
    const leftChild = el.children.item(i - 1)!;
    const rightChild = el.children.item(i)!;

    if (
      hasNoText(leftChild) &&
      hasNoText(rightChild) &&
      hasSingleImage(leftChild) &&
      hasSingleImage(rightChild)
    ) {
      imagePairs.push([leftChild, rightChild]);
    }
  }

  if (
    imagePairs.some(([leftPair, rightPair]) => {
      const leftImages = leftPair.querySelectorAll('image');
      const rightImages = rightPair.querySelectorAll('image');

      if (leftImages.length !== 1 || rightImages.length !== 1) {
        // Not supported
        return true;
      }

      if (!isImagePortrait(leftImages[0]) || !isImagePortrait(rightImages[0])) {
        return true;
      }

      return false;
    })
  ) {
    return;
  }

  imagePairs.forEach(([leftPair, rightPair]) => {
    el.removeChild(rightPair);

    leftPair.classList.add('grouped-image');

    const images = extractImageChildren(leftPair).concat(extractImageChildren(rightPair));

    clearChildren(leftPair);

    images.forEach((image) => leftPair.appendChild(image));
  });
}

function hasNoText(el: Element) {
  return typeof el.textContent === 'string' ? el.textContent.trim().length === 0 : !el.textContent;
}

function getImageChildren(el: Element) {
  const imageChilds = el.querySelectorAll('svg');
  return imageChilds;
}

function hasSingleImage(el: Element) {
  return getImageChildren(el).length === 1;
}

function extractImageChildren(el: Element) {
  const imageChildren = getImageChildren(el);
  const result: Element[] = [];
  imageChildren.forEach((child) => {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
      result.push(child);
    }
  });
  return result;
}

function clearChildren(el: Element) {
  Array.from(el.children).forEach((child) => {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
  });
  return el;
}

function isImagePortrait(el: SVGImageElement) {
  return el.height.baseVal.value > el.width.baseVal.value;
}
