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

  // linkedom의 Document는 Readability가 요구하는 DOM 서브셋을 충족한다.
  // parse()는 "본문 없음"을 예외가 아니라 null 반환으로 표현하므로 여기서는
  // try/catch로 감싸지 않는다 — 여기서 던지는 예외는 linkedom/Readability의
  // DOM API 불일치, 내부 버그 등 진짜 예상치 못한 오류이며, EMPTY_CONTENT(422)로
  // 뭉뚱그리지 않고 그대로 전파해 Worker 핸들러가 500(INTERNAL)으로 처리하게 한다.
  const article: {
    title?: string | null;
    byline?: string | null;
    content?: string | null;
    textContent?: string | null;
    length?: number | null;
    publishedTime?: string | null;
  } | null = new Readability(document as unknown as Document, {
    charThreshold: CHAR_THRESHOLD,
  }).parse();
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
