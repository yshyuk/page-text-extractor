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
