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

    const directItems = Array.from(listEl.children).filter(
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
    let buffer: Node[] = [];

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
