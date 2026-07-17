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
