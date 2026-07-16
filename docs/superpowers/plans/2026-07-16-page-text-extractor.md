# page-text-extractor 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** URL을 붙여넣으면 해당 페이지의 본문 텍스트를 추출해 서식 있는 블록으로 보여주는 Cloudflare Worker 기반 단일 페이지 공개 서비스 (1차 목표: 네이버 블로그).

**Architecture:** Worker 하나가 정적 자산(단일 페이지 UI)과 `POST /api/extract` API를 모두 서빙. API는 URL 검증(SSRF 방어) → 네이버 블로그면 전용 추출기, 아니면 Readability 범용 추출기 → 구조화된 블록 JSON 반환. 저장·캐싱 없음.

**Tech Stack:** Cloudflare Workers (TypeScript), linkedom, @mozilla/readability, Vitest + @cloudflare/vitest-pool-workers, wrangler v4, 프론트는 순수 HTML/CSS/JS.

## Global Constraints

- 추출 콘텐츠를 저장·캐싱·로깅하지 않는다 (본문을 console.log 등에 남기지 않는다)
- 런타임 의존성은 `linkedom`, `@mozilla/readability` 2개만 허용
- 에러 메시지 문구는 스펙 표 그대로 사용: 400 "올바른 웹 주소를 입력해주세요" / 502 "페이지를 불러올 수 없어요" / 415 "웹 페이지만 지원해요" / 422 "이 페이지에서는 본문을 찾지 못했어요" / 429 "잠시 후 다시 시도해주세요"
- 에러 응답 형식: `{ "error": { "code": "...", "message": "..." } }`
- 대상 페이지 요청: 타임아웃 10초, 응답 5MB 초과 시 중단, 리다이렉트는 최대 5회이며 매번 SSRF 검증
- 코드·파일명은 영어, 주석은 한국어 허용
- 프로젝트 루트: `/Users/yshyuk/Documents/Repository/page-text-extractor`

---

### Task 1: 프로젝트 스캐폴딩 + Worker 뼈대

**Files:**
- Create: `package.json`, `tsconfig.json`, `wrangler.jsonc`, `vitest.config.ts`, `.gitignore`
- Create: `src/index.ts`
- Create: `public/index.html` (임시 플레이스홀더)
- Test: `test/worker.spec.ts`

**Interfaces:**
- Consumes: 없음
- Produces: Worker 엔트리 `src/index.ts` — `export default { fetch(request, env) }`, `Env` 인터페이스(`ASSETS: Fetcher`, `RATE_LIMITER?`). `GET /api/health` → `{"ok":true}`. 이후 태스크는 이 엔트리에 라우트를 추가한다.

- [ ] **Step 1: 프로젝트 파일 생성**

`package.json`:
```json
{
  "name": "page-text-extractor",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "wrangler dev",
    "deploy": "wrangler deploy",
    "test": "vitest run"
  },
  "dependencies": {
    "@mozilla/readability": "^0.5.0",
    "linkedom": "^0.18.0"
  },
  "devDependencies": {
    "@cloudflare/vitest-pool-workers": "^0.8.0",
    "@cloudflare/workers-types": "^4.20260101.0",
    "typescript": "^5.5.0",
    "vitest": "~3.0.0",
    "wrangler": "^4.0.0"
  }
}
```

`tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ES2022",
    "moduleResolution": "bundler",
    "lib": ["ES2022"],
    "types": ["@cloudflare/workers-types", "@cloudflare/vitest-pool-workers"],
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src/**/*.ts", "test/**/*.ts"]
}
```

`wrangler.jsonc`:
```jsonc
{
  "name": "page-text-extractor",
  "main": "src/index.ts",
  "compatibility_date": "2026-07-01",
  "assets": {
    "directory": "./public",
    "binding": "ASSETS"
  }
}
```

`vitest.config.ts`:
```ts
import { defineWorkersConfig } from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig({
  test: {
    poolOptions: {
      workers: {
        wrangler: { configPath: "./wrangler.jsonc" },
      },
    },
  },
});
```

`.gitignore`:
```
node_modules/
.wrangler/
.dev.vars
```

`public/index.html` (임시 — Task 8에서 교체):
```html
<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><title>Page Text Extractor</title></head>
<body><p>준비 중</p></body>
</html>
```

`src/index.ts`:
```ts
export interface Env {
  ASSETS: Fetcher;
  RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return Response.json({ ok: true });
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
```

- [ ] **Step 2: 의존성 설치**

Run: `npm install`
Expected: 에러 없이 완료 (peer dependency 경고는 무시 가능)

- [ ] **Step 3: 실패하는 테스트 작성**

`test/worker.spec.ts`:
```ts
import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("worker", () => {
  it("GET /api/health returns ok", async () => {
    const res = await SELF.fetch("https://example.com/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("serves static index page", async () => {
    const res = await SELF.fetch("https://example.com/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<!doctype html>");
  });
});
```

- [ ] **Step 4: 테스트 실행 및 통과 확인**

Run: `npm test`
Expected: 2 passed (Worker 코드를 Step 1에서 이미 작성했으므로 바로 통과. 실패 시 설정 문제이므로 wrangler.jsonc/vitest.config.ts를 점검)

- [ ] **Step 5: 커밋**

```bash
git add -A
git commit -m "feat: Cloudflare Worker 스캐폴딩 및 헬스체크 엔드포인트"
```

---

### Task 2: 에러 타입 + URL 검증 (SSRF 방어)

**Files:**
- Create: `src/errors.ts`
- Create: `src/validate.ts`
- Test: `test/validate.spec.ts`

**Interfaces:**
- Consumes: 없음
- Produces:
  - `class ExtractError extends Error { code: string; status: number; constructor(code: string, status: number, message: string) }`
  - `function validateTargetUrl(input: string): URL` — 유효하면 URL 반환, 아니면 `ExtractError("INVALID_URL", 400, "올바른 웹 주소를 입력해주세요")` throw

- [ ] **Step 1: 실패하는 테스트 작성**

`test/validate.spec.ts`:
```ts
import { describe, expect, it } from "vitest";
import { ExtractError } from "../src/errors";
import { validateTargetUrl } from "../src/validate";

const expectRejected = (input: string) => {
  try {
    validateTargetUrl(input);
    expect.unreachable(`should reject: ${input}`);
  } catch (e) {
    expect(e).toBeInstanceOf(ExtractError);
    expect((e as ExtractError).status).toBe(400);
    expect((e as ExtractError).code).toBe("INVALID_URL");
  }
};

describe("validateTargetUrl", () => {
  it("accepts normal http/https URLs", () => {
    expect(validateTargetUrl("https://blog.naver.com/foo/123").hostname).toBe("blog.naver.com");
    expect(validateTargetUrl("http://example.com/a?b=c").protocol).toBe("http:");
    expect(validateTargetUrl("  https://example.com  ").hostname).toBe("example.com");
  });

  it("rejects malformed input and non-http schemes", () => {
    expectRejected("not a url");
    expectRejected("ftp://example.com/");
    expectRejected("file:///etc/passwd");
    expectRejected("javascript:alert(1)");
  });

  it("rejects localhost and internal hostnames", () => {
    expectRejected("http://localhost/");
    expectRejected("http://localhost:8080/x");
    expectRejected("http://foo.localhost/");
    expectRejected("http://router.local/");
    expectRejected("http://service.internal/");
  });

  it("rejects private/reserved IPv4 ranges", () => {
    expectRejected("http://127.0.0.1/");
    expectRejected("http://10.0.0.1/");
    expectRejected("http://172.16.0.1/");
    expectRejected("http://172.31.255.255/");
    expectRejected("http://192.168.0.1/");
    expectRejected("http://169.254.169.254/latest/meta-data");
    expectRejected("http://100.64.0.1/");
    expectRejected("http://0.0.0.0/");
    expectRejected("http://224.0.0.1/");
  });

  it("allows public IPv4", () => {
    expect(validateTargetUrl("http://93.184.216.34/").hostname).toBe("93.184.216.34");
    expect(validateTargetUrl("http://172.32.0.1/").hostname).toBe("172.32.0.1");
  });

  it("rejects IPv6 literals entirely", () => {
    expectRejected("http://[::1]/");
    expectRejected("http://[fd00::1]/");
    expectRejected("http://[2606:4700::1111]/");
  });
});
```

- [ ] **Step 2: 테스트 실행, 실패 확인**

Run: `npm test -- test/validate.spec.ts`
Expected: FAIL — `Cannot find module '../src/errors'`

- [ ] **Step 3: 구현**

`src/errors.ts`:
```ts
export class ExtractError extends Error {
  constructor(
    public code: string,
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ExtractError";
  }
}
```

`src/validate.ts`:
```ts
import { ExtractError } from "./errors";

const INVALID = () =>
  new ExtractError("INVALID_URL", 400, "올바른 웹 주소를 입력해주세요");

/** SSRF 방어: 공개 인터넷의 http/https URL만 허용한다. */
export function validateTargetUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw INVALID();
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw INVALID();
  if (isBlockedHost(url.hostname)) throw INVALID();
  return url;
}

function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  // IPv6 리터럴은 대역 판별이 복잡하므로 전부 차단 (일반 웹페이지는 도메인으로 접근)
  if (h.startsWith("[") || h.includes(":")) return true;
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h.endsWith(".local") || h.endsWith(".internal")) return true;

  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b, c, d] = m.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n > 255)) return true; // 형식 오류도 차단
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true; // 링크 로컬 (클라우드 메타데이터)
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // 멀티캐스트·예약 대역
  }
  return false;
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- test/validate.spec.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/errors.ts src/validate.ts test/validate.spec.ts
git commit -m "feat: URL 검증 및 SSRF 방어 (내부 IP·비허용 스킴 차단)"
```

---

### Task 3: 블록 변환기 (DOM → 구조화 블록)

**Files:**
- Create: `src/blocks.ts`
- Test: `test/blocks.spec.ts`

**Interfaces:**
- Consumes: 없음 (linkedom은 테스트에서만 사용)
- Produces:
  - `type Block = { type: "heading"; level: number; text: string } | { type: "paragraph"; text: string } | { type: "list"; ordered: boolean; items: string[] } | { type: "quote"; text: string } | { type: "image"; index: number }`
  - `interface ExtractResult { title: string; author?: string; publishedAt?: string; blocks: Block[] }`
  - `function elementToBlocks(root: Element): Block[]` — 컨테이너 요소의 자식을 순회하며 블록 배열 생성. 이미지는 등장 순서대로 1부터 index 부여
  - `function cleanText(s: string | null | undefined): string` — 공백 정규화 + zero-width 문자 제거

- [ ] **Step 1: 실패하는 테스트 작성**

`test/blocks.spec.ts`:
```ts
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { elementToBlocks, cleanText } from "../src/blocks";

function rootOf(html: string): Element {
  const { document } = parseHTML(`<div id="root">${html}</div>`);
  return document.getElementById("root")!;
}

describe("cleanText", () => {
  it("normalizes whitespace and strips zero-width chars", () => {
    expect(cleanText("  안녕​하세요\n  세계  ")).toBe("안녕하세요 세계");
    expect(cleanText(null)).toBe("");
  });
});

describe("elementToBlocks", () => {
  it("converts headings, paragraphs, lists, quotes", () => {
    const blocks = elementToBlocks(
      rootOf(`
        <h2>소제목</h2>
        <p>첫 문단</p>
        <ul><li>하나</li><li>둘</li></ul>
        <ol><li>1번</li></ol>
        <blockquote>인용문</blockquote>
      `),
    );
    expect(blocks).toEqual([
      { type: "heading", level: 2, text: "소제목" },
      { type: "paragraph", text: "첫 문단" },
      { type: "list", ordered: false, items: ["하나", "둘"] },
      { type: "list", ordered: true, items: ["1번"] },
      { type: "quote", text: "인용문" },
    ]);
  });

  it("numbers images in document order", () => {
    const blocks = elementToBlocks(
      rootOf(`<p>앞</p><img src="a.jpg"><div><img src="b.jpg"></div><p>뒤</p>`),
    );
    expect(blocks).toEqual([
      { type: "paragraph", text: "앞" },
      { type: "image", index: 1 },
      { type: "image", index: 2 },
      { type: "paragraph", text: "뒤" },
    ]);
  });

  it("recurses into container divs", () => {
    const blocks = elementToBlocks(
      rootOf(`<div><div><p>중첩 문단</p></div></div>`),
    );
    expect(blocks).toEqual([{ type: "paragraph", text: "중첩 문단" }]);
  });

  it("treats inline-only elements as a paragraph (legacy <br> style)", () => {
    const blocks = elementToBlocks(
      rootOf(`<div>첫 줄<br>둘째 줄 <b>강조</b></div>`),
    );
    expect(blocks).toEqual([{ type: "paragraph", text: "첫 줄둘째 줄 강조" }]);
  });

  it("skips empty paragraphs and counts images inside p", () => {
    const blocks = elementToBlocks(
      rootOf(`<p>   </p><p><img src="x.png"></p><p>본문</p>`),
    );
    expect(blocks).toEqual([
      { type: "image", index: 1 },
      { type: "paragraph", text: "본문" },
    ]);
  });
});
```

- [ ] **Step 2: 테스트 실행, 실패 확인**

Run: `npm test -- test/blocks.spec.ts`
Expected: FAIL — `Cannot find module '../src/blocks'`

- [ ] **Step 3: 구현**

`src/blocks.ts`:
```ts
export type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "quote"; text: string }
  | { type: "image"; index: number };

export interface ExtractResult {
  title: string;
  author?: string;
  publishedAt?: string;
  blocks: Block[];
}

const INLINE_TAGS = new Set([
  "br", "span", "a", "b", "i", "strong", "em", "u", "s", "small",
  "sub", "sup", "code", "mark", "font", "wbr",
]);

export function cleanText(s: string | null | undefined): string {
  return (s ?? "").replace(/[​‌‍﻿]/g, "").replace(/\s+/g, " ").trim();
}

export function elementToBlocks(root: Element): Block[] {
  const blocks: Block[] = [];
  let imageIndex = 0;

  const pushParagraph = (text: string) => {
    const t = cleanText(text);
    if (t) blocks.push({ type: "paragraph", text: t });
  };

  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        const text = cleanText(child.textContent);
        if (text) blocks.push({ type: "heading", level: Number(tag[1]), text });
      } else if (tag === "p") {
        for (const _img of Array.from(child.querySelectorAll("img"))) {
          blocks.push({ type: "image", index: ++imageIndex });
        }
        pushParagraph(child.textContent ?? "");
      } else if (tag === "ul" || tag === "ol") {
        const items = Array.from(child.querySelectorAll("li"))
          .map((li) => cleanText(li.textContent))
          .filter((t) => t.length > 0);
        if (items.length) blocks.push({ type: "list", ordered: tag === "ol", items });
      } else if (tag === "blockquote") {
        const text = cleanText(child.textContent);
        if (text) blocks.push({ type: "quote", text });
      } else if (tag === "img") {
        blocks.push({ type: "image", index: ++imageIndex });
      } else if (INLINE_TAGS.has(tag)) {
        // 부모 레벨에서 처리됨 — 단독으로 만나면 무시
      } else {
        const childTags = Array.from(child.children).map((c) => c.tagName.toLowerCase());
        const hasImg = child.querySelector("img") !== null;
        if (childTags.every((t) => INLINE_TAGS.has(t)) && !hasImg) {
          // 자식이 인라인 요소뿐이면 (예: 텍스트 + <br>) 하나의 문단으로 취급
          pushParagraph(child.textContent ?? "");
        } else {
          walk(child);
        }
      }
    }
  };

  walk(root);
  return blocks;
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- test/blocks.spec.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/blocks.ts test/blocks.spec.ts
git commit -m "feat: DOM을 구조화 블록으로 변환하는 블록 변환기"
```

---

### Task 4: 네이버 블로그 전용 추출기

**Files:**
- Create: `src/extractors/naver.ts`
- Test: `test/naver.spec.ts`

**Interfaces:**
- Consumes: `elementToBlocks`, `cleanText`, `ExtractResult` (from `src/blocks.ts`), `ExtractError` (from `src/errors.ts`)
- Produces:
  - `function matchNaverBlog(url: URL): { blogId: string; logNo: string } | null`
  - `function postViewUrl(post: { blogId: string; logNo: string }): string`
  - `function parseNaverPost(html: string): ExtractResult` — 추출 실패 시 `ExtractError("EMPTY_CONTENT", 422, "이 페이지에서는 본문을 찾지 못했어요")` throw

- [ ] **Step 1: 실패하는 테스트 작성**

`test/naver.spec.ts`:
```ts
import { describe, expect, it } from "vitest";
import { ExtractError } from "../src/errors";
import { matchNaverBlog, parseNaverPost, postViewUrl } from "../src/extractors/naver";

describe("matchNaverBlog", () => {
  it("matches path-style URLs", () => {
    expect(matchNaverBlog(new URL("https://blog.naver.com/myblog/223456789012"))).toEqual({
      blogId: "myblog",
      logNo: "223456789012",
    });
    expect(matchNaverBlog(new URL("https://m.blog.naver.com/myblog/223456789012"))).toEqual({
      blogId: "myblog",
      logNo: "223456789012",
    });
  });

  it("matches query-style URLs", () => {
    expect(
      matchNaverBlog(new URL("https://blog.naver.com/PostView.naver?blogId=foo&logNo=123")),
    ).toEqual({ blogId: "foo", logNo: "123" });
  });

  it("returns null for non-naver-blog URLs", () => {
    expect(matchNaverBlog(new URL("https://example.com/myblog/123"))).toBeNull();
    expect(matchNaverBlog(new URL("https://blog.naver.com/myblog"))).toBeNull();
    expect(matchNaverBlog(new URL("https://cafe.naver.com/foo/123"))).toBeNull();
  });
});

describe("postViewUrl", () => {
  it("builds the PostView URL", () => {
    expect(postViewUrl({ blogId: "foo", logNo: "123" })).toBe(
      "https://blog.naver.com/PostView.naver?blogId=foo&logNo=123",
    );
  });
});

const SMARTEDITOR_HTML = `
<!doctype html><html><head><title>x</title></head><body>
<div class="se-viewer">
  <div class="se-title-text"><span>맛집 후기</span></div>
  <span class="nick">글쓴이닉</span>
  <span class="se_publishDate pcol2">2026. 7. 1. 12:00</span>
  <div class="se-main-container">
    <div class="se-component se-text">
      <p class="se-text-paragraph"><span>첫 번째 문단입니다.</span></p>
      <p class="se-text-paragraph"><span>​</span></p>
      <p class="se-text-paragraph"><span>두 번째 문단.</span></p>
    </div>
    <div class="se-component se-image">
      <img src="https://postfiles.pstatic.net/x.jpg" alt="">
    </div>
    <div class="se-component se-quotation">
      <blockquote class="se-quotation-container"><p>인용 텍스트</p></blockquote>
    </div>
  </div>
</div>
</body></html>`;

const LEGACY_HTML = `
<!doctype html><html><body>
<span class="pcol1 itemSubjectBoldfont">옛날 글 제목</span>
<div id="postViewArea">
  <div>옛날 에디터 본문 첫 줄<br>둘째 줄</div>
  <div><img src="http://blogfiles.naver.net/old.jpg"></div>
</div>
</body></html>`;

describe("parseNaverPost", () => {
  it("parses SmartEditor ONE posts", () => {
    const result = parseNaverPost(SMARTEDITOR_HTML);
    expect(result.title).toBe("맛집 후기");
    expect(result.author).toBe("글쓴이닉");
    expect(result.publishedAt).toBe("2026. 7. 1. 12:00");
    expect(result.blocks).toContainEqual({ type: "paragraph", text: "첫 번째 문단입니다." });
    expect(result.blocks).toContainEqual({ type: "paragraph", text: "두 번째 문단." });
    expect(result.blocks).toContainEqual({ type: "image", index: 1 });
    expect(result.blocks.filter((b) => b.type === "paragraph")).toHaveLength(2);
  });

  it("parses legacy editor posts via #postViewArea", () => {
    const result = parseNaverPost(LEGACY_HTML);
    expect(result.title).toBe("옛날 글 제목");
    expect(result.blocks).toContainEqual({
      type: "paragraph",
      text: "옛날 에디터 본문 첫 줄둘째 줄",
    });
    expect(result.blocks).toContainEqual({ type: "image", index: 1 });
  });

  it("throws EMPTY_CONTENT when no container is found", () => {
    try {
      parseNaverPost("<html><body><p>no container</p></body></html>");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ExtractError);
      expect((e as ExtractError).status).toBe(422);
      expect((e as ExtractError).code).toBe("EMPTY_CONTENT");
    }
  });
});
```

- [ ] **Step 2: 테스트 실행, 실패 확인**

Run: `npm test -- test/naver.spec.ts`
Expected: FAIL — `Cannot find module '../src/extractors/naver'`

- [ ] **Step 3: 구현**

`src/extractors/naver.ts`:
```ts
import { parseHTML } from "linkedom";
import { cleanText, elementToBlocks, type ExtractResult } from "../blocks";
import { ExtractError } from "../errors";

export interface NaverPost {
  blogId: string;
  logNo: string;
}

/** blog.naver.com 글 URL이면 blogId/logNo를 추출, 아니면 null */
export function matchNaverBlog(url: URL): NaverPost | null {
  if (!/(^|\.)blog\.naver\.com$/.test(url.hostname)) return null;
  const blogId = url.searchParams.get("blogId");
  const logNo = url.searchParams.get("logNo");
  if (blogId && logNo) return { blogId, logNo };
  const m = url.pathname.match(/^\/([\w.-]+)\/(\d+)\/?$/);
  if (m) return { blogId: m[1], logNo: m[2] };
  return null;
}

/** iframe을 거치지 않고 본문 페이지를 직접 요청하기 위한 URL */
export function postViewUrl(post: NaverPost): string {
  const q = new URLSearchParams({ blogId: post.blogId, logNo: post.logNo });
  return `https://blog.naver.com/PostView.naver?${q.toString()}`;
}

export function parseNaverPost(html: string): ExtractResult {
  const { document } = parseHTML(html);

  // SmartEditor ONE
  const main = document.querySelector(".se-main-container");
  if (main) {
    const result: ExtractResult = {
      title: cleanText(document.querySelector(".se-title-text")?.textContent),
      blocks: elementToBlocks(main),
    };
    const author = cleanText(document.querySelector(".nick")?.textContent);
    if (author) result.author = author;
    const publishedAt = cleanText(document.querySelector(".se_publishDate")?.textContent);
    if (publishedAt) result.publishedAt = publishedAt;
    if (result.blocks.length) return result;
  }

  // 구버전 에디터
  const legacy = document.querySelector("#postViewArea");
  if (legacy) {
    const title = cleanText(
      document.querySelector(".itemSubjectBoldfont, .pcol1")?.textContent,
    );
    const blocks = elementToBlocks(legacy);
    if (blocks.length) return { title, blocks };
  }

  throw new ExtractError("EMPTY_CONTENT", 422, "이 페이지에서는 본문을 찾지 못했어요");
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- test/naver.spec.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/extractors/naver.ts test/naver.spec.ts
git commit -m "feat: 네이버 블로그 전용 추출기 (SmartEditor ONE + 구버전 에디터)"
```

---

### Task 5: 범용 추출기 (Readability)

**Files:**
- Create: `src/extractors/generic.ts`
- Test: `test/generic.spec.ts`

**Interfaces:**
- Consumes: `elementToBlocks`, `cleanText`, `ExtractResult` (from `src/blocks.ts`), `ExtractError` (from `src/errors.ts`)
- Produces: `function extractGeneric(html: string, url: string): ExtractResult` — 실패 시 `ExtractError("EMPTY_CONTENT", 422, "이 페이지에서는 본문을 찾지 못했어요")` throw

- [ ] **Step 1: 실패하는 테스트 작성**

`test/generic.spec.ts`:
```ts
import { describe, expect, it } from "vitest";
import { ExtractError } from "../src/errors";
import { extractGeneric } from "../src/extractors/generic";

// Readability가 본문으로 인식할 만큼 충분한 길이의 아티클 픽스처
const para = (i: number) =>
  `<p>이것은 ${i}번째 문단입니다. 리더빌리티가 본문으로 판단할 수 있도록 충분히 긴 내용을 담고 있습니다. 웹 페이지에서 텍스트를 추출하는 기능을 검증하기 위한 테스트 문장입니다.</p>`;

const ARTICLE_HTML = `
<!doctype html><html lang="ko"><head><title>테스트 기사 제목</title></head>
<body>
<nav><a href="/">홈</a><a href="/about">소개</a></nav>
<article>
  <h1>테스트 기사 제목</h1>
  ${Array.from({ length: 8 }, (_, i) => para(i + 1)).join("\n")}
  <img src="/photo.jpg" alt="사진">
  ${para(9)}
</article>
<footer>저작권 표시</footer>
</body></html>`;

describe("extractGeneric", () => {
  it("extracts article body and title", () => {
    const result = extractGeneric(ARTICLE_HTML, "https://news.example.com/article/1");
    expect(result.title).toBe("테스트 기사 제목");
    const paragraphs = result.blocks.filter((b) => b.type === "paragraph");
    expect(paragraphs.length).toBeGreaterThanOrEqual(8);
    expect(paragraphs[0]).toMatchObject({ text: expect.stringContaining("1번째 문단") });
  });

  it("replaces images with placeholders", () => {
    const result = extractGeneric(ARTICLE_HTML, "https://news.example.com/article/1");
    expect(result.blocks).toContainEqual({ type: "image", index: 1 });
  });

  it("does not include nav/footer noise", () => {
    const result = extractGeneric(ARTICLE_HTML, "https://news.example.com/article/1");
    const allText = result.blocks
      .map((b) => ("text" in b ? b.text : ""))
      .join(" ");
    expect(allText).not.toContain("저작권 표시");
  });

  it("throws EMPTY_CONTENT for pages without an article", () => {
    try {
      extractGeneric("<html><body><a href='/'>링크</a></body></html>", "https://example.com/");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ExtractError);
      expect((e as ExtractError).code).toBe("EMPTY_CONTENT");
      expect((e as ExtractError).status).toBe(422);
    }
  });
});
```

- [ ] **Step 2: 테스트 실행, 실패 확인**

Run: `npm test -- test/generic.spec.ts`
Expected: FAIL — `Cannot find module '../src/extractors/generic'`

- [ ] **Step 3: 구현**

`src/extractors/generic.ts`:
```ts
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { cleanText, elementToBlocks, type ExtractResult } from "../blocks";
import { ExtractError } from "../errors";

const EMPTY = () =>
  new ExtractError("EMPTY_CONTENT", 422, "이 페이지에서는 본문을 찾지 못했어요");

export function extractGeneric(html: string, url: string): ExtractResult {
  const { document } = parseHTML(html, { location: { href: url } as Location });

  let article: { title?: string | null; byline?: string | null; content?: string | null; publishedTime?: string | null } | null = null;
  try {
    // linkedom의 Document는 Readability가 요구하는 DOM 서브셋을 충족한다
    article = new Readability(document as unknown as Document, {
      charThreshold: 100,
    }).parse();
  } catch {
    throw EMPTY();
  }
  if (!article?.content) throw EMPTY();

  const { document: contentDoc } = parseHTML(`<div id="root">${article.content}</div>`);
  const blocks = elementToBlocks(contentDoc.getElementById("root")!);
  if (!blocks.length) throw EMPTY();

  const result: ExtractResult = {
    title: cleanText(article.title) || cleanText(document.querySelector("title")?.textContent),
    blocks,
  };
  const author = cleanText(article.byline);
  if (author) result.author = author;
  const publishedAt = cleanText(article.publishedTime);
  if (publishedAt) result.publishedAt = publishedAt;
  return result;
}
```

참고: `parseHTML(html, { location })` 옵션이 linkedom 버전에 따라 없을 수 있다. 타입 에러가 나면 두 번째 인자를 제거하고 `parseHTML(html)`만 사용해도 된다 (Readability는 baseURI 없이도 동작하며, 우리는 링크 절대경로화를 쓰지 않는다).

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- test/generic.spec.ts`
Expected: PASS (4 tests). Readability의 본문 판별이 픽스처를 통과하지 못해 실패하면 픽스처 문단 수를 12개로 늘려 재시도.

- [ ] **Step 5: 커밋**

```bash
git add src/extractors/generic.ts test/generic.spec.ts
git commit -m "feat: Readability 기반 범용 본문 추출기"
```

---

### Task 6: 안전한 페이지 fetch + 추출 오케스트레이터

**Files:**
- Create: `src/fetchPage.ts`
- Create: `src/extract.ts`
- Test: `test/fetchPage.spec.ts`, `test/extract.spec.ts`

**Interfaces:**
- Consumes: `validateTargetUrl` (Task 2), `matchNaverBlog`/`postViewUrl`/`parseNaverPost` (Task 4), `extractGeneric` (Task 5), `ExtractError`, `ExtractResult`
- Produces:
  - `type FetchFn = typeof fetch`
  - `function fetchHtml(target: URL, fetchFn?: FetchFn): Promise<string>` — 타임아웃 10초, 5MB 제한, 리다이렉트 최대 5회(매번 SSRF 재검증), HTML이 아니면 415
  - `function extractFromUrl(input: string, fetchFn?: FetchFn): Promise<ExtractResult & { source: string }>`

- [ ] **Step 1: 실패하는 테스트 작성**

`test/fetchPage.spec.ts`:
```ts
import { describe, expect, it } from "vitest";
import { ExtractError } from "../src/errors";
import { fetchHtml } from "../src/fetchPage";

const htmlResponse = (body: string, init: ResponseInit = {}) =>
  new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8" },
    ...init,
  });

const expectError = async (p: Promise<unknown>, code: string, status: number) => {
  try {
    await p;
    expect.unreachable();
  } catch (e) {
    expect(e).toBeInstanceOf(ExtractError);
    expect((e as ExtractError).code).toBe(code);
    expect((e as ExtractError).status).toBe(status);
  }
};

describe("fetchHtml", () => {
  it("returns HTML body on success", async () => {
    const mockFetch = (async () => htmlResponse("<html>ok</html>")) as typeof fetch;
    expect(await fetchHtml(new URL("https://example.com/"), mockFetch)).toBe("<html>ok</html>");
  });

  it("rejects non-HTML content types with 415", async () => {
    const mockFetch = (async () =>
      new Response("%PDF-1.4", { headers: { "content-type": "application/pdf" } })) as typeof fetch;
    await expectError(
      fetchHtml(new URL("https://example.com/doc.pdf"), mockFetch),
      "UNSUPPORTED_CONTENT",
      415,
    );
  });

  it("follows redirects but re-validates each target", async () => {
    const seen: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      seen.push(u);
      if (u === "https://example.com/a") {
        return new Response(null, { status: 302, headers: { location: "https://example.com/b" } });
      }
      return htmlResponse("<html>final</html>");
    }) as typeof fetch;
    expect(await fetchHtml(new URL("https://example.com/a"), mockFetch)).toBe("<html>final</html>");
    expect(seen).toEqual(["https://example.com/a", "https://example.com/b"]);
  });

  it("rejects redirects to private addresses", async () => {
    const mockFetch = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest" },
      })) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/a"), mockFetch), "INVALID_URL", 400);
  });

  it("rejects upstream errors with 502", async () => {
    const mockFetch = (async () => new Response("nope", { status: 500 })) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/"), mockFetch), "FETCH_FAILED", 502);
  });

  it("rejects network failures with 502", async () => {
    const mockFetch = (async () => {
      throw new TypeError("network error");
    }) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/"), mockFetch), "FETCH_FAILED", 502);
  });

  it("rejects bodies over 5MB with 502", async () => {
    const big = "a".repeat(6 * 1024 * 1024);
    const mockFetch = (async () => htmlResponse(big)) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/"), mockFetch), "FETCH_FAILED", 502);
  });
});
```

`test/extract.spec.ts`:
```ts
import { describe, expect, it } from "vitest";
import { extractFromUrl } from "../src/extract";

const NAVER_HTML = `
<html><body>
<div class="se-title-text">네이버 글</div>
<div class="se-main-container"><p class="se-text-paragraph">네이버 본문입니다.</p></div>
</body></html>`;

const para = (i: number) =>
  `<p>일반 사이트 ${i}번째 문단입니다. 리더빌리티가 본문으로 인식하도록 충분히 긴 문장을 반복해서 작성해 둔 테스트용 콘텐츠입니다.</p>`;
const GENERIC_HTML = `
<html><head><title>일반 글</title></head><body><article><h1>일반 글</h1>
${Array.from({ length: 8 }, (_, i) => para(i + 1)).join("")}
</article></body></html>`;

const htmlResponse = (body: string) =>
  new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });

describe("extractFromUrl", () => {
  it("routes naver blog URLs to the naver extractor via PostView", async () => {
    const seen: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return htmlResponse(NAVER_HTML);
    }) as typeof fetch;

    const result = await extractFromUrl("https://blog.naver.com/foo/1234567890", mockFetch);
    expect(seen[0]).toBe("https://blog.naver.com/PostView.naver?blogId=foo&logNo=1234567890");
    expect(result.title).toBe("네이버 글");
    expect(result.source).toBe("blog.naver.com");
    expect(result.blocks).toContainEqual({ type: "paragraph", text: "네이버 본문입니다." });
  });

  it("routes other URLs to the generic extractor", async () => {
    const mockFetch = (async () => htmlResponse(GENERIC_HTML)) as typeof fetch;
    const result = await extractFromUrl("https://news.example.com/1", mockFetch);
    expect(result.title).toBe("일반 글");
    expect(result.source).toBe("news.example.com");
    expect(result.blocks.filter((b) => b.type === "paragraph").length).toBeGreaterThanOrEqual(8);
  });
});
```

- [ ] **Step 2: 테스트 실행, 실패 확인**

Run: `npm test -- test/fetchPage.spec.ts test/extract.spec.ts`
Expected: FAIL — `Cannot find module '../src/fetchPage'`

- [ ] **Step 3: 구현**

`src/fetchPage.ts`:
```ts
import { ExtractError } from "./errors";
import { validateTargetUrl } from "./validate";

export type FetchFn = typeof fetch;

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;

const FETCH_FAILED = () =>
  new ExtractError("FETCH_FAILED", 502, "페이지를 불러올 수 없어요");

/** 대상 페이지 HTML을 안전하게 가져온다: 타임아웃/크기 제한/리다이렉트 재검증 */
export async function fetchHtml(target: URL, fetchFn: FetchFn = fetch): Promise<string> {
  let current = target;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    let res: Response;
    try {
      res = await fetchFn(current.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; PageTextExtractor/1.0)",
          accept: "text/html,application/xhtml+xml",
          "accept-language": "ko,en;q=0.8",
        },
      });
    } catch {
      throw FETCH_FAILED();
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw FETCH_FAILED();
      // 리다이렉트 목적지도 SSRF 검증 (실패 시 INVALID_URL 그대로 전파)
      current = validateTargetUrl(new URL(location, current).toString());
      continue;
    }
    if (!res.ok) throw FETCH_FAILED();

    const contentType = res.headers.get("content-type") ?? "";
    if (!/text\/html|application\/xhtml/i.test(contentType)) {
      throw new ExtractError("UNSUPPORTED_CONTENT", 415, "웹 페이지만 지원해요");
    }
    return readBodyLimited(res, MAX_BYTES);
  }
  throw FETCH_FAILED();
}

async function readBodyLimited(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw FETCH_FAILED();
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    buf.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8").decode(buf);
}
```

`src/extract.ts`:
```ts
import type { ExtractResult } from "./blocks";
import { extractGeneric } from "./extractors/generic";
import { matchNaverBlog, parseNaverPost, postViewUrl } from "./extractors/naver";
import { fetchHtml, type FetchFn } from "./fetchPage";
import { validateTargetUrl } from "./validate";

export type ExtractResponse = ExtractResult & { source: string };

export async function extractFromUrl(
  input: string,
  fetchFn: FetchFn = fetch,
): Promise<ExtractResponse> {
  const url = validateTargetUrl(input);

  const naver = matchNaverBlog(url);
  if (naver) {
    const html = await fetchHtml(new URL(postViewUrl(naver)), fetchFn);
    return { ...parseNaverPost(html), source: url.hostname };
  }

  const html = await fetchHtml(url, fetchFn);
  return { ...extractGeneric(html, url.toString()), source: url.hostname };
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- test/fetchPage.spec.ts test/extract.spec.ts`
Expected: PASS (9 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/fetchPage.ts src/extract.ts test/fetchPage.spec.ts test/extract.spec.ts
git commit -m "feat: 안전한 페이지 fetch(타임아웃·크기·리다이렉트 검증) 및 추출 오케스트레이터"
```

---

### Task 7: `/api/extract` 엔드포인트 + Rate Limit

**Files:**
- Modify: `src/index.ts` (Task 1에서 생성)
- Modify: `wrangler.jsonc` (rate limit 바인딩 추가)
- Test: `test/worker.spec.ts` (테스트 추가)

**Interfaces:**
- Consumes: `extractFromUrl` (Task 6), `ExtractError` (Task 2)
- Produces: `POST /api/extract` — 요청 `{ "url": string }`, 성공 시 `ExtractResponse` JSON, 실패 시 `{ error: { code, message } }` (스펙의 상태 코드 표 준수)

- [ ] **Step 1: 실패하는 테스트 작성**

`test/worker.spec.ts`의 describe 블록 안에 아래 테스트 추가:
```ts
  it("POST /api/extract rejects invalid JSON body", async () => {
    const res = await SELF.fetch("https://example.com/api/extract", {
      method: "POST",
      body: "not json",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("INVALID_URL");
    expect(body.error.message).toBe("올바른 웹 주소를 입력해주세요");
  });

  it("POST /api/extract rejects missing url field", async () => {
    const res = await SELF.fetch("https://example.com/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("POST /api/extract rejects SSRF targets", async () => {
    const res = await SELF.fetch("https://example.com/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "http://169.254.169.254/" }),
    });
    expect(res.status).toBe(400);
  });

  it("GET /api/extract is not allowed", async () => {
    const res = await SELF.fetch("https://example.com/api/extract");
    expect(res.status).toBe(405);
  });
```

- [ ] **Step 2: 테스트 실행, 실패 확인**

Run: `npm test -- test/worker.spec.ts`
Expected: FAIL — 새 테스트 4개 실패 (기존 2개는 통과)

- [ ] **Step 3: 구현**

`src/index.ts` 전체를 다음으로 교체:
```ts
import { ExtractError } from "./errors";
import { extractFromUrl } from "./extract";

export interface Env {
  ASSETS: Fetcher;
  RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return Response.json({ ok: true });
    }
    if (url.pathname === "/api/extract") {
      if (request.method !== "POST") {
        return errorResponse("METHOD_NOT_ALLOWED", 405, "POST 요청만 지원해요");
      }
      return handleExtract(request, env);
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

async function handleExtract(request: Request, env: Env): Promise<Response> {
  // Rate limit (바인딩이 있을 때만 — 로컬/테스트 환경에서는 생략됨)
  if (env.RATE_LIMITER) {
    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    const { success } = await env.RATE_LIMITER.limit({ key: ip });
    if (!success) {
      return errorResponse("RATE_LIMITED", 429, "잠시 후 다시 시도해주세요");
    }
  }

  let payload: { url?: unknown };
  try {
    payload = (await request.json()) as { url?: unknown };
  } catch {
    return errorResponse("INVALID_URL", 400, "올바른 웹 주소를 입력해주세요");
  }
  if (typeof payload.url !== "string") {
    return errorResponse("INVALID_URL", 400, "올바른 웹 주소를 입력해주세요");
  }

  try {
    const result = await extractFromUrl(payload.url);
    return Response.json(result);
  } catch (e) {
    if (e instanceof ExtractError) {
      return errorResponse(e.code, e.status, e.message);
    }
    return errorResponse("INTERNAL", 500, "추출 중 오류가 발생했어요");
  }
}

function errorResponse(code: string, status: number, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}
```

`wrangler.jsonc`에 rate limit 바인딩 추가 (최상위에 추가):
```jsonc
  "unsafe": {
    "bindings": [
      {
        "name": "RATE_LIMITER",
        "type": "ratelimit",
        "namespace_id": "1001",
        "simple": { "limit": 10, "period": 60 }
      }
    ]
  }
```

주의: `unsafe` 바인딩 추가 후 `npm test`가 바인딩 미지원으로 실패하면, 테스트는 wrangler 설정을 그대로 읽으므로 `vitest.config.ts`의 `poolOptions.workers`에 `miniflare: { unsafeBindings: [] }`가 아니라 **wrangler config에서 분리**하는 방식으로 해결한다: `wrangler.jsonc`에서 `unsafe` 블록을 제거하고, 대신 배포용 환경에만 두기 위해 `"env": { "production": { "unsafe": { ... } } }`로 옮긴 뒤 배포는 `wrangler deploy --env production`으로 한다. 코드가 `env.RATE_LIMITER`를 옵셔널로 다루므로 어느 쪽이든 동작한다.

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test`
Expected: 전체 PASS (지금까지의 테스트 모두)

- [ ] **Step 5: 커밋**

```bash
git add src/index.ts wrangler.jsonc test/worker.spec.ts
git commit -m "feat: /api/extract 엔드포인트 및 rate limit 바인딩"
```

---

### Task 8: 프론트엔드 단일 페이지 UI + README

**Files:**
- Modify: `public/index.html` (플레이스홀더 교체)
- Create: `public/style.css`, `public/app.js`
- Create: `README.md`

**Interfaces:**
- Consumes: `POST /api/extract` (Task 7) — 성공 `{ title, author?, publishedAt?, source, blocks }`, 실패 `{ error: { code, message } }`
- Produces: 사용자용 단일 페이지 UI

- [ ] **Step 1: 프론트엔드 작성**

`public/index.html`:
```html
<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>텍스트 추출기</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <main class="container">
    <header class="hero">
      <h1>텍스트 추출기</h1>
      <p class="subtitle">웹 페이지 주소를 붙여넣으면 본문 텍스트만 깔끔하게 추출해요.</p>
    </header>

    <form id="extract-form" class="input-row">
      <input
        id="url-input"
        type="url"
        placeholder="https://blog.naver.com/..."
        autocomplete="off"
        required
      >
      <button id="submit-btn" type="submit">추출</button>
    </form>

    <div id="status" class="status" hidden></div>

    <article id="result" class="result" hidden>
      <div class="result-toolbar">
        <button id="copy-btn" type="button">전체 복사</button>
      </div>
      <h2 id="result-title"></h2>
      <p id="result-meta" class="meta"></p>
      <div id="result-body"></div>
    </article>

    <footer class="footer">
      <p>추출된 콘텐츠의 저작권은 원 저작자에게 있습니다. 이 서비스는 결과를 저장하지 않습니다.</p>
    </footer>
  </main>
  <script src="/app.js"></script>
</body>
</html>
```

`public/style.css`:
```css
* { box-sizing: border-box; margin: 0; padding: 0; }

:root {
  --bg: #f7f7f5;
  --surface: #ffffff;
  --text: #1a1a1a;
  --muted: #6b6b6b;
  --accent: #2563eb;
  --border: #e2e2df;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #121212;
    --surface: #1e1e1e;
    --text: #ececec;
    --muted: #9a9a9a;
    --accent: #60a5fa;
    --border: #333333;
  }
}

body {
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo",
    "Pretendard", "Noto Sans KR", sans-serif;
  line-height: 1.7;
}

.container { max-width: 720px; margin: 0 auto; padding: 48px 20px 80px; }
.hero { text-align: center; margin-bottom: 32px; }
.hero h1 { font-size: 1.8rem; margin-bottom: 8px; }
.subtitle { color: var(--muted); }

.input-row { display: flex; gap: 8px; }
#url-input {
  flex: 1;
  padding: 12px 16px;
  font-size: 1rem;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text);
}
#url-input:focus { outline: 2px solid var(--accent); border-color: transparent; }

button {
  padding: 12px 20px;
  font-size: 1rem;
  border: none;
  border-radius: 10px;
  background: var(--accent);
  color: #fff;
  cursor: pointer;
}
button:disabled { opacity: 0.5; cursor: default; }

.status { margin-top: 20px; padding: 14px 16px; border-radius: 10px; background: var(--surface); border: 1px solid var(--border); }
.status.error { color: #dc2626; }

.result { margin-top: 28px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 28px; }
.result-toolbar { display: flex; justify-content: flex-end; margin-bottom: 12px; }
#copy-btn { background: transparent; color: var(--accent); border: 1px solid var(--border); padding: 6px 14px; font-size: 0.85rem; }
.result h2 { margin-bottom: 6px; }
.meta { color: var(--muted); font-size: 0.85rem; margin-bottom: 20px; }
.meta a { color: var(--muted); }

#result-body p { margin-bottom: 1em; }
#result-body h3, #result-body h4 { margin: 1.4em 0 0.5em; }
#result-body ul, #result-body ol { margin: 0 0 1em 1.4em; }
#result-body blockquote {
  border-left: 3px solid var(--accent);
  padding-left: 14px;
  color: var(--muted);
  margin-bottom: 1em;
}
.image-placeholder {
  display: block;
  text-align: center;
  color: var(--muted);
  background: var(--bg);
  border: 1px dashed var(--border);
  border-radius: 8px;
  padding: 10px;
  margin-bottom: 1em;
  font-size: 0.85rem;
}

.footer { margin-top: 48px; text-align: center; color: var(--muted); font-size: 0.8rem; }

@media (max-width: 480px) {
  .input-row { flex-direction: column; }
  .container { padding-top: 32px; }
}
```

`public/app.js`:
```js
const form = document.getElementById("extract-form");
const input = document.getElementById("url-input");
const submitBtn = document.getElementById("submit-btn");
const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");
const titleEl = document.getElementById("result-title");
const metaEl = document.getElementById("result-meta");
const bodyEl = document.getElementById("result-body");
const copyBtn = document.getElementById("copy-btn");

let currentPlainText = "";

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = input.value.trim();
  if (!url) return;

  setStatus("추출하는 중...", false);
  resultEl.hidden = true;
  submitBtn.disabled = true;

  try {
    const res = await fetch("/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus(data.error?.message ?? "추출 중 오류가 발생했어요", true);
      return;
    }
    renderResult(data, url);
    statusEl.hidden = true;
  } catch {
    setStatus("서버에 연결할 수 없어요", true);
  } finally {
    submitBtn.disabled = false;
  }
});

function setStatus(message, isError) {
  statusEl.hidden = false;
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
}

function renderResult(data, originalUrl) {
  titleEl.textContent = data.title || "(제목 없음)";

  metaEl.textContent = "";
  const parts = [data.author, data.publishedAt].filter(Boolean).join(" · ");
  if (parts) metaEl.append(parts + " · ");
  const link = document.createElement("a");
  link.href = originalUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = `원본 보기 (${data.source})`;
  metaEl.append(link);

  bodyEl.textContent = "";
  const plainLines = [data.title || ""];
  for (const block of data.blocks) {
    bodyEl.append(renderBlock(block));
    plainLines.push(blockToPlainText(block));
  }
  currentPlainText = plainLines.filter(Boolean).join("\n\n");
  resultEl.hidden = false;
}

// textContent만 사용해 렌더링 — 원본 HTML을 삽입하지 않으므로 XSS 안전
function renderBlock(block) {
  switch (block.type) {
    case "heading": {
      const level = Math.min(Math.max(block.level + 1, 3), 6);
      const h = document.createElement(`h${level}`);
      h.textContent = block.text;
      return h;
    }
    case "list": {
      const list = document.createElement(block.ordered ? "ol" : "ul");
      for (const item of block.items) {
        const li = document.createElement("li");
        li.textContent = item;
        list.append(li);
      }
      return list;
    }
    case "quote": {
      const q = document.createElement("blockquote");
      q.textContent = block.text;
      return q;
    }
    case "image": {
      const span = document.createElement("span");
      span.className = "image-placeholder";
      span.textContent = `[이미지 ${block.index}]`;
      return span;
    }
    default: {
      const p = document.createElement("p");
      p.textContent = block.text;
      return p;
    }
  }
}

function blockToPlainText(block) {
  switch (block.type) {
    case "list":
      return block.items.map((item) => `- ${item}`).join("\n");
    case "image":
      return `[이미지 ${block.index}]`;
    default:
      return block.text;
  }
}

copyBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(currentPlainText);
    copyBtn.textContent = "복사됨!";
  } catch {
    copyBtn.textContent = "복사 실패";
  }
  setTimeout(() => (copyBtn.textContent = "전체 복사"), 1500);
});
```

- [ ] **Step 2: 정적 페이지 서빙 테스트 확인**

Run: `npm test -- test/worker.spec.ts`
Expected: PASS — 기존 "serves static index page" 테스트가 새 index.html에도 통과 (`<!doctype html>` 포함)

- [ ] **Step 3: 로컬 수동 검증**

Run: `npx wrangler dev` (백그라운드로 띄운 뒤)
```bash
curl -s http://localhost:8787/api/extract \
  -X POST -H 'content-type: application/json' \
  -d '{"url":"http://localhost/"}'
```
Expected: `{"error":{"code":"INVALID_URL","message":"올바른 웹 주소를 입력해주세요"}}`

브라우저에서 `http://localhost:8787` 접속 → URL 입력창·버튼·푸터 고지문 확인. 실제 네이버 블로그 URL 하나로 추출 동작 확인 (예: 공개 블로그 글).

- [ ] **Step 4: README 작성**

`README.md`:
```markdown
# page-text-extractor

URL을 붙여넣으면 해당 페이지의 본문 텍스트만 추출해 보여주는 단일 페이지 서비스.
네이버 블로그는 전용 추출기로, 그 외 사이트는 Mozilla Readability로 추출한다.

## 특징

- 추출 결과를 저장·캐싱하지 않음 (실시간 추출, 요청자에게만 표시)
- 이미지는 추출하지 않고 `[이미지 N]` 위치 표시만
- SSRF 방어(내부 IP 차단), 10초 타임아웃, 5MB 크기 제한, IP당 rate limit

## 개발

```bash
npm install
npm test        # 테스트
npm run dev     # 로컬 개발 서버 (http://localhost:8787)
npm run deploy  # Cloudflare 배포
```

## 구조

- `src/index.ts` — Worker 엔트리 (정적 자산 + `POST /api/extract`)
- `src/extract.ts` — 추출 오케스트레이터 (네이버/범용 라우팅)
- `src/extractors/naver.ts` — 네이버 블로그 전용 추출기
- `src/extractors/generic.ts` — Readability 범용 추출기
- `src/fetchPage.ts` — 안전한 대상 페이지 fetch
- `src/validate.ts` — URL 검증 (SSRF 방어)
- `src/blocks.ts` — DOM → 구조화 블록 변환
- `public/` — 단일 페이지 프론트엔드
```

- [ ] **Step 5: 전체 테스트 및 커밋**

Run: `npm test`
Expected: 전체 PASS

```bash
git add public/ README.md
git commit -m "feat: 단일 페이지 프론트엔드 UI 및 README"
```
