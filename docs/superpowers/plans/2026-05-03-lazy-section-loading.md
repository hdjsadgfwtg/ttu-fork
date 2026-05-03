# EPUB 按需加载章节 (Lazy Section Loading) — Phase 1: Paginated

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** EPUB 导入时将 HTML 按 section 切分为 `string[]` 存储，Paginated 模式按需加载当前章节 HTML，避免全量 DOM 解析。支持配置回退全量加载模式。导入时计算文件级 hash 跳过重复解析。

**Architecture:**

- 导入阶段：`generateEpubHtml` 在全部后处理（clearAllBadImageRef / fixXHtmlHref / flattenAnchorHref）完成后，从 `result.children` 提取 `sectionHtmls: string[]`。同时用文件级 hash（size+name+lastModified）在解析前快速判断是否需要重新导入。
- 存储：DB schema v7 新增 `sectionHtmls` 和 `contentHash` 字段。`elementHtml` 保留用于向后兼容和全量模式。
- 渲染（Paginated only）：`formatBookDataHtml` 在按需模式下**不处理 `elementHtml`**，只逐个处理当前 section 的 HTML。字符统计从 `sections` metadata 预计算 `sectionAccCharCounts`，不依赖 DOM。
- **Continuous 模式不改**（Phase 2 单独做），走原有全量路径。

**Scope: Phase 1 只改 Paginated 模式。Continuous 模式保持原样。**

**Tech Stack:** SvelteKit, TypeScript, RxJS, IndexedDB (idb library), Web Crypto API

---

## 文件结构

| 操作 | 文件路径                                                                                     | 职责                                             |
| ---- | -------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 新建 | `apps/web/src/lib/data/database/books-db/versions/v7/books-db-v7.ts`                         | V7 schema：新增 `sectionHtmls`, `contentHash`    |
| 修改 | `apps/web/src/lib/data/database/books-db/versions/books-db.ts`                               | 类型导出切到 V7                                  |
| 修改 | `apps/web/src/lib/data/database/books-db/factory.ts`                                         | DB 版本升 7                                      |
| 修改 | `apps/web/src/lib/data/database/books-db/database.service.ts`                                | 新增 `putData` + hash 校验                       |
| 修改 | `apps/web/src/lib/functions/file-loaders/epub/generate-epub-html.ts`                         | 后处理完成后从 result.children 提取 sectionHtmls |
| 修改 | `apps/web/src/lib/functions/file-loaders/epub/load-epub.ts`                                  | 传递 sectionHtmls + 文件级 hash                  |
| 新建 | `apps/web/src/lib/functions/content-hash.ts`                                                 | 文件级 hash 计算                                 |
| 新建 | `apps/web/src/lib/functions/split-section-htmls.ts`                                          | 从 elementHtml 切分 string[]（迁移用）           |
| 修改 | `apps/web/src/lib/data/store.ts`                                                             | 新增 `loadAllSections$`                          |
| 修改 | `apps/web/src/lib/functions/book-data-loader/format-book-data-html.ts`                       | 按需模式：跳过 elementHtml，按 section 处理      |
| 修改 | `apps/web/src/lib/functions/book-data-loader/load-book-data.ts`                              | 传递 sectionHtmls                                |
| 修改 | `apps/web/src/lib/components/book-reader/book-reader.svelte`                                 | 传递 sectionHtmls prop                           |
| 修改 | `apps/web/src/lib/components/book-reader/book-reader-paginated/book-reader-paginated.svelte` | 按需取 section HTML + metadata 驱动字符统计      |
| 修改 | `apps/web/src/routes/b/+page.svelte`                                                         | 传新 props + lazy migration                      |
| 修改 | `apps/web/src/lib/data/storage/handler/base-handler.ts`                                      | 序列化新字段                                     |

---

## Task 1: 文件级 Hash 工具

**Files:**

- Create: `apps/web/src/lib/functions/content-hash.ts`

- [ ] **Step 1: 实现文件级 hash**

用文件的 name + size + lastModified 生成快速 hash。这个 hash 在 EPUB 解析**之前**就能算出来，可以跳过整个解析流程。

```typescript
export async function computeFileHash(file: File): Promise<string> {
  const raw = `${file.name}|${file.size}|${file.lastModified}`;
  const encoder = new TextEncoder();
  const data = encoder.encode(raw);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}
```

- [ ] **Step 2: Commit**

```bash
git add apps/web/src/lib/functions/content-hash.ts
git commit -m "feat: add file-level hash for import deduplication"
```

---

## Task 2: elementHtml 字符串切分工具（迁移用）

**Files:**

- Create: `apps/web/src/lib/functions/split-section-htmls.ts`

- [ ] **Step 1: 实现 splitSectionHtmls**

用 DOM 解析从 `elementHtml` 切分出 `string[]`。此函数仅用于老数据迁移（一次性），不在热路径上。

```typescript
export function splitSectionHtmls(elementHtml: string, document: Document): string[] {
  const container = document.createElement('div');
  container.innerHTML = elementHtml;
  const sections: string[] = [];
  for (const child of Array.from(container.children)) {
    sections.push((child as HTMLElement).outerHTML);
  }
  return sections;
}
```

- [ ] **Step 2: Commit**

```bash
git add apps/web/src/lib/functions/split-section-htmls.ts
git commit -m "feat: add splitSectionHtmls for legacy data migration"
```

---

## Task 3: DB Schema V7

**Files:**

- Create: `apps/web/src/lib/data/database/books-db/versions/v7/books-db-v7.ts`
- Modify: `apps/web/src/lib/data/database/books-db/versions/books-db.ts`

- [ ] **Step 1: 创建 V7 schema**

从 v6 完整复制，在 BookData 中新增两个 optional 字段：

```typescript
// apps/web/src/lib/data/database/books-db/versions/v7/books-db-v7.ts
// 完整复制 v6，以下是 BookData 中的变更部分：

interface BooksDbV7BookData {
  id: number;
  title: string;
  language?: string;
  styleSheet: string;
  elementHtml: string; // 保留：向后兼容 + 全量模式 + continuous 模式
  sectionHtmls?: string[]; // 新增：按 section 切分的 HTML
  contentHash?: string; // 新增：文件级 hash
  blobs: Record<string, Blob>;
  coverImage?: string | Blob;
  hasThumb: boolean;
  characters: number;
  sections?: Section[];
  lastBookModified: number;
  lastBookOpen: number;
  storageSource?: string;
  htmlBackup?: string;
}

// Section 接口不变，原样保留
// 其余所有接口（Bookmark, StorageSource, Statistic 等）和 DBSchema 定义原样保留
// 只有 data store 的 value 类型改为 BooksDbV7BookData
```

- [ ] **Step 2: 更新类型导出**

```typescript
// apps/web/src/lib/data/database/books-db/versions/books-db.ts
import type BooksDbV7 from '$lib/data/database/books-db/versions/v7/books-db-v7';

type BooksDb = BooksDbV7;

export type BooksDbBookData = BooksDb['data']['value'];
// ... 其余 export 保持不变 ...
export const currentDbVersion = 7;

export default BooksDb;
```

- [ ] **Step 3: Commit**

```bash
git add apps/web/src/lib/data/database/books-db/versions/v7/
git add apps/web/src/lib/data/database/books-db/versions/books-db.ts
git commit -m "feat: DB schema v7 with sectionHtmls and contentHash"
```

---

## Task 4: DB 迁移 + putData + hash 校验

**Files:**

- Modify: `apps/web/src/lib/data/database/books-db/factory.ts`
- Modify: `apps/web/src/lib/data/database/books-db/database.service.ts`

- [ ] **Step 1: factory.ts 升级到 v7**

```typescript
// factory.ts: 版本号改为 7
export function createBooksDb(name = 'books') {
  return openDB<BooksDb>(name, 7, {
    async upgrade(oldDb, oldVersion, newVersion, transaction) {
      switch (oldVersion) {
        // case 0 ~ 5: 全部保持不变
        case 6: {
          // v6→v7: 纯字段级变更，IndexedDB 不校验字段
          // sectionHtmls / contentHash 在首次打开书时 lazy 填充
          break;
        }
      }
    }
  });
}
```

- [ ] **Step 2: database.service.ts 新增 putData 方法**

```typescript
async putData(data: BooksDbBookData): Promise<void> {
  const db = await this.db;
  await db.put('data', data);
}
```

- [ ] **Step 3: upsertData 中添加文件级 hash 校验**

在 `upsertData` 方法中，如果同名书已存在且 `contentHash` 匹配，跳过内容写入：

```typescript
// upsertData 中，oldData 存在时：
if (oldData) {
  if (data.contentHash && oldData.contentHash === data.contentHash) {
    // hash 匹配：跳过内容更新，只更新时间戳
    bookData = {
      ...oldData,
      lastBookModified: data.lastBookModified || oldData.lastBookModified,
      lastBookOpen: data.lastBookOpen || oldData.lastBookOpen
    };
  } else {
    // hash 不匹配或无 hash：全量更新（原有逻辑）
    bookData = {
      ...data,
      id: oldData.id,
      lastBookOpen: skipTimestampFallback
        ? data.lastBookOpen
        : data.lastBookOpen || oldData.lastBookOpen,
      lastBookModified: skipTimestampFallback
        ? data.lastBookModified
        : data.lastBookModified || oldData.lastBookModified
    };
  }
  dataId = await store.put(bookData);
}
```

注意：hash 校验发生在 DB 写入层，但真正的性能节省在调用方——如果 hash 匹配，调用方应该跳过 EPUB 解析。见 Task 5 Step 3。

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/lib/data/database/books-db/factory.ts
git add apps/web/src/lib/data/database/books-db/database.service.ts
git commit -m "feat: DB v7 migration, putData, hash-based import dedup"
```

---

## Task 5: EPUB 导入——sectionHtmls 生成 + 文件 hash

**Files:**

- Modify: `apps/web/src/lib/functions/file-loaders/epub/generate-epub-html.ts`
- Modify: `apps/web/src/lib/functions/file-loaders/epub/load-epub.ts`

- [ ] **Step 1: generateEpubHtml 在后处理完成后提取 sectionHtmls**

关键：`clearAllBadImageRef`、`fixXHtmlHref`、`flattenAnchorHref` 作用于整个 `result` element。sectionHtmls 必须在这些修正之后从 `result.children` 提取，保证与 `elementHtml` 内容一致。

```typescript
// generate-epub-html.ts，在 return 之前（约 line 307-315）：

clearAllBadImageRef(result);
fixXHtmlHref(result);
flattenAnchorHref(result);

// 后处理完成后，从 result.children 提取每个 section 的 outerHTML
const sectionHtmls: string[] = [];
for (const child of Array.from(result.children)) {
  sectionHtmls.push((child as HTMLElement).outerHTML);
}

return {
  element: result,
  characters: currentCharCount,
  sections: sectionData.filter((item: Section) => item.reference.startsWith(prependValue)),
  sectionHtmls
};
```

不要在 `itemRefs.forEach` 循环内推入 sectionHtmls——那时候后处理还没跑。

- [ ] **Step 2: 更新 generateEpubHtml 的返回类型**

在函数签名或调用方确认返回类型包含 `sectionHtmls: string[]`。由于函数是隐式返回类型，TypeScript 会自动推导。

- [ ] **Step 3: load-epub.ts 添加文件 hash + sectionHtmls 传递**

```typescript
// load-epub.ts
import { computeFileHash } from '$lib/functions/content-hash';

export default async function loadEpub(
  file: File,
  document: Document,
  lastBookModified: number
): Promise<LoadData> {
  const contentHash = await computeFileHash(file);

  const { contents, result: data, contentsDirectory } = await extractEpub(file);
  const result = generateEpubHtml(data, contents, document, contentsDirectory);

  // ... metadata 处理不变 ...

  return {
    ...displayData,
    elementHtml: result.element.innerHTML,
    sectionHtmls: result.sectionHtmls,
    contentHash,
    blobs: blobData,
    coverImage,
    characters: result.characters,
    sections: result.sections,
    lastBookModified,
    lastBookOpen: 0
  };
}
```

注意：文件级 hash 在 EPUB 解析之前就算好了。要真正跳过解析，需要在调用 `loadEpub` 的地方先查 DB 比对 hash——这属于 Task 9 的优化。当前 Task 只确保 hash 被计算和存储。

- [ ] **Step 4: 运行 analyze**

```bash
cd d:\ttu-fork && npx svelte-check --tsconfig ./apps/web/tsconfig.json
```

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/functions/file-loaders/epub/generate-epub-html.ts
git add apps/web/src/lib/functions/file-loaders/epub/load-epub.ts
git commit -m "feat: generate sectionHtmls after post-processing, add file hash"
```

---

## Task 6: loadAllSections 配置项

**Files:**

- Modify: `apps/web/src/lib/data/store.ts`

- [ ] **Step 1: 添加配置**

在 `avoidPageBreak$`（line 164）附近添加：

```typescript
export const loadAllSections$ = writableBooleanLocalStorageSubject()('loadAllSections', false);
```

默认 `false`（按需加载）。`true` 回退全量模式。

- [ ] **Step 2: Commit**

```bash
git add apps/web/src/lib/data/store.ts
git commit -m "feat: add loadAllSections setting (default: lazy)"
```

---

## Task 7: formatBookDataHtml 按需模式跳过全量解析

**Files:**

- Modify: `apps/web/src/lib/functions/book-data-loader/format-book-data-html.ts`
- Modify: `apps/web/src/lib/functions/book-data-loader/load-book-data.ts`

- [ ] **Step 1: 修改 formatBookDataHtml**

核心改变：按需模式下**不处理 `elementHtml`**。只在全量模式或 continuous 模式时走原有路径。

```typescript
// format-book-data-html.ts

export interface FormattedBookHtml {
  htmlContent: string; // 全量 HTML（全量模式/continuous 用）
  sectionHtmls: string[] | undefined; // 按 section 的 HTML（按需模式 paginated 用）
}

export default function formatBookDataHtml(
  bookData: BooksDbBookData,
  document: Document,
  isPaginated: boolean,
  blurMode: BlurMode
): Observable<FormattedBookHtml> {
  const lazyMode = isPaginated && !!bookData.sectionHtmls?.length && !loadAllSections$.getValue();

  if (lazyMode) {
    // 按需模式：不解析 elementHtml，只准备 blob 映射
    // sectionHtmls 的 DOM 处理延迟到 reader 按需取用时
    return prepareBookBlobsOnly(bookData, isPaginated).pipe(
      map(() => ({
        htmlContent: '', // paginated 按需模式不需要全量 HTML
        sectionHtmls: bookData.sectionHtmls!
      }))
    );
  }

  // 全量模式：走原有路径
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
```

需要新增 `prepareBookBlobsOnly`：只注册 blob 映射到 `pendingBlobs`，不 emit `elementHtml`。从现有 `prepareBookBlobs` 提取：

```typescript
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

    const galleryPictures = blobKeys.map((key) => ({
      url: buildDummyBookImage(key),
      unspoilered: !isPaginated
    }));
    readerImageGalleryPictures$.next(galleryPictures);

    subscriber.next();
    subscriber.complete();

    return () => {
      activeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
      activeObjectUrls.clear();
      pendingBlobs.clear();
      lazyObserver?.disconnect();
      lazyObserver = null;
    };
  });
}
```

- [ ] **Step 2: 新增 processSectionHtml 函数（给 reader 按需调用）**

reader 在切换 section 时需要对单个 section HTML 做 DOM 处理（deferImageSources 等）。导出一个公共函数：

```typescript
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

  return element.innerHTML;
}
```

- [ ] **Step 3: 修改 load-book-data.ts**

```typescript
// load-book-data.ts
export default function loadBookData(
  bookData: BooksDbBookData,
  parentSelector: string,
  document: Document,
  isPaginated: boolean,
  blurMode: BlurMode
) {
  return formatBookDataHtml(bookData, document, isPaginated, blurMode).pipe(
    map((formatted) => ({
      htmlContent: formatted.htmlContent,
      sectionHtmls: formatted.sectionHtmls,
      styleSheet: formatStyleSheet(bookData, parentSelector)
    }))
  );
}
```

- [ ] **Step 4: 运行 analyze**

```bash
cd d:\ttu-fork && npx svelte-check --tsconfig ./apps/web/tsconfig.json
```

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/functions/book-data-loader/format-book-data-html.ts
git add apps/web/src/lib/functions/book-data-loader/load-book-data.ts
git commit -m "feat: lazy mode skips full elementHtml parsing, processes sections on demand"
```

---

## Task 8: Paginated Reader 按需加载

**Files:**

- Modify: `apps/web/src/lib/components/book-reader/book-reader.svelte`
- Modify: `apps/web/src/lib/components/book-reader/book-reader-paginated/book-reader-paginated.svelte`
- Modify: `apps/web/src/routes/b/+page.svelte`

这是最复杂的 Task。当前 paginated reader 的 `sections: Element[]` 在 4 个地方被使用：

| 位置     | 用法                                                             | 按需模式替代方案                                                            |
| -------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------- |
| line 184 | `sections[index]?.innerHTML` → currentSection$                   | 直接用 `sectionHtmls[index]`，经 `processSectionHtml` 处理                  |
| line 249 | `sections[sectionIndex].id` → currentSectionId                   | 从 sectionHtmls 正则提取 id，或从 sections metadata 的 `reference` 字段获取 |
| line 353 | `getExternalTargetElement(sections[index], selector)` → TOC 跳转 | 改为按 `reference` 匹配 section index，不需要 DOM 查询                      |
| line 392 | `sections[idx].querySelectorAll('img')` → 图片预加载             | 在 section 被解析渲染后再预加载（当前 section ±1），用 `contentEl` 上的 DOM |

- [ ] **Step 1: 传递 sectionHtmls + blurMode + bookSections prop**

```typescript
// +page.svelte: 传递到 BookReader
// sectionHtmls={$bookData$.sectionHtmls}
// blurMode={$hideSpoilerImageMode$}
// bookSections={rawBookData.sections}

// book-reader.svelte: 新增 export props，传给 paginated
export let sectionHtmls: string[] | undefined = undefined;
export let blurMode: BlurMode = BlurMode.AFTER_TOC;
export let bookSections: Section[] | undefined = undefined;
// 传递给 <BookReaderPaginated {sectionHtmls} {blurMode} {bookSections} />

// book-reader-paginated.svelte: 新增 export props
export let sectionHtmls: string[] | undefined = undefined;
export let blurMode: BlurMode = BlurMode.AFTER_TOC;
export let bookSections: Section[] | undefined = undefined;
```

- [ ] **Step 2: 从 sections metadata 预计算 cachedSectionAccCharCounts**

当前 `SectionCharacterStatsCalculator` 首次从 DOM 遍历所有 sections 算字符数（line 39-48），但如果传入 `cachedSectionAccCharCounts` 就跳过 DOM 计算（line 35-38）。

在按需模式下，从 `bookSections` metadata 预计算：

```typescript
// book-reader-paginated.svelte 中新增：
import { loadAllSections$ } from '$lib/data/store';
import { processSectionHtml } from '$lib/functions/book-data-loader/format-book-data-html';

const lazyMode = !!sectionHtmls?.length && !loadAllSections$.getValue();

function computeAccCharCountsFromMetadata(bookSections: Section[]): number[] {
  let acc = 0;
  // bookSections 包含所有 section（含 parentChapter 的子 section）
  // sectionAccCharCounts 的长度应等于 sectionHtmls.length
  // 每个 section 的字符数是 charactersWeight
  return bookSections.map((s) => {
    acc += s.charactersWeight;
    return acc;
  });
}

if (lazyMode && bookSections?.length) {
  cachedSectionAccCharCounts = computeAccCharCountsFromMetadata(bookSections);
}
```

注意：需要确认 `bookSections` 数组的长度等于 `sectionHtmls` 的长度（即等于 spine items 数量）。两者都从 `generateEpubHtml` 的 `itemRefs.forEach` 生成，应该一一对应。如果 sectionData 过滤了 `startsWith(prependValue)` 导致长度不一致，需要调整。

- [ ] **Step 3: 修改 section 初始化逻辑（line 209-216）**

```typescript
// 原有逻辑：
// const tempContainer = document.createElement('div');
// tempContainer.innerHTML = htmlContent;
// sections = Array.from(tempContainer.children);

if (lazyMode && sectionHtmls) {
  // 按需模式：不做全量 DOM 解析
  // 创建轻量 sections 数组，只含 id（从 metadata reference 获取）
  sections = sectionHtmls.map((_, i) => {
    const el = document.createElement('div');
    if (bookSections?.[i]?.reference) {
      el.id = bookSections[i].reference;
    }
    return el;
  });
  sectionIndex$.next(0);
} else {
  // 全量模式：保持原有逻辑
  const tempContainer = document.createElement('div');
  tempContainer.innerHTML = htmlContent;
  sections = Array.from(tempContainer.children);
  sectionIndex$.next(0);
}
```

- [ ] **Step 4: 修改 currentSection$ observable**

```typescript
// 原来 (line 184):
// const currentSection$ = sectionIndex$.pipe(map((index) => sections[index]?.innerHTML || ''));

const currentSection$ = sectionIndex$.pipe(
  map((index) => {
    if (lazyMode && sectionHtmls?.[index]) {
      // 按需：从 sectionHtmls 取，经 processSectionHtml 做 DOM 处理
      return processSectionHtml(sectionHtmls[index], document, blurMode);
    }
    return sections[index]?.innerHTML || '';
  })
);
```

- [ ] **Step 5: 修改 currentSectionId 获取（line 249-251）**

```typescript
// 原来：
// const section = sections[sectionIndex];
// currentSectionId = section?.id.startsWith('ttu-') ? section.id : '';

// 按需模式下 sections[i].id 已经在 Step 3 中从 bookSections[i].reference 设置
// 所以这段代码不需要改——占位 element 已经有正确的 id
```

- [ ] **Step 6: 修改 TOC 跳转的 getTargetSection（line 350-363）**

当前逻辑对每个 sections[index] 调用 `getExternalTargetElement(sections[index], selector)` 做 DOM 查询。按需模式下占位 sections 没有内部 DOM。

改为优先按 id/reference 匹配：

```typescript
function getTargetSection(selector: string) {
  if (lazyMode && sectionHtmls) {
    // 按需模式：按 section reference 匹配
    // selector 通常是 '#ttu-xxx' 或包含 fragment 的选择器
    const cleanSelector = selector.startsWith('#') ? selector.slice(1) : selector;
    const index = sections.findIndex((s) => s.id === cleanSelector);
    if (index !== -1) return index;

    // 如果 id 直接匹配不上，在 sectionHtmls 字符串中搜索
    // （处理 selector 包含子元素 id 的情况）
    for (let i = 0; i < sectionHtmls.length; i++) {
      if (sectionHtmls[i].includes(`id="${cleanSelector}"`)) {
        return i;
      }
    }
    return -1;
  }

  // 全量模式：原有逻辑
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
```

- [ ] **Step 7: 修改图片预加载（line 387-411）**

按需模式下邻近 section 未被解析成 DOM，不能 querySelectorAll。改为在 section 被渲染到 `contentEl` 后预加载当前 section 的图片，通过 `setupLazyImages` 已有的 IntersectionObserver 机制处理。

```typescript
function preloadAdjacentSectionImages(currentIndex: number) {
  if (lazyMode) {
    // 按需模式：图片由 setupLazyImages 的 IntersectionObserver 处理
    // 当前 section 的图片在 onHtmlLoad 时已经 setup
    // 邻近 section 的图片等它们被渲染时自然加载
    return;
  }

  // 全量模式：原有逻辑不变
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
```

- [ ] **Step 8: 运行 analyze**

```bash
cd d:\ttu-fork && npx svelte-check --tsconfig ./apps/web/tsconfig.json
```

- [ ] **Step 9: Commit**

```bash
git add apps/web/src/routes/b/+page.svelte
git add apps/web/src/lib/components/book-reader/book-reader.svelte
git add apps/web/src/lib/components/book-reader/book-reader-paginated/book-reader-paginated.svelte
git commit -m "feat: paginated reader lazy section loading from sectionHtmls"
```

---

## Task 9: 老数据 Lazy Migration

**Files:**

- Modify: `apps/web/src/routes/b/+page.svelte`

- [ ] **Step 1: 打开书时检查并迁移**

在 `+page.svelte` 的 `rawBookData$` 加载逻辑中：

```typescript
if (bookData && !bookData.sectionHtmls && bookData.elementHtml) {
  const { splitSectionHtmls } = await import('$lib/functions/split-section-htmls');
  bookData.sectionHtmls = splitSectionHtmls(bookData.elementHtml, document);

  // 回写 DB（异步，不阻塞渲染）
  database
    .putData(bookData)
    .catch((err: Error) => console.warn('sectionHtmls migration failed:', err));
}
```

不计算 contentHash——老数据没有原始 File 对象，无法算文件级 hash。contentHash 只在新导入时填充。

- [ ] **Step 2: 运行 analyze**

```bash
cd d:\ttu-fork && npx svelte-check --tsconfig ./apps/web/tsconfig.json
```

- [ ] **Step 3: Commit**

```bash
git add apps/web/src/routes/b/+page.svelte
git commit -m "feat: lazy migration of old books to sectionHtmls on open"
```

---

## Task 10: 导入前 hash 快速跳过

**Files:**

- Modify: 调用 `loadEpub` 的地方（需要确认具体文件）

- [ ] **Step 1: 定位调用 loadEpub 的代码**

搜索 `loadEpub` 被调用的位置。在调用前先计算文件 hash，查 DB 中同名书的 contentHash，如果匹配则跳过整个 EPUB 解析流程。

```typescript
const fileHash = await computeFileHash(file);

// 查 DB 中是否已有同名且 hash 匹配的书
const existingBook = await database.getDataByTitle(file.name);
if (existingBook?.contentHash === fileHash) {
  // 内容未变，只更新打开时间
  existingBook.lastBookOpen = Date.now();
  await database.putData(existingBook);
  return existingBook;
}

// hash 不匹配或新书：走完整导入流程
const loadData = await loadEpub(file, document, file.lastModified);
```

这才是真正省导入性能的地方——EPUB 解压和 HTML 生成全部跳过。

- [ ] **Step 2: 运行 analyze**

```bash
cd d:\ttu-fork && npx svelte-check --tsconfig ./apps/web/tsconfig.json
```

- [ ] **Step 3: Commit**

```bash
git add <具体文件>
git commit -m "feat: skip EPUB parsing when file hash matches existing book"
```

---

## Task 11: 云同步/外部存储兼容

**Files:**

- Modify: `apps/web/src/lib/data/storage/handler/base-handler.ts`

- [ ] **Step 1: 序列化字段列表添加新字段**

```typescript
// base-handler.ts line 379 附近：
// 原来：
> = ['title', 'styleSheet', 'elementHtml', 'htmlBackup', 'sections'];

// 改为：
> = ['title', 'styleSheet', 'elementHtml', 'htmlBackup', 'sections', 'sectionHtmls', 'contentHash'];
```

- [ ] **Step 2: bookObject 模板添加默认值**

```typescript
// base-handler.ts line 519 附近：
const bookObject: Omit<BooksDbBookData, 'id'> = {
  title: '',
  styleSheet: '',
  elementHtml: '',
  sectionHtmls: undefined,
  contentHash: undefined,
  blobs: {} as Record<string, Blob>
  // ... 其余不变
};
```

- [ ] **Step 3: 运行 analyze**

```bash
cd d:\ttu-fork && npx svelte-check --tsconfig ./apps/web/tsconfig.json
```

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/lib/data/storage/handler/base-handler.ts
git commit -m "feat: include sectionHtmls and contentHash in storage serialization"
```

---

## Task 12: 编译验证

- [ ] **Step 1: 完整编译**

```bash
cd d:\ttu-fork && npm run build
```

- [ ] **Step 2: 修复所有编译错误**

- [ ] **Step 3: Commit 修复**

```bash
git add -A
git commit -m "fix: resolve build errors for lazy section loading"
```

---

## 风险清单

| 风险                                                  | 严重性 | 缓解措施                                                                                                                                                |
| ----------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| sectionHtmls 长度与 bookSections 不一致               | 高     | generateEpubHtml 中两者都从 itemRefs 生成，但 sectionData 有 `filter(startsWith(prependValue))`。需确认 sectionHtmls 不做此过滤——它对应所有 spine items |
| `processSectionHtml` 每次切 section 都做一次 DOM 解析 | 中     | 只解析单个 section（几 KB），比全量快 100x。如果仍嫌慢可缓存处理结果                                                                                    |
| TOC 跳转中 selector 包含子元素 id                     | 中     | 字符串搜索 `sectionHtmls[i].includes(id)` 作为 fallback                                                                                                 |
| 书签恢复需要目标 section 已加载                       | 低     | paginated 模式只需当前 section，在 `sectionIndex$.next(targetIndex)` 时自然触发加载                                                                     |
| Continuous 模式在按需模式下无 htmlContent             | 低     | Phase 1 明确只改 paginated。全量模式和 continuous 模式走原路径，`htmlContent` 正常填充                                                                  |

---

## 不做的事（Phase 2）

1. **Continuous 模式渐进加载** — 需要处理滚动位置补偿、占位高度估算、书签恢复。单独做。
2. **IndexedDB 独立 object store** — 当前 `sectionHtmls: string[]` 在同一条记录里，不做 I/O 级别的按需读取。日语小说几 MB 够用。
3. **设置 UI 的 toggle** — `loadAllSections$` 目前只通过 localStorage 或 `__ttuReaderSettings` API 设置，不加 UI。等 Phase 1 稳定后再加。
