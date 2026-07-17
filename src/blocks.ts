// 이 파일이 실제로 다루는 DOM 객체는 linkedom(parseHTML)이 만든 것들이다.
// 그런데 linkedom 패키지가 공개 export("linkedom")로 내보내는 Element/Node/Document는
// 실제 DOM 메서드가 전혀 없는 빈 "facade" 함수 타입(예: `function Element(): void`)이라
// querySelectorAll/childNodes/children 같은 멤버가 잡히지 않는다. 진짜 구조(ParentNode
// 믹스인을 통해 querySelectorAll/children/closest 등을 갖는 클래스)를 가진 선언은
// linkedom의 package.json "exports" 맵에 노출되지 않은 내부 경로(types/esm/interface/*)에
// 있어서, 상대 경로로 직접 가져온다.
//
// 주의: 이 내부 .d.ts들 자신은 `@implements globalThis.Element` 같은 JSDoc으로
// lib.dom.d.ts의 전역 타입을 참조하도록 작성돼 있다. 이 프로젝트는 tsconfig에 "dom" lib을
// 추가하지 않으므로(추가하면 src/index.ts, src/fetchPage.ts 같은 Worker 코드가 window/document
// 등 런타임에 실제로 존재하지 않는 브라우저 전역까지 타입상 허용해버린다) 그 참조들은 내부적으로
// 깨져 있다. 하지만 tsconfig의 "skipLibCheck": true가 .d.ts 파일 내부 오류 검사 자체를
// 건너뛰므로, 그 오류들은 드러나지 않고 이 파일들이 실제로 선언하는 구조적 타입(멤버 목록)만
// 그대로 가져다 쓸 수 있다. 타입 전용(import type) import라 런타임 동작에는 전혀 영향이 없다.
import type { Element } from "../node_modules/linkedom/types/esm/interface/element.js";
import type { Node } from "../node_modules/linkedom/types/esm/interface/node.js";
import type { Document } from "../node_modules/linkedom/types/esm/interface/document.js";

// 다른 모듈(extractors/*)이 각자 이 fragile한 상대 경로를 반복하지 않도록 여기서 재수출한다.
export type { Element, Node, Document };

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

// 사용자에게 보이는 본문이 절대 아닌 요소 — 순회 자체에서 완전히 제외한다.
// (텍스트로도, 이미지 카운트로도 절대 기여하지 않아야 함)
const SKIP_TAGS = new Set(["script", "style", "noscript", "template"]);
const SKIP_SELECTOR = Array.from(SKIP_TAGS).join(", ");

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

  const pushImage = () => {
    blocks.push({ type: "image", index: ++imageIndex });
  };

  // el 자손에 있는 모든 img를 문서 순서대로 image 블록으로 방출.
  // (기존 규칙: 블록 안에 이미지가 있으면 그 블록의 텍스트보다 먼저 나온다)
  // querySelectorAll은 script/style/noscript/template 내부까지 뚫고 들어가므로,
  // (예: <noscript><img></noscript> lazy-load 대체 이미지) 그런 img는 제외한다.
  const emitImagesWithin = (el: Element) => {
    for (const img of Array.from(el.querySelectorAll("img"))) {
      if (img.closest(SKIP_SELECTOR)) continue;
      pushImage();
    }
  };

  // el의 텍스트를 textContent처럼 이어붙이되, script/style/noscript/template
  // 서브트리는 통째로 제외한다. p/heading/blockquote/li가 블록 텍스트를 뽑을 때
  // "el.textContent"를 직접 쓰면 그 안에 중첩된 skip 태그의 원문(JS/CSS 등)까지
  // 그대로 섞여 들어오므로, 그 대신 항상 이 함수를 사용한다.
  // excludeTags를 주면 그 태그의 서브트리도 함께 제외한다 — 리스트 아이템 텍스트를
  // 뽑을 때 중첩된 ul/ol을 흡수하지 않기 위해 사용(Fix round 4, bug 2).
  const getVisibleText = (el: Element, excludeTags?: Set<string>): string => {
    let out = "";
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === 3) {
        out += node.textContent ?? "";
      } else if (node.nodeType === 1) {
        const child = node as Element;
        const tag = child.tagName.toLowerCase();
        if (SKIP_TAGS.has(tag) || excludeTags?.has(tag)) continue;
        out += getVisibleText(child, excludeTags);
      }
    }
    return out;
  };

  const isInlineTag = (tag: string): boolean => tag === "img" || INLINE_TAGS.has(tag);

  // 인라인 태그(a, span 등)가 그 안에 블록 레벨 자손(p, h1-6, ul/ol, blockquote,
  // div 같은 컨테이너 등)을 포함하는지 검사한다 (Fix round 4, bug 1). 인라인
  // 자손은 재귀적으로 뚫고 들어가 확인한다 (예: <a><span><p>...</p></span></a>).
  // script/style 등은 애초에 "보이는 콘텐츠"가 아니므로 판단에서 제외한다.
  const hasBlockDescendant = (el: Element): boolean => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      if (SKIP_TAGS.has(tag)) continue;
      if (!isInlineTag(tag)) return true;
      if (hasBlockDescendant(child)) return true;
    }
    return false;
  };

  const NESTED_LIST_TAGS = new Set(["ul", "ol"]);

  // ul/ol을 하나의 list 블록으로 방출한다. 중첩된 ul/ol은:
  //  1) 부모 <li>의 아이템 텍스트에 흡수되지 않도록 제외하고 (getVisibleText의
  //     excludeTags),
  //  2) 별도의 list 블록으로, 부모 리스트 블록 바로 다음에 문서에 나타나는
  //     순서대로 재귀 방출한다.
  // 블록 모델(Block 타입)에 중첩 깊이를 표현할 필드가 없으므로, "부모 리스트
  // 전체를 하나의 완결된 블록으로 먼저 내보내고, 그 안에 있던 하위 리스트들을
  // 뒤이어 순서대로 내보낸다"는 규칙을 채택했다 — 아이템 배열 자체를 뒤섞거나
  // 아이템 문자열 안에 억지로 합치는 것보다 손실이 적고, 기존 "리스트 = 1블록"
  // 모델과 자연스럽게 맞아떨어진다.
  const processList = (listEl: Element, ordered: boolean) => {
    // 이미지: querySelectorAll은 중첩 리스트 내부까지 뚫고 들어가므로, 가장
    // 가까운 ul/ol 조상이 지금 처리 중인 listEl 자신인 이미지만 여기서 방출한다.
    // 중첩 리스트에 속한 이미지는 그 리스트를 재귀 처리할 때 방출되어, 이미지가
    // 중복 계산되지 않는다.
    for (const img of Array.from(listEl.querySelectorAll("img"))) {
      if (img.closest(SKIP_SELECTOR)) continue;
      if (img.closest("ul, ol") !== listEl) continue;
      pushImage();
    }

    // listEl.children는 실제로는 concrete한 linkedom NodeList(=Array<any>)라 Array.from()이
    // any[]를 돌려주지만, 그 상태로 li.children을 다시 Array.from()에 넘기면(위 for 루프)
    // 인자 타입이 정확히 `any`(구체 타입이 아님)라 제네릭 추론이 unknown[]으로 빠진다.
    // 여기서 Element[]로 명시해두면 li가 Element로 좁혀져 그 문제가 연쇄되지 않는다.
    const directItems: Element[] = Array.from(listEl.children).filter(
      (c) => c.tagName.toLowerCase() === "li",
    );

    const items = directItems
      .map((li) => cleanText(getVisibleText(li, NESTED_LIST_TAGS)))
      .filter((t) => t.length > 0);
    if (items.length) blocks.push({ type: "list", ordered, items });

    for (const li of directItems) {
      for (const nested of Array.from(li.children)) {
        const nestedTag = nested.tagName.toLowerCase();
        if (nestedTag === "ul" || nestedTag === "ol") {
          processList(nested, nestedTag === "ol");
        }
      }
    }
  };

  const walk = (el: Element) => {
    // 블록 요소를 만나기 전까지의 텍스트 노드 + 인라인 요소(및 그 안의 단독 이미지)를
    // 문서 순서대로 모아두는 버퍼. 블록 요소를 만나거나 순회가 끝나면 하나의 문단으로 flush.
    // 버퍼에는 순수 텍스트 노드(Node)와 인라인 요소(Element)가 섞여 들어온다.
    // linkedom의 실제 선언에서는 ParentNode.contains(node)가 필수 인자를 받도록
    // 재선언되어 있어 Node.contains()(무인자)와 시그니처가 어긋나고, 그 결과 TS 구조적
    // 타이핑상 Element가 Node에 대입 불가능하다고 판단된다(우리는 contains()를 전혀 쓰지
    // 않으므로 실제로는 무해한 linkedom 자체의 타입 선언 불일치). Node만으로 선언하면
    // Element를 담을 때마다 이 문제에 부딪히므로, 실제로 들어오는 두 가지 타입을 그대로
    // 합집합으로 선언한다.
    let buffer: (Node | Element)[] = [];

    const flushBuffer = () => {
      if (buffer.length === 0) return;
      // 버퍼 안(직접 혹은 인라인 요소에 중첩되어)에 있는 이미지를 먼저 방출 —
      // p/heading/quote/list와 동일하게 "이미지가 텍스트보다 먼저" 규칙을 적용.
      for (const node of buffer) {
        if (node.nodeType !== 1) continue;
        const elNode = node as Element;
        if (elNode.tagName.toLowerCase() === "img") {
          pushImage();
        } else {
          emitImagesWithin(elNode);
        }
      }
      const text = buffer
        .map((n) => (n.nodeType === 3 ? n.textContent ?? "" : getVisibleText(n as Element)))
        .join("");
      pushParagraph(text);
      buffer = [];
    };

    // heading / p / blockquote 세 분기가 공유하던 "버퍼 flush → 내부 이미지 방출 →
    // 텍스트 추출/블록 생성" 반복 패턴을 하나로 묶은 헬퍼 (list는 processList로
    // 별도 분리되어 있어 여기 포함하지 않음).
    const flushThenEmit = (elChild: Element, build: () => void) => {
      flushBuffer();
      emitImagesWithin(elChild);
      build();
    };

    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3) {
        // 순수 텍스트 노드 — 인라인 런 버퍼에 추가 (부모 레벨에서 처리)
        buffer.push(child);
        continue;
      }
      if (child.nodeType !== 1) continue; // 주석 등은 무시

      const elChild = child as Element;
      const tag = elChild.tagName.toLowerCase();

      if (SKIP_TAGS.has(tag)) {
        // script/style/noscript/template — 서브트리 전체를 완전히 건너뜀.
        // 버퍼에도 넣지 않고, 재귀도 하지 않고, 이미지 카운트도 하지 않는다.
        continue;
      } else if (/^h[1-6]$/.test(tag)) {
        flushThenEmit(elChild, () => {
          const text = cleanText(getVisibleText(elChild));
          if (text) blocks.push({ type: "heading", level: Number(tag[1]), text });
        });
      } else if (tag === "p") {
        flushThenEmit(elChild, () => pushParagraph(getVisibleText(elChild)));
      } else if (tag === "ul" || tag === "ol") {
        flushBuffer();
        processList(elChild, tag === "ol");
      } else if (tag === "blockquote") {
        flushThenEmit(elChild, () => {
          const text = cleanText(getVisibleText(elChild));
          if (text) blocks.push({ type: "quote", text });
        });
      } else if (tag === "img" || INLINE_TAGS.has(tag)) {
        if (tag !== "img" && hasBlockDescendant(elChild)) {
          // 블록 콘텐츠를 담은 인라인 래퍼(예: <a><p>...</p></a>, 링크로 감싼
          // "관련 글" 카드 등) — 통째로 버퍼링하면 flushBuffer가 getVisibleText로
          // 평탄화해서 문단 경계가 사라진 채 하나로 뭉개진다 (Fix round 4, bug 1).
          // 그래서 지금까지 모인 버퍼를 먼저 flush하고, 안으로 재귀해 블록
          // 경계를 그대로 살린다.
          flushBuffer();
          walk(elChild);
        } else {
          // 단독 이미지 / 블록 콘텐츠 없는 인라인 요소 — 버퍼에 모아뒀다가 문서 순서대로 문단화
          buffer.push(elChild);
        }
      } else {
        // 컨테이너(div 등) — 지금까지 모인 인라인 런을 먼저 flush한 뒤 재귀
        flushBuffer();
        walk(elChild);
      }
    }

    flushBuffer();
  };

  walk(root);
  return blocks;
}
