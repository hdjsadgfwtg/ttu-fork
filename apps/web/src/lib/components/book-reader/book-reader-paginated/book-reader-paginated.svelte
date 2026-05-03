<script lang="ts">
  import { browser } from '$app/environment';
  import {
    currentSectionIndex$,
    nextChapter$,
    sectionRenderCompleteGlobal$
  } from '$lib/components/book-reader/book-toc/book-toc';
  import HtmlRenderer from '$lib/components/html-renderer.svelte';
  import {
    setupLazyImages,
    processSectionHtml
  } from '$lib/functions/book-data-loader/format-book-data-html';
  import { BlurMode } from '$lib/data/blur-mode';
  import type { BooksDbBookmarkData } from '$lib/data/database/books-db/versions/books-db';
  import { SECTION_CHANGE } from '$lib/data/events';
  import { isStoredFont } from '$lib/data/fonts';
  import { FuriganaStyle } from '$lib/data/furigana-style';
  import { logger } from '$lib/data/logger';
  import {
    disableWheelNavigation$,
    firstDimensionMargin$,
    loadAllSections$,
    selectionToBookmarkEnabled$,
    skipKeyDownListener$,
    swipeThreshold$,
    userFonts$
  } from '$lib/data/store';
  import { sectionList$ } from '$lib/components/book-reader/book-toc/book-toc';
  import { clearRange, createRange, pulseElement } from '$lib/functions/range-util';
  import { iffBrowser } from '$lib/functions/rxjs/iff-browser';
  import { getExternalTargetElement, isMobile$ } from '$lib/functions/utils';
  import { faBookmark, faSpinner } from '@fortawesome/free-solid-svg-icons';
  import {
    BehaviorSubject,
    combineLatest,
    debounceTime,
    distinctUntilChanged,
    filter,
    fromEvent,
    map,
    skip,
    Subject,
    switchMap,
    take,
    takeUntil,
    throttleTime
  } from 'rxjs';
  import Fa from 'svelte-fa';
  import { swipe } from 'svelte-gestures';
  import type { BookmarkManager, PageManager } from '../types';
  import { BookmarkManagerPaginated } from './bookmark-manager-paginated';
  import { PageManagerPaginated } from './page-manager-paginated';
  import { SectionCharacterStatsCalculator } from './section-character-stats-calculator';
  import { createEventDispatcher, onDestroy, onMount } from 'svelte';

  export let htmlContent: string;

  export let sectionHtmls: string[] | undefined = undefined;

  export let blurMode: BlurMode = BlurMode.AFTER_TOC;

  export let width: number;

  export let height: number;

  export let verticalMode: boolean;

  export let fontFeatureSettings: string;

  export let verticalTextOrientation: string;

  export let prioritizeReaderStyles: boolean;

  export let enableTextJustification: boolean;

  export let enableTextWrapPretty: boolean;

  export let fontColor: string;

  export let backgroundColor: string;

  export let hintFuriganaFontColor: string;

  export let hintFuriganaShadowColor: string;

  export let fontFamilyGroupOne: string;

  export let fontFamilyGroupTwo: string;

  export let fontSize: number;

  export let lineHeight: number;

  export let textIndentation: number;

  export let textMarginValue: number;

  export let hideSpoilerImage: boolean;

  export let hideFurigana: boolean;

  export let furiganaStyle: FuriganaStyle;

  export let loadingState: boolean;

  export let bookmarkData: Promise<BooksDbBookmarkData | undefined>;

  export let pageManager: PageManager | undefined;

  export let bookmarkManager: BookmarkManager | undefined;

  export let exploredCharCount: number;

  export let bookCharCount: number;

  export let isBookmarkScreen = false;

  export let avoidPageBreak = true;

  export let pageColumns: number;

  export let firstDimensionMargin: number;

  export let secondDimensionMargin: number;

  export let autoBookmark = false;

  export let autoBookmarkTime: number;

  export let customReadingPointRange: Range | undefined;

  export let showCustomReadingPoint: boolean;

  const dispatch = createEventDispatcher<{
    bookmark: void;
    contentChange: HTMLElement;
    trackerPause: void;
  }>();

  let scrollEl: HTMLElement | undefined;

  let contentEl: HTMLElement | undefined;

  let calculator: SectionCharacterStatsCalculator | undefined;

  let sections: Element[] = [];

  let concretePageManager: PageManagerPaginated | undefined;

  let concreteBookmarkManager: BookmarkManagerPaginated | undefined;

  let scrollWhenReady: boolean;

  let allowDisplay = false;

  let displayedHtml = '';

  let skipFirstHtmlLoad = true;

  let previousIntendedCount = 0;

  let useExploredCharCount = false;

  let isResizing = false;

  let bookmarkTopAdjustment: string | undefined;

  let bookmarkLeftAdjustment: string | undefined;

  let bookmarkRightAdjustment: string | undefined;

  let fontLoadingAdded = false;

  let currentSectionId = '';

  const visitedSections = new Set<number>();

  let cachedSectionAccCharCounts: number[] | undefined;

  const lazyMode = !!sectionHtmls?.length && !loadAllSections$.getValue();

  if (lazyMode) {
    const bookSections = sectionList$.getValue();
    if (bookSections.length && bookSections.length === sectionHtmls!.length) {
      let acc = 0;
      cachedSectionAccCharCounts = bookSections.map((s) => {
        acc += s.charactersWeight;
        return acc;
      });
    }
  }

  const width$ = new Subject<number>();

  const height$ = new Subject<number>();

  const sectionIndex$ = new BehaviorSubject<number>(-1);

  const pageChange$ = new Subject<boolean>();

  const virtualScrollPos$ = new BehaviorSubject(0);

  const sectionRenderComplete$ = new Subject<number>();

  const sectionReady$ = new Subject<SectionCharacterStatsCalculator>();

  const currentSection$ = sectionIndex$.pipe(
    map((index) => {
      if (lazyMode && sectionHtmls?.[index]) {
        const processed = processSectionHtml(sectionHtmls[index], document, blurMode);
        console.log('[lazy-debug] currentSection$ lazy', {
          index,
          processedLen: processed.length,
          rawLen: sectionHtmls[index].length
        });
        if (processed) return processed;
      }
      const fallback = sections[index]?.innerHTML || '';
      console.log('[lazy-debug] currentSection$ fallback', {
        index,
        lazyMode,
        hasSectionHtml: !!sectionHtmls?.[index],
        fallbackLen: fallback.length
      });
      return fallback;
    })
  );

  const cssClassOverflowHidden = 'overflow-hidden';

  const gap = 40;

  const destroy$ = new Subject<void>();

  $: bookmarkData.then((data) => {
    useExploredCharCount = false;
    updateBookmarkScreen(data);
  });

  $: if (width) width$.next(width);

  $: if (height) height$.next(height);

  $: columnCount = verticalMode ? 1 : pageColumns || Math.ceil(width / 1000);

  $: {
    if (htmlContent || (lazyMode && sectionHtmls)) {
      scrollWhenReady = true;
    }
  }

  $: {
    if (browser) {
      if (lazyMode && sectionHtmls) {
        const bookSections = sectionList$.getValue();
        sections = sectionHtmls.map((_, i) => {
          const el = document.createElement('div');
          if (bookSections[i]?.reference) {
            el.id = bookSections[i].reference;
          }
          return el;
        });
      } else {
        const tempContainer = document.createElement('div');
        tempContainer.innerHTML = htmlContent;
        sections = Array.from(tempContainer.children);
      }
      sectionIndex$.next(0);
    }
  }

  $: {
    if (contentEl && scrollEl && sections) {
      concretePageManager = new PageManagerPaginated(
        contentEl,
        scrollEl,
        sections,
        sectionIndex$,
        virtualScrollPos$,
        width,
        height,
        gap,
        verticalMode,
        pageChange$,
        sectionRenderComplete$
      );
      pageManager = concretePageManager;
    }
  }

  $: {
    if (calculator && width && height) {
      const c = calculator;
      requestAnimationFrame(() => {
        onContentDisplayChange(c);
      });
    }
  }

  $: {
    if (calculator) {
      const sectionIndex = sectionIndex$.getValue();
      const section = sections[sectionIndex];

      currentSectionId = section?.id.startsWith('ttu-') ? section.id : '';

      sectionRenderComplete$.next(sectionIndex);
      sectionRenderCompleteGlobal$.next(sectionIndex);
    }
  }

  sectionIndex$.pipe(takeUntil(destroy$)).subscribe((i) => {
    currentSectionIndex$.next(i);
    preloadAdjacentSectionImages(i);
  });

  $: {
    if (calculator && concretePageManager) {
      concreteBookmarkManager = new BookmarkManagerPaginated(
        calculator,
        concretePageManager,
        sectionReady$,
        sectionIndex$,
        (c) => (previousIntendedCount = c)
      );
      bookmarkManager = concreteBookmarkManager;
    }
  }

  $: if (browser) {
    // because Yomitan popup creates overflow on vertical-rl
    document.body.classList.add(cssClassOverflowHidden);
  }

  $: updateAfterCustomReadingPointUpdate(customReadingPointRange);

  /** Experimental Code - May be removed any time without warning */
  onMount(() => document.addEventListener('ttu-action', handleAction, false));

  async function handleAction({ detail }: any) {
    if (!detail.type || !calculator || !concretePageManager) {
      return;
    }

    if (detail.type === 'cue') {
      const targetSection = getTargetSection(detail.selector);

      if (targetSection === -1) {
        return;
      }

      const currentSection = sectionIndex$.getValue();

      if (currentSection !== targetSection) {
        const waitForSection = new Promise<void>((resolve) => {
          sectionReady$.pipe(take(1)).subscribe(() => resolve());
        });

        sectionIndex$.next(targetSection);
        concretePageManager.scrollTo(0, false);

        await waitForSection;
      }

      const scrollPos = getTargetScrollPos(calculator, detail.selector);

      if (scrollPos < 0) {
        return;
      }

      concretePageManager.scrollTo(scrollPos, true);

      if (currentSection !== targetSection) {
        document.dispatchEvent(new CustomEvent(SECTION_CHANGE));
      }
    } else if (detail.type === 'pauseTracker') {
      const targetSection = getTargetSection(detail.selector);

      if (targetSection === -1) {
        return;
      }

      if (targetSection !== sectionIndex$.getValue()) {
        dispatch('trackerPause');
        return;
      }

      const scrollPos = getTargetScrollPos(calculator, detail.selector);

      if (scrollPos < 0) {
        return;
      }

      const currentScrollPos = calculator.getScrollPosByCharCount(
        calculator.calcExploredCharCount(customReadingPointRange)
      );

      if (scrollPos !== currentScrollPos) {
        dispatch('trackerPause');
      }
    }
  }

  function getTargetSection(selector: string) {
    if (lazyMode && sectionHtmls) {
      const cleanSelector = selector.startsWith('#') ? selector.slice(1) : selector;
      const index = sections.findIndex((s) => s.id === cleanSelector);
      if (index !== -1) return index;

      for (let i = 0; i < sectionHtmls.length; i++) {
        if (sectionHtmls[i].includes(`id="${cleanSelector}"`)) {
          return i;
        }
      }
      return -1;
    }

    let targetSection = -1;

    for (let index = 0, { length } = sections; index < length; index += 1) {
      const element = getExternalTargetElement(sections[index], selector);

      if (element) {
        targetSection = index;
        break;
      }
    }

    return targetSection;
  }

  function getTargetScrollPos(
    calculatorInstance: SectionCharacterStatsCalculator,
    selector: string
  ) {
    const targetElement = getExternalTargetElement(document, selector);
    const nodeRange = document.createRange();

    if (!targetElement) {
      return -1;
    }

    nodeRange.setStart(targetElement, 0);
    nodeRange.setEnd(targetElement, targetElement.childNodes.length);

    return calculatorInstance.getScrollPosByCharCount(
      calculatorInstance.calcExploredCharCount(nodeRange)
    );
  }
  /** Experimental Code - May be removed or changed any time without warning */

  const preloadedSections = new Set<number>();

  function preloadAdjacentSectionImages(currentIndex: number) {
    if (lazyMode) return;

    for (const idx of [currentIndex - 1, currentIndex + 1]) {
      if (idx < 0 || idx >= sections.length || preloadedSections.has(idx)) continue;
      preloadedSections.add(idx);

      const section = sections[idx];
      const imgs = section.querySelectorAll('img');
      imgs.forEach((img) => {
        if (img.src) {
          const preload = new Image();
          preload.src = img.src;
        }
      });

      const svgImages = section.querySelectorAll('image');
      svgImages.forEach((img) => {
        const href =
          img.getAttribute('href') || img.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
        if (href) {
          const preload = new Image();
          preload.src = href;
        }
      });
    }
  }

  onDestroy(() => {
    document.removeEventListener('ttu-action', handleAction, false);
    teardownLazyImages?.();
    teardownLazyImages = null;

    document.body.classList.remove(cssClassOverflowHidden);

    destroy$.next();
    destroy$.complete();
  });

  combineLatest([width$, height$])
    .pipe(
      skip(1),
      debounceTime(100),
      switchMap(() => sectionReady$.pipe(take(1))),
      takeUntil(destroy$)
    )
    .subscribe(() => {
      if (!calculator || !concretePageManager) return;

      concretePageManager.scrollTo(0, false);
      calculator.updateParagraphPos();

      const scrollPos = calculator.getScrollPosByCharCount(previousIntendedCount);

      if (scrollPos < 0) return;

      concretePageManager.scrollTo(scrollPos, false);
      isResizing = false;
    });

  pageChange$.pipe(takeUntil(destroy$)).subscribe((isUser) => {
    if (!calculator) return;

    if (!isResizing) {
      showCustomReadingPoint = false;

      pulseElement(customReadingPointRange?.endContainer?.parentElement, 'remove', 1);

      customReadingPointRange = undefined;
    }

    exploredCharCount = calculator.calcExploredCharCount(customReadingPointRange);

    // [hibiki] diagnostic: log every page change with char count
    console.log(
      JSON.stringify({
        messageType: 'hibiki_page_change',
        exploredCharCount,
        bookCharCount,
        isUser,
        virtualScrollPos: calculator ? (calculator as any).virtualScrollPos$?.getValue?.() : null
      })
    );

    if (isUser) {
      previousIntendedCount = exploredCharCount;

      if ($selectionToBookmarkEnabled$) {
        clearRange(window);
      }
    }

    bookmarkData.then((data) => {
      useExploredCharCount = isUser || !!customReadingPointRange;
      updateBookmarkScreen(data);
    });
  });

  if (autoBookmark) {
    pageChange$
      .pipe(debounceTime(autoBookmarkTime * 1000), takeUntil(destroy$))
      .subscribe((isUser) => {
        if (isUser) {
          dispatch('bookmark');
        }
      });
  }

  currentSection$.pipe(distinctUntilChanged(), takeUntil(destroy$)).subscribe(() => {
    const idx = sectionIndex$.getValue();
    if (!visitedSections.has(idx)) {
      allowDisplay = false;
    }
    if (scrollEl) {
      scrollEl.scrollTo({ left: 0, top: 0 });
    }
  });

  currentSection$.pipe(takeUntil(destroy$)).subscribe((html) => {
    const idx = sectionIndex$.getValue();
    if (visitedSections.has(idx)) {
      displayedHtml = html;
      return;
    }

    const nestAnimationFrame = (fn: () => void, count: number) => {
      if (count === 0) {
        fn();
        return;
      }
      requestAnimationFrame(() => nestAnimationFrame(fn, count - 1));
    };

    // 2x for loading screen to render
    nestAnimationFrame(() => {
      displayedHtml = html;
    }, 2);
  });

  iffBrowser(() => fromEvent<WheelEvent>(document.body, 'wheel', { passive: true }))
    .pipe(
      filter(() => !$disableWheelNavigation$ && !$skipKeyDownListener$),
      throttleTime(50),
      takeUntil(destroy$)
    )
    .subscribe((ev) => {
      let multiplier = (ev.deltaX < 0 ? -1 : 1) * (verticalMode ? -1 : 1);
      if (!ev.deltaX) {
        multiplier = ev.deltaY < 0 ? -1 : 1;
      }
      concretePageManager?.flipPage(multiplier as -1 | 1);
    });

  function updateAfterCustomReadingPointUpdate(updatedCustomReadingPosition: Range | undefined) {
    if (!calculator) {
      return;
    }

    exploredCharCount = calculator.calcExploredCharCount(updatedCustomReadingPosition);
    previousIntendedCount = exploredCharCount;

    updateSectionData(updatedCustomReadingPosition);
  }

  function updateSectionData(updatedCustomReadingRange: Range | undefined) {
    if (!concretePageManager || !calculator) {
      return;
    }

    concretePageManager.updateSectionDataByOffset(
      calculator.getOffsetToRange(updatedCustomReadingRange, columnCount)
    );
  }

  let teardownLazyImages: (() => void) | null = null;

  function onHtmlLoad() {
    console.log('[lazy-debug] onHtmlLoad', {
      skipFirstHtmlLoad,
      lazyMode,
      displayedHtmlLen: displayedHtml.length,
      scrollEl: !!scrollEl
    });
    if (skipFirstHtmlLoad) {
      skipFirstHtmlLoad = false;
      return;
    }
    if (!scrollEl) return;

    teardownLazyImages?.();
    teardownLazyImages = setupLazyImages(scrollEl);

    calculator = new SectionCharacterStatsCalculator(
      scrollEl,
      sections,
      virtualScrollPos$,
      () => width,
      () => height,
      () => gap,
      verticalMode,
      scrollEl,
      document,
      cachedSectionAccCharCounts
    );
    if (!cachedSectionAccCharCounts) {
      cachedSectionAccCharCounts = calculator.getSectionAccCharCounts();
    }
    exploredCharCount = 0;
    previousIntendedCount = 0;
    bookCharCount = calculator.charCount;

    let fontLoaded = false;
    const fontFamily = fontFamilyGroupOne || 'Noto Serif JP';
    const hasGenericFallback =
      /(^|,)\s*(serif|sans-serif|monospace|cursive|fantasy|system-ui)\s*$/i.test(fontFamily);

    try {
      fontLoaded = hasGenericFallback || document.fonts.check(`${fontSize}px ${fontFamily}`);
    } catch (error: any) {
      logger.error(`Error checking Font Load: ${error.message}`);
      fontLoaded = true;
    }

    if (fontLoaded || fontLoadingAdded) {
      triggerContentChange();
    } else if (!fontLoadingAdded) {
      fontLoadingAdded = true;

      const timeout = isStoredFont(fontFamilyGroupOne, $userFonts$) ? 10000 : 3000;
      const fontLoadTimer = setTimeout(() => {
        logger.error(`Error loading primary Font: ${fontFamily}`);
        triggerContentChange();
      }, timeout);

      document.fonts.addEventListener('loadingdone', () => {
        clearTimeout(fontLoadTimer);
        triggerContentChange();
      });
    }
  }

  function triggerContentChange() {
    if (!calculator || !scrollEl) return;

    calculator.updateCurrentSection(sectionIndex$.getValue());
    dispatch('contentChange', scrollEl);
  }

  function onContentDisplayChange(_calculator: SectionCharacterStatsCalculator) {
    _calculator.updateParagraphPos();
    exploredCharCount = _calculator.calcExploredCharCount(customReadingPointRange);
    visitedSections.add(sectionIndex$.getValue());
    sectionReady$.next(_calculator);

    // [hibiki] diagnostic: initial char count after section load
    console.log(
      JSON.stringify({
        messageType: 'hibiki_content_display',
        exploredCharCount,
        bookCharCount,
        sectionIndex: sectionIndex$.getValue(),
        hasInnerCalc: !!(_calculator as any).calculator,
        paragraphCount: (_calculator as any).calculator?.paragraphs?.length ?? -1
      })
    );

    if (scrollWhenReady) {
      scrollWhenReady = false;
      bookmarkData.then((data) => {
        if (!data || !bookmarkManager) return;
        exploredCharCount = data.exploredCharCount || 0;
        if (!(window as any).__hoshiManagesPosition) {
          bookmarkManager.scrollToBookmark(data);
        }
      });
    } else {
      bookmarkData.then(updateBookmarkScreen);
    }
    allowDisplay = true;
  }

  function updateBookmarkScreen(data: BooksDbBookmarkData | undefined) {
    const bookmarkCharCount = data?.exploredCharCount;
    if (!calculator || !bookmarkCharCount) return;

    const result = calculator.checkBookmarkOnScreen(bookmarkCharCount);

    if (scrollEl && result.isBookmarkScreen) {
      const dimentionAdjustment = Number(
        getComputedStyle(scrollEl)[verticalMode ? 'marginTop' : 'marginRight'].replace(/px$/, '')
      );

      if (!result.bookmarkPos) {
        setDefaultBookmarkPositions(dimentionAdjustment);
      } else if (verticalMode) {
        bookmarkTopAdjustment = dimentionAdjustment ? `${dimentionAdjustment}px` : '0.5rem';
        bookmarkLeftAdjustment = `${result.bookmarkPos.left}px`;
        bookmarkRightAdjustment = undefined;
      } else {
        bookmarkTopAdjustment = `${result.bookmarkPos.top}px`;
        bookmarkRightAdjustment = undefined;
        bookmarkLeftAdjustment =
          result.bookmarkPos.left > 0
            ? `calc(${result.bookmarkPos.left}px - ${$isMobile$ ? '15' : '20'}px)`
            : `calc(${Math.max($isMobile$ ? 15 : 20, dimentionAdjustment)}px)`;
      }
    } else {
      setDefaultBookmarkPositions(0);
    }

    if (result.isBookmarkScreen && data.exploredCharCount) {
      if (result.node && !useExploredCharCount && !result.isFirstNode) {
        updateSectionData(createRange(result.node));
      } else if (result.isFirstNode) {
        updateSectionData(undefined);
      }

      exploredCharCount = useExploredCharCount ? exploredCharCount : data.exploredCharCount;
      previousIntendedCount = exploredCharCount;
    }

    useExploredCharCount = true;
    isBookmarkScreen = result.isBookmarkScreen;
  }

  function setDefaultBookmarkPositions(dimensionAdjustment: number) {
    if (verticalMode) {
      bookmarkTopAdjustment = dimensionAdjustment ? `${dimensionAdjustment}px` : '0.5rem';
      bookmarkLeftAdjustment = $firstDimensionMargin$
        ? `${width - $firstDimensionMargin$}px`
        : undefined;
      bookmarkRightAdjustment = $firstDimensionMargin$ ? undefined : '0.75rem';
    } else {
      bookmarkTopAdjustment = $firstDimensionMargin$ ? `${$firstDimensionMargin$}px` : '0.5rem';
      bookmarkLeftAdjustment = dimensionAdjustment
        ? `calc(${dimensionAdjustment}px + 0.75rem)`
        : '0.75rem';
      bookmarkRightAdjustment = undefined;
    }
  }

  let lastSwipeTime = 0;

  function onSwipe(ev: CustomEvent<{ direction: 'top' | 'right' | 'left' | 'bottom' }>) {
    if (!concretePageManager || $skipKeyDownListener$) return;
    if (ev.detail.direction !== 'left' && ev.detail.direction !== 'right') return;
    const now = Date.now();
    if (now - lastSwipeTime < 300) return;
    lastSwipeTime = now;
    const swipeLeft = ev.detail.direction === 'left';
    const nextPage = verticalMode ? !swipeLeft : swipeLeft;
    concretePageManager.flipPage(nextPage ? 1 : -1);
  }

  function onKeydown(ev: KeyboardEvent) {
    if (
      !concretePageManager ||
      $skipKeyDownListener$ ||
      ev.altKey ||
      ev.ctrlKey ||
      ev.shiftKey ||
      ev.metaKey ||
      ev.repeat
    )
      return;
    switch (ev.code) {
      case 'ArrowLeft':
      case 'KeyA':
        concretePageManager[verticalMode ? 'nextPage' : 'prevPage']();
        break;
      case 'ArrowRight':
      case 'KeyD':
        concretePageManager[verticalMode ? 'prevPage' : 'nextPage']();
        break;
      case 'ArrowUp':
        concretePageManager.prevPage();
        break;
      case 'ArrowDown':
        concretePageManager.nextPage();
        break;
      default:
    }
  }

  nextChapter$.pipe(takeUntil(destroy$)).subscribe((chapterId) => {
    const nextSectionIndex = sections.findIndex(
      (section) => section.id === chapterId || section.querySelector(`[id="${chapterId}"]`)
    );

    if (nextSectionIndex > -1) {
      sectionIndex$.next(nextSectionIndex);
      concretePageManager?.scrollTo(0, true);
    }
  });
</script>

<div
  bind:this={scrollEl}
  style:color={fontColor}
  style:font-size="{fontSize}px"
  style:line-height={lineHeight}
  style:padding-top={(!verticalMode && firstDimensionMargin) ||
  (verticalMode && secondDimensionMargin)
    ? `${!verticalMode ? firstDimensionMargin : secondDimensionMargin}px`
    : undefined}
  style:padding-bottom={(!verticalMode && firstDimensionMargin) ||
  (verticalMode && secondDimensionMargin)
    ? `${!verticalMode ? firstDimensionMargin : secondDimensionMargin}px`
    : undefined}
  style:padding-left={(verticalMode && firstDimensionMargin) ||
  (!verticalMode && secondDimensionMargin)
    ? `${verticalMode ? firstDimensionMargin : secondDimensionMargin}px`
    : undefined}
  style:padding-right={(verticalMode && firstDimensionMargin) ||
  (!verticalMode && secondDimensionMargin)
    ? `${verticalMode ? firstDimensionMargin : secondDimensionMargin}px`
    : undefined}
  style:max-width={width ? `${width}px` : undefined}
  style:max-height={verticalMode && height ? `${height}px` : undefined}
  style:--font-family-serif={fontFamilyGroupOne}
  style:--font-family-sans-serif={fontFamilyGroupTwo}
  style:--book-content-hint-furigana-font-color={hintFuriganaFontColor}
  style:--book-content-hint-furigana-shadow-color={hintFuriganaShadowColor}
  style:--book-content-child-width="{width}px"
  style:--book-content-child-height="{height}px"
  style:--book-content-child-column-width={!verticalMode && columnCount === 1 ? `${width}px` : ''}
  style:--book-content-column-count={columnCount}
  style:--book-content-image-max-width="{verticalMode
    ? width
    : (width + gap) / columnCount - gap}px"
  style:--book-content-text-margin="{textMarginValue ?? 0}rem"
  style:--book-content-text-intendation="{textIndentation ?? 0}rem"
  style:font-feature-settings={fontFeatureSettings}
  style:text-orientation={verticalTextOrientation}
  class:book-content--avoid-page-break={avoidPageBreak}
  class:book-content--writing-vertical-rl={verticalMode}
  class:book-content--writing-horizontal-rl={!verticalMode}
  class:book-content--hide-furigana={hideFurigana}
  class:book-content--hide-spoiler-image={hideSpoilerImage}
  class:book-content--furigana-style-hide={furiganaStyle === FuriganaStyle.Hide}
  class:book-content--furigana-style-partial={furiganaStyle === FuriganaStyle.Partial}
  class:book-content--furigana-style-toggle={furiganaStyle === FuriganaStyle.Toggle}
  class:book-content--furigana-style-full={furiganaStyle === FuriganaStyle.Full}
  class:ttu-apply-important={prioritizeReaderStyles}
  class:ttu-apply-justification={enableTextJustification}
  class:ttu-text-wrap-pretty={enableTextWrapPretty}
  class="book-content m-auto"
  use:swipe={{ timeframe: 500, minSwipeDistance: $swipeThreshold$, touchAction: 'pan-y' }}
  on:swipe={onSwipe}
>
  <div class="book-content-container" id={currentSectionId || null} bind:this={contentEl}>
    <HtmlRenderer html={displayedHtml} on:load={onHtmlLoad} />
  </div>
</div>

{#if !allowDisplay}
  <div
    class="fixed inset-0 flex h-full w-full items-center justify-center text-7xl"
    style:color={fontColor}
    style:background-color={backgroundColor}
  >
    <Fa icon={faSpinner} spin />
  </div>
{/if}

{#if isBookmarkScreen}
  <div
    class="fixed h-3 w-3 text-base opacity-25 sm:text-xl"
    style:color={fontColor}
    style:top={bookmarkTopAdjustment}
    style:left={bookmarkLeftAdjustment}
    style:right={bookmarkRightAdjustment}
  >
    <Fa icon={faBookmark} />
  </div>
{/if}

<svelte:window on:keydown={onKeydown} on:resize={() => (isResizing = true)} />

<style lang="scss">
  @import '../styles';

  .book-content {
    overflow: hidden;
    width: var(--book-content-child-width, 95vh);
  }

  .book-content-container {
    column-count: var(--book-content-column-count, 1);
    column-width: var(
      --book-content-child-column-width,
      auto
    ); // required for WebKit + column-count 1
    column-gap: 40px;
    column-fill: auto;
    height: var(--book-content-child-height, 95vh);

    :global(.ttu-illustration-container) {
      max-width: var(--book-content-image-max-width, 95vh) !important;
      max-height: var(--book-content-child-height, 95vh) !important;
    }
  }

  .book-content {
    :global(svg),
    :global(img) {
      max-width: var(--book-content-image-max-width, 100vw);
      max-height: var(--book-content-child-height, 100vh);
    }

    &.book-content--avoid-page-break {
      :global(p) {
        break-inside: avoid;
      }
    }

    :global(.ttu-img-container) {
      // Needed for Blink rendering engine
      break-inside: avoid;
    }
  }

  .book-content--writing-vertical-rl {
    .book-content-container {
      column-width: var(--book-content-child-height, 100vh);
      width: 100%;
      height: auto;
    }

    :global(.book-content-container > *:not(.ttu-book-html-wrapper) > *:has(ruby):has(rt)),
    :global(
      .book-content-container
        > div.ttu-book-html-wrapper
        > div.ttu-book-body-wrapper
        > *
        > *:has(ruby):has(rt)
    ) {
      padding-right: 10px !important;
    }
  }

  .book-content--writing-horizontal-rl {
    :global(.book-content-container > *:not(.ttu-book-html-wrapper) > *:has(ruby):has(rt)),
    :global(
      .book-content-container
        > div.ttu-book-html-wrapper
        > div.ttu-book-body-wrapper
        > *
        > *:has(ruby):has(rt)
    ) {
      padding-top: 10px !important;
    }
  }
</style>
