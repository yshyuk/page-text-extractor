import { Readability } from "@mozilla/readability";
import { describe, expect, it, vi } from "vitest";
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

  it("propagates an unexpected parse() failure instead of masking it as EMPTY_CONTENT", () => {
    // linkedom/Readability DOM API 불일치 등으로 parse()가 예기치 않게 throw하는 상황을 재현.
    // 이런 경우는 "본문 없음"(422)이 아니라 진짜 오류(500)로 전파되어야 한다.
    const parseSpy = vi.spyOn(Readability.prototype, "parse").mockImplementation(() => {
      throw new TypeError("boom: unexpected DOM API mismatch");
    });
    try {
      expect(() =>
        extractGeneric(ARTICLE_HTML, "https://news.example.com/article/1"),
      ).toThrow(TypeError);
    } finally {
      parseSpy.mockRestore();
    }
  });
});
