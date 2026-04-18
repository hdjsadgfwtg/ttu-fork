/**
 * @license BSD-3-Clause
 * Copyright (c) 2023, ッツ Reader Authors
 * All rights reserved.
 */

import { BehaviorSubject, Subject } from 'rxjs';

import type { Section } from '$lib/data/database/books-db/versions/v3/books-db-v3';

export const sectionList$ = new BehaviorSubject<Section[]>([]);
export const sectionProgress$ = new Subject<Map<string, SectionWithProgress>>();
export const nextChapter$ = new Subject<string>();
export const tocIsOpen$ = new Subject<boolean>();

// [hibiki] PR8a: 全局 current section state + "section 渲染完成" 信号。
// 原本这些 state 只存在于 book-reader-paginated.svelte 的组件作用域里
// （paginated: sectionIndex$ / sectionRenderComplete$；continuous: 无
// 对应概念），外部无法读取。hibiki 的跨章同步需要在 Flutter 侧用统一入口
// 调 window.__ttuGoToSection / __ttuCurrentSection，所以两种 reader 都把
// 自己的局部 state 向这两个全局 subject 转发一份。+page.svelte 在 onMount
// 里把 window API 接到它们上面。
export const currentSectionIndex$ = new BehaviorSubject<number>(-1);
export const sectionRenderCompleteGlobal$ = new Subject<number>();

export type SectionWithProgress = Section & {
  progress: number;
};

export function getChapterData(
  sectionData: SectionWithProgress[]
): [SectionWithProgress[], number, string] {
  const mainChapters = sectionData.filter((section) => !section.parentChapter);

  let currentSection = sectionData.find((section) => section.progress < 100);

  if (!currentSection) {
    currentSection = sectionData[sectionData.length - 1];
  }

  const referenceId = currentSection.parentChapter || currentSection.reference;
  const currentChapterIndex = mainChapters.findIndex(
    (section) => section.reference === referenceId
  );

  return [mainChapters, currentChapterIndex, referenceId];
}
