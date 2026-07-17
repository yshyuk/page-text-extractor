import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { cleanText, elementToBlocks, type Document, type ExtractResult } from "../blocks";
import { ExtractError } from "../errors";

// @mozilla/readability의 타입 선언은 Readability 생성자의 첫 인자를 표준 lib.dom.d.ts의
// 전역 Document로 선언한다. 이 프로젝트는 tsconfig에 "dom" lib을 추가하지 않으므로(추가하면
// src/index.ts, src/fetchPage.ts 같은 Worker 코드가 window/document 등 런타임에 실제로
// 존재하지 않는 브라우저 전역까지 타입상 받아들이게 된다) 전역 이름 `Document`는 애초에
// 해석되지 않는다. 그 미해석 전역 이름을 우리 코드에서 직접 언급하는 대신, Readability
// 생성자가 실제로 선언한 파라미터 타입을 ConstructorParameters로 그대로 가져와 사용한다 —
// linkedom Document와 Readability가 기대하는 DOM Document, 두 DOM 타입 세계가 만나는
// 지점임을 그대로 드러내면서도 존재하지 않는 이름을 새로 만들어내지 않는다.
type ReadabilityDocument = ConstructorParameters<typeof Readability>[0];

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
  const document: Document = parseHTML(html).document;

  // linkedom의 Document는 Readability가 요구하는 DOM 서브셋을 충족한다. 아래 캐스트는
  // linkedom Document → Readability가 기대하는 DOM Document 사이의 경계에서만 쓰인다
  // (타입 출처는 위 ReadabilityDocument 주석 참고). parse()는 "본문 없음"을 예외가 아니라
  // null 반환으로 표현하므로 여기서는 try/catch로 감싸지 않는다 — 여기서 던지는 예외는
  // linkedom/Readability의 DOM API 불일치, 내부 버그 등 진짜 예상치 못한 오류이며,
  // EMPTY_CONTENT(422)로 뭉뚱그리지 않고 그대로 전파해 Worker 핸들러가 500(INTERNAL)으로
  // 처리하게 한다.
  const article: {
    title?: string | null;
    byline?: string | null;
    content?: string | null;
    textContent?: string | null;
    length?: number | null;
    publishedTime?: string | null;
  } | null = new Readability(document as unknown as ReadabilityDocument, {
    charThreshold: CHAR_THRESHOLD,
  }).parse();
  if (!article?.content) throw EMPTY();
  if ((article.length ?? 0) < CHAR_THRESHOLD) throw EMPTY();

  const contentDoc: Document = parseHTML(`<div id="root">${article.content}</div>`).document;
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
