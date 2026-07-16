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
