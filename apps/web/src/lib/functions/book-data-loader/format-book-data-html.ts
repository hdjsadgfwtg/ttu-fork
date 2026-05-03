/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { BlurMode } from '$lib/data/blur-mode';
import type { BooksDbBookData } from '$lib/data/database/books-db/versions/books-db';
import { loadAllSections$ } from '$lib/data/store';
import { Observable } from 'rxjs';
import { BaseStorageHandler } from '$lib/data/storage/handler/base-handler';
import buildDummyBookImage from '$lib/functions/file-loaders/utils/build-dummy-book-image';
import { isElementGaiji } from '$lib/functions/is-element-gaiji';
import { map } from 'rxjs/operators';
import {
  readerImageGalleryPictures$,
  type ReaderImageGalleryPicture
} from '$lib/components/book-reader/book-reader-image-gallery/book-reader-image-gallery';

export interface FormattedBookHtml {
  htmlContent: string;
  sectionHtmls: string[] | undefined;
}

// ── Lazy image loading ──────────────────────────────────────────────

const PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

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

export function setupLazyImages(contentEl: HTMLElement): () => void {
  lazyObserver?.disconnect();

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

  const els = contentEl.querySelectorAll('[data-ttu-blob-key]');
  els.forEach((el) => lazyObserver!.observe(el));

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
): Observable<FormattedBookHtml> {
  const lazyMode = isPaginated && !!bookData.sectionHtmls?.length && !loadAllSections$.getValue();

  if (lazyMode) {
    return prepareBookBlobsOnly(bookData, isPaginated).pipe(
      map(() => ({
        htmlContent: '',
        sectionHtmls: bookData.sectionHtmls!
      }))
    );
  }

  return prepareBookBlobs(bookData, isPaginated).pipe(
    map((elementHtml) => {
      const element = document.createElement('div');
      element.innerHTML = elementHtml;

      deferImageSources(element);
      addImageContainerClass(element);
      removeSvgDimensions(element);
      addSpoilerTags(element, document, blurMode);
      removeOldBrTagSolution(element);

      return {
        htmlContent: element.innerHTML,
        sectionHtmls: undefined
      };
    })
  );
}

export function processSectionHtml(
  sectionHtml: string,
  document: Document,
  blurMode: BlurMode
): string {
  const element = document.createElement('div');
  element.innerHTML = sectionHtml;

  deferImageSources(element);
  addImageContainerClass(element);
  removeSvgDimensions(element);
  addSpoilerTags(element, document, blurMode);
  removeOldBrTagSolution(element);

  const sectionEl = element.firstElementChild;
  return sectionEl ? sectionEl.innerHTML : element.innerHTML;
}

function deferImageSources(el: HTMLElement) {
  // <img> tags: dummy src contains ttu:KEY
  Array.from(el.getElementsByTagName('img')).forEach((img) => {
    const key = extractBlobKey(img.src);
    if (key && pendingBlobs.has(key)) {
      img.setAttribute('data-ttu-blob-key', key);
      img.src = PLACEHOLDER;
    }
  });

  // SVG <image> tags: href contains ttu:KEY
  Array.from(el.getElementsByTagName('image')).forEach((svgImg) => {
    const href = svgImg.href?.baseVal || svgImg.getAttribute('href') || '';
    const key = extractBlobKey(href);
    if (key && pendingBlobs.has(key)) {
      svgImg.setAttribute('data-ttu-blob-key', key);
      svgImg.href.baseVal = PLACEHOLDER;
    }
  });
}

function prepareBookBlobsOnly(bookData: BooksDbBookData, isPaginated: boolean) {
  return new Observable<void>((subscriber) => {
    const { blobs } = bookData;

    pendingBlobs.clear();
    activeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    activeObjectUrls.clear();

    const blobKeys: string[] = [];

    Object.entries(blobs).forEach(([key, value]) => {
      const blob = value.type
        ? value
        : new Blob([value], { type: BaseStorageHandler.getImageMimeTypeFromExtension(key) });
      pendingBlobs.set(key, blob);
      blobKeys.push(key);
    });

    const galleryPictures: ReaderImageGalleryPicture[] = blobKeys.map((key) => ({
      url: buildDummyBookImage(key),
      unspoilered: !isPaginated
    }));
    readerImageGalleryPictures$.next(galleryPictures);

    subscriber.next();
    subscriber.complete();

    return () => {
      activeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
      activeObjectUrls.clear();
      lazyObserver?.disconnect();
      lazyObserver = null;
    };
  });
}

function prepareBookBlobs(bookData: BooksDbBookData, isPaginated: boolean) {
  return new Observable<string>((subscriber) => {
    const { blobs } = bookData;

    pendingBlobs.clear();
    activeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    activeObjectUrls.clear();

    const blobKeys: string[] = [];

    Object.entries(blobs).forEach(([key, value]) => {
      const blob = value.type
        ? value
        : new Blob([value], { type: BaseStorageHandler.getImageMimeTypeFromExtension(key) });
      pendingBlobs.set(key, blob);
      blobKeys.push(key);
    });

    // Pass elementHtml unchanged — dummy URLs stay in the string.
    // deferImageSources() handles them after DOM parsing.
    subscriber.next(bookData.elementHtml);

    const galleryPictures: ReaderImageGalleryPicture[] = blobKeys.map((key) => ({
      url: buildDummyBookImage(key),
      unspoilered: !isPaginated
    }));
    readerImageGalleryPictures$.next(galleryPictures);

    return () => {
      activeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
      activeObjectUrls.clear();
      pendingBlobs.clear();
      lazyObserver?.disconnect();
      lazyObserver = null;
    };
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
