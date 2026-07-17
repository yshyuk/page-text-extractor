import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { cleanText, elementToBlocks, type ExtractResult } from "../blocks";
import { ExtractError } from "../errors";

const EMPTY = () =>
  new ExtractError("EMPTY_CONTENT", 422, "이 페이지에서는 본문을 찾지 못했어요");

// Readability의 charThreshold 옵션: 그러나 Readability 내부적으로는 이 값보다
// 짧은 본문을 찾아도 "그동안 찾은 것 중 가장 긴 후보가 있으면" 그걸 그대로
// 반환해버린다 (charThreshold는 재시도를 유발할 뿐, 최종 폴백을 막지 못함).
// 그래서 `<a>링크</a>` 한 줄짜리 페이지도 article.content가 non-null로 나온다.
// 우리 쪽에서 article.length(추출된 텍스트 길이)를 같은 기준으로 다시 검사해
// 그런 트리비얼한 결과를 EMPTY_CONTENT로 걸러낸다.
const CHAR_THRESHOLD = 100;

export function extractGeneric(html: string, url: string): ExtractResult {
  // linkedom(0.18) 타입 선언은 parseHTML(html)만 지원하며 location 옵션이 없다.
  // Readability는 baseURI 없이도 동작하고, 이 추출기는 링크를 절대경로화하지
  // 않으므로 두 번째 인자 없이 호출한다. url은 시그니처만 유지하고 사용하지 않는다.
  void url;
  const { document } = parseHTML(html);

  let article: {
    title?: string | null;
    byline?: string | null;
    content?: string | null;
    textContent?: string | null;
    length?: number | null;
    publishedTime?: string | null;
  } | null = null;
  try {
    // linkedom의 Document는 Readability가 요구하는 DOM 서브셋을 충족한다
    article = new Readability(document as unknown as Document, {
      charThreshold: CHAR_THRESHOLD,
    }).parse();
  } catch {
    throw EMPTY();
  }
  if (!article?.content) throw EMPTY();
  if ((article.length ?? 0) < CHAR_THRESHOLD) throw EMPTY();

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
