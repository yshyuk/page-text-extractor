import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { elementToBlocks, cleanText, type Element } from "../src/blocks";

// 타입 전용 변경: 예전에는 워크스루타입스(@cloudflare/workers-types)의 앰비언트 Element를
// 가리켰는데, blocks.ts가 linkedom의 실제 Element 타입을 쓰도록 바뀌면서 그 둘이 서로 다른
// (호환되지 않는) 타입이 됐다. elementToBlocks에 실제로 넘기는 값과 같은 타입으로 맞춘다 —
// 테스트 로직/단정문은 그대로다.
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

  // Regression: Finding 1 — bare text / inline runs mixed with a block-level
  // sibling used to be dropped entirely instead of becoming their own paragraph.
  it("keeps bare text and inline content that precedes a block-level sibling", () => {
    const blocks = elementToBlocks(
      rootOf(`<div>텍스트<b>강조</b><p>문단</p></div>`),
    );
    expect(blocks).toEqual([
      { type: "paragraph", text: "텍스트강조" },
      { type: "paragraph", text: "문단" },
    ]);
  });

  it("keeps a lone inline element's text that precedes a block-level sibling", () => {
    const blocks = elementToBlocks(
      rootOf(`<div><span>중요:</span><p>내용</p></div>`),
    );
    expect(blocks).toEqual([
      { type: "paragraph", text: "중요:" },
      { type: "paragraph", text: "내용" },
    ]);
  });

  // Regression: Finding 2 — only <p> scanned for nested images; other block
  // types silently dropped the image and desynced every later index.
  it("extracts an image nested inside a blockquote, before the quote text", () => {
    const blocks = elementToBlocks(
      rootOf(`<blockquote>인용 <img src="q.jpg"> 텍스트</blockquote>`),
    );
    expect(blocks).toEqual([
      { type: "image", index: 1 },
      { type: "quote", text: "인용 텍스트" },
    ]);
  });

  it("extracts an image nested inside a heading, before the heading text", () => {
    const blocks = elementToBlocks(rootOf(`<h2>제목 <img src="h.jpg"></h2>`));
    expect(blocks).toEqual([
      { type: "image", index: 1 },
      { type: "heading", level: 2, text: "제목" },
    ]);
  });

  it("extracts an image nested inside a list item, before the list block", () => {
    const blocks = elementToBlocks(
      rootOf(`<ul><li>항목1</li><li>이미지<img src="l.jpg"></li></ul>`),
    );
    expect(blocks).toEqual([
      { type: "image", index: 1 },
      { type: "list", ordered: false, items: ["항목1", "이미지"] },
    ]);
  });

  // Design decision: an image inside an inline element within a bare
  // text/inline run (e.g. <a><img></a>) is emitted before the merged
  // paragraph, same convention as images nested in <p>.
  it("extracts an image nested inside an inline element within a text run", () => {
    const blocks = elementToBlocks(
      rootOf(`<div>텍스트<a><img src="a.jpg"></a>이후</div>`),
    );
    expect(blocks).toEqual([
      { type: "image", index: 1 },
      { type: "paragraph", text: "텍스트이후" },
    ]);
  });

  it("numbers images across mixed text runs and blocks in document order", () => {
    const blocks = elementToBlocks(
      rootOf(
        `<div>앞<img src="1.jpg">뒤</div><blockquote>인용<img src="2.jpg"></blockquote>`,
      ),
    );
    expect(blocks).toEqual([
      { type: "image", index: 1 },
      { type: "paragraph", text: "앞뒤" },
      { type: "image", index: 2 },
      { type: "quote", text: "인용" },
    ]);
  });

  // Regression: Fix round 2, bug 1 — <script> source text was walked into as
  // a generic container and its text node flushed as a paragraph, leaking
  // raw JS into the extracted body text.
  it("does not render <script> source code as body text", () => {
    const blocks = elementToBlocks(
      rootOf(`<p>본문</p><script>var secret = "eval me";</script>`),
    );
    expect(blocks).toEqual([{ type: "paragraph", text: "본문" }]);
  });

  // Regression: Fix round 2, bug 2 — same mechanism as bug 1, but for <style>.
  it("does not render <style> CSS as body text", () => {
    const blocks = elementToBlocks(
      rootOf(`<style>.a{color:red}</style><p>본문</p>`),
    );
    expect(blocks).toEqual([{ type: "paragraph", text: "본문" }]);
  });

  // Regression: Fix round 2, bug 3 — Naver commonly emits a lazy-loaded
  // <img data-src> plus a <noscript><img src></noscript> fallback for the
  // *same* visual image; both used to be counted, double-numbering images
  // and desyncing every later index.
  it("does not double-count a <noscript> lazy-load fallback image", () => {
    const blocks = elementToBlocks(
      rootOf(
        `<img data-src="real.jpg"><noscript><img src="real.jpg"></noscript><p>뒤</p>`,
      ),
    );
    expect(blocks).toEqual([
      { type: "image", index: 1 },
      { type: "paragraph", text: "뒤" },
    ]);
  });

  // Regression: Fix round 2 — an <img> inside <noscript> must not be counted
  // even when reached indirectly via emitImagesWithin's querySelectorAll("img")
  // scan from an ancestor block element (blockquote here), not just when
  // <noscript> itself is a direct sibling in the container/recursion path.
  it("does not count an <img> inside <noscript> reached via querySelectorAll from an ancestor block", () => {
    const blocks = elementToBlocks(
      rootOf(
        `<blockquote>인용<noscript><img src="n.jpg"></noscript></blockquote><p><img src="real.jpg"></p>`,
      ),
    );
    expect(blocks).toEqual([
      { type: "quote", text: "인용" },
      { type: "image", index: 1 },
    ]);
  });

  // Regression: Fix round 3 — script/style nested *directly inside* a
  // text-bearing block (p/blockquote/li) leaked their raw source into that
  // block's text, because those branches read el.textContent directly, and
  // textContent aggregates every descendant text node including skip-tag
  // subtrees. Fix round 2 only closed the sibling/querySelectorAll paths.
  it("does not leak <script> source nested inside a <p> into the paragraph text", () => {
    const blocks = elementToBlocks(
      rootOf(`<p>본문<script>var s="leak";</script></p>`),
    );
    expect(blocks).toEqual([{ type: "paragraph", text: "본문" }]);
  });

  it("does not leak <style> CSS nested inside a <blockquote> into the quote text", () => {
    const blocks = elementToBlocks(
      rootOf(`<blockquote>인용<style>.a{color:red}</style></blockquote>`),
    );
    expect(blocks).toEqual([{ type: "quote", text: "인용" }]);
  });

  it("does not leak <script> source nested inside an <li> into the list item text", () => {
    const blocks = elementToBlocks(
      rootOf(`<ul><li>텍스트<script>x</script></li></ul>`),
    );
    expect(blocks).toEqual([
      { type: "list", ordered: false, items: ["텍스트"] },
    ]);
  });

  // Regression: Fix round 4, bug 1 — an INLINE_TAGS wrapper (<a>, <span>, ...)
  // containing block-level descendants used to be pushed whole into the
  // inline buffer and flattened by getVisibleText, merging separate
  // paragraphs/headings/lists into one run-on paragraph.
  it("splits an <a> wrapping two <p> siblings into two separate paragraphs", () => {
    const blocks = elementToBlocks(
      rootOf(`<a href="#"><p>문단하나</p><p>문단둘</p></a>`),
    );
    expect(blocks).toEqual([
      { type: "paragraph", text: "문단하나" },
      { type: "paragraph", text: "문단둘" },
    ]);
  });

  it("splits an <a> wrapping an <h3> and a <ul> into a heading block and a list block", () => {
    const blocks = elementToBlocks(
      rootOf(
        `<a href="#"><h3>카드제목</h3><ul><li>항목1</li><li>항목2</li></ul></a>`,
      ),
    );
    expect(blocks).toEqual([
      { type: "heading", level: 3, text: "카드제목" },
      { type: "list", ordered: false, items: ["항목1", "항목2"] },
    ]);
  });

  it("still buffers an inline element with no block descendants as before", () => {
    const blocks = elementToBlocks(
      rootOf(`<div>텍스트<a href="#">링크</a>이후</div>`),
    );
    expect(blocks).toEqual([{ type: "paragraph", text: "텍스트링크이후" }]);
  });

  // Regression: Fix round 4, bug 2 — the ul/ol branch used
  // querySelectorAll("li"), which reaches through nested lists, so a
  // sub-list's <li> was double-counted: once merged into its parent <li>'s
  // text with no separator, and again as a bogus top-level item.
  it("does not duplicate or run together items from a nested list", () => {
    const blocks = elementToBlocks(
      rootOf(`<ol><li>1<ul><li>1a</li><li>1b</li></ul></li><li>2</li></ol>`),
    );
    expect(blocks).toEqual([
      { type: "list", ordered: true, items: ["1", "2"] },
      { type: "list", ordered: false, items: ["1a", "1b"] },
    ]);
  });
});
