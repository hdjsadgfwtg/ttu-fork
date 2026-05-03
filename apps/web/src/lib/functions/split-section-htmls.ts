/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

export function splitSectionHtmls(elementHtml: string, document: Document): string[] {
  const container = document.createElement('div');
  container.innerHTML = elementHtml;
  const sections: string[] = [];
  for (const child of Array.from(container.children)) {
    sections.push((child as HTMLElement).outerHTML);
  }
  return sections;
}
