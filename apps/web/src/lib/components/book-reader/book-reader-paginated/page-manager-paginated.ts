/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { Observable, take, type Subject, type BehaviorSubject } from 'rxjs';
import {
  sectionProgress$,
  sectionList$,
  type SectionWithProgress
} from '$lib/components/book-reader/book-toc/book-toc';
import type { PageManager } from '../types';

export class PageManagerPaginated implements PageManager {
  private translateX = 0;

  private sectionData: Map<string, SectionWithProgress> = new Map();

  constructor(
    private contentEl: HTMLElement,
    private scrollEl: HTMLElement,
    private sections: Element[],
    private sectionIndex$: BehaviorSubject<number>,
    private virtualScrollPos$: BehaviorSubject<number>,
    private width: number,
    private height: number,
    private pageGap: number,
    private verticalMode: boolean,
    private pageChange$: Subject<boolean>,
    private sectionRenderComplete$: Subject<number>
  ) {
    sectionList$.pipe(take(1)).subscribe((entries) => {
      if (!entries.length) {
        return;
      }

      entries.forEach((section) => {
        this.sectionData.set(section.reference, { ...section, progress: 0 });
      });

      sectionProgress$.next(this.sectionData);
    });
  }

  nextPage() {
    this.flipPage(1);
  }

  prevPage() {
    this.flipPage(-1);
  }

  updateSectionDataByOffset(offset = 0) {
    const viewportSize = this.verticalMode ? this.height : this.width;
    const currentPercentage =
      (this.virtualScrollPos$.getValue() /
        this.scrollEl[this.verticalMode ? 'scrollHeight' : 'scrollWidth']) *
      100;

    if (offset) {
      const nextPageOffset = this.virtualScrollPos$.getValue() + viewportSize + this.pageGap;
      const diffPercentage =
        (nextPageOffset / this.scrollEl[this.verticalMode ? 'scrollHeight' : 'scrollWidth']) * 100 -
        currentPercentage;

      this.updateSectionData(
        this.sections[this.sectionIndex$.getValue()]?.id,
        currentPercentage + diffPercentage * offset
      );
    } else {
      this.updateSectionData(this.sections[this.sectionIndex$.getValue()]?.id, currentPercentage);
    }
  }

  flipPage(multiplier: 1 | -1) {
    const scrollSizeProp = this.verticalMode ? 'scrollHeight' : 'scrollWidth';
    const viewportSize = this.verticalMode ? this.height : this.width;

    const offset = this.stride;
    const isUser = true;

    if (this.translateX) {
      const clearTranslateX = () => {
        this.contentEl.style.removeProperty('transform');
        this.translateX = 0;
      };

      if (multiplier < 0) {
        const prevTranslateX = this.translateX;
        clearTranslateX();
        this.scrollToPos(-prevTranslateX - offset, isUser);
        return;
      }

      if (this.nextSection(isUser)) {
        clearTranslateX();
        return;
      }
      return;
    }

    const minValue = 0;
    const maxValue = this.scrollEl[scrollSizeProp];
    const currentValue = this.virtualScrollPos$.getValue();
    const currentPage = Math.round(currentValue / offset);
    const newValue = (currentPage + multiplier) * offset;
    const newValueCeil = Math.ceil(newValue);

    if (newValueCeil < minValue) {
      if (currentValue !== minValue) {
        this.scrollToPos(minValue, isUser);
        return;
      }

      this.prevSection(offset, scrollSizeProp, viewportSize, isUser);
      return;
    }
    if (newValueCeil >= maxValue) {
      this.nextSection(isUser);
      return;
    }

    this.scrollOrTranslateToPos(newValue, maxValue, viewportSize, isUser);
  }

  scrollTo(scrollPos: number, isUser: boolean) {
    const scrollSizeProp = this.verticalMode ? 'scrollHeight' : 'scrollWidth';
    const viewportSize = this.verticalMode ? this.height : this.width;
    this.scrollOrTranslateToPos(scrollPos, this.scrollEl[scrollSizeProp], viewportSize, isUser);
  }

  private prevSection(
    offset: number,
    scrollSizeProp: 'scrollWidth' | 'scrollHeight',
    viewportSize: number,
    isUser: boolean
  ) {
    const nextPage = this.sectionIndex$.getValue() - 1;
    if (nextPage < 0) return false;

    this.updateSectionIndex(nextPage).subscribe(() => {
      const scrollSize = this.scrollEl[scrollSizeProp];
      let scrollValue = offset * (Math.ceil(scrollSize / offset) - 1);
      if (Math.ceil(scrollValue) >= scrollSize) {
        scrollValue -= offset;
      }
      this.scrollOrTranslateToPos(scrollValue, scrollSize, viewportSize, isUser);
    });
    return true;
  }

  private nextSection(isUser: boolean) {
    const nextPage = this.sectionIndex$.getValue() + 1;
    if (nextPage >= this.sections.length) return false;

    this.updateSectionIndex(nextPage).subscribe(() => {
      this.scrollToPos(0, isUser);
      this.updateSectionData(this.sections[nextPage - 1]?.id, 100, false);
      this.updateSectionData(this.sections[nextPage]?.id, 0);
    });
    return true;
  }

  private scrollOrTranslateToPos(
    pos: number,
    scrollSize: number,
    viewportSize: number,
    isUser: boolean
  ) {
    this.updateSectionData(
      this.sections[this.sectionIndex$.getValue()]?.id,
      (pos / scrollSize) * 100
    );

    if (this.verticalMode) {
      this.scrollToPos(pos, isUser);
      return;
    }

    const screenRight = pos + viewportSize;
    if (screenRight <= scrollSize) {
      this.scrollToPos(pos, isUser);
      return;
    }
    this.translateXToPos(-pos, isUser);
  }

  private scrollToPos(pos: number, isUser: boolean) {
    pos = Math.round(pos);
    this.virtualScrollPos$.next(pos);
    if (this.verticalMode) {
      this.scrollEl.scrollTo({ top: pos, left: 0 });
    } else {
      this.scrollEl.scrollTo({ left: pos, top: 0 });
    }
    this.pageChange$.next(isUser);
  }

  /** Nominal stride = viewportSize + pageGap. Used to estimate totalPages. */
  get nominalStride(): number {
    return (this.verticalMode ? this.height : this.width) + this.pageGap;
  }

  /**
   * Actual stride derived from scrollSize. CSS column-width is a hint;
   * the browser may shrink columns by a fraction of a pixel. Over many
   * pages, nominal stride accumulates visible drift. This getter
   * computes the true stride from the rendered scrollHeight so that
   * page * stride always lands on the real column boundary.
   */
  get stride(): number {
    const nominal = this.nominalStride;
    const scrollSize = this.scrollEl[this.verticalMode ? 'scrollHeight' : 'scrollWidth'];
    if (scrollSize <= nominal) return nominal;
    const n = Math.ceil(scrollSize / nominal);
    return (scrollSize + this.pageGap) / n;
  }

  get currentPage(): number {
    const pos = this.virtualScrollPos$.getValue();
    const s = this.stride;
    return s > 0 ? Math.round(pos / s) : 0;
  }

  get totalPages(): number {
    const scrollSize = this.scrollEl[this.verticalMode ? 'scrollHeight' : 'scrollWidth'];
    const s = this.nominalStride;
    return s > 0 ? Math.max(1, Math.ceil(scrollSize / s)) : 1;
  }

  goToPage(pageIndex: number) {
    const s = this.stride;
    const maxPage = this.totalPages - 1;
    const clamped = Math.max(0, Math.min(pageIndex, maxPage));
    this.scrollToPos(clamped * s, false);
  }

  scrollToAnchor(absolutePos: number) {
    const s = this.stride;
    const vp = this.verticalMode ? this.height : this.width;
    let page = Math.floor(absolutePos / s);
    if (absolutePos >= page * s + vp) {
      page++;
    }
    page = Math.max(0, Math.min(page, this.totalPages - 1));
    if (page !== this.currentPage) {
      this.scrollToPos(page * s, false);
    }
  }

  getPageInfo() {
    return {
      currentPage: this.currentPage,
      totalPages: this.totalPages,
      stride: this.stride,
      pageGap: this.pageGap,
      viewportSize: this.verticalMode ? this.height : this.width,
      virtualScrollPos: this.virtualScrollPos$.getValue(),
      verticalMode: this.verticalMode
    };
  }

  private translateXToPos(pos: number, isUser: boolean) {
    this.virtualScrollPos$.next(-pos);
    this.scrollEl.scrollTo({ left: 0, top: 0 });
    this.contentEl.style.transform = `translateX(${pos}px)`;
    this.translateX = pos;
    this.pageChange$.next(isUser);
  }

  /**
   * Updates the section index if necessary
   * @param index New section index
   * @returns An observable that emits when the section index equals to the new index
   */
  private updateSectionIndex(index: number) {
    return new Observable<void>((subscriber) => {
      if (this.sectionIndex$.getValue() === index) {
        subscriber.next();
        subscriber.complete();
        return undefined;
      }

      const subscription = this.sectionRenderComplete$.subscribe((newIndex) => {
        if (newIndex === index) {
          subscriber.next();
        }
        subscriber.complete();
        subscription.unsubscribe();
      });
      this.sectionIndex$.next(index);
      return subscription;
    });
  }

  private updateSectionData(ref: string, progress: number, emit = true) {
    if (!ref || !this.sectionData.has(ref)) return;

    const sections = [...this.sectionData.values()];
    let currentRefSeen = false;

    sections.forEach((section) => {
      const entry = this.sectionData.get(section.reference) as SectionWithProgress;
      const isCurrentRef = section.reference === ref;

      if (isCurrentRef) {
        entry.progress = progress;
      } else if (currentRefSeen) {
        entry.progress = 0;
      } else {
        entry.progress = 100;
      }

      if (!currentRefSeen && isCurrentRef) {
        currentRefSeen = true;
      }
      this.sectionData.set(section.reference, entry);
    });

    if (emit) {
      sectionProgress$.next(this.sectionData);
    }
  }
}
