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
