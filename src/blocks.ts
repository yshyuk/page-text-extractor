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
  const getVisibleText = (el: Element): string => {
    let out = "";
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === 3) {
        out += node.textContent ?? "";
      } else if (node.nodeType === 1) {
        const child = node as Element;
        if (SKIP_TAGS.has(child.tagName.toLowerCase())) continue;
        out += getVisibleText(child);
      }
    }
    return out;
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
        flushBuffer();
        emitImagesWithin(elChild);
        const text = cleanText(getVisibleText(elChild));
        if (text) blocks.push({ type: "heading", level: Number(tag[1]), text });
      } else if (tag === "p") {
        flushBuffer();
        emitImagesWithin(elChild);
        pushParagraph(getVisibleText(elChild));
      } else if (tag === "ul" || tag === "ol") {
        flushBuffer();
        emitImagesWithin(elChild);
        const items = Array.from(elChild.querySelectorAll("li"))
          .map((li) => cleanText(getVisibleText(li)))
          .filter((t) => t.length > 0);
        if (items.length) blocks.push({ type: "list", ordered: tag === "ol", items });
      } else if (tag === "blockquote") {
        flushBuffer();
        emitImagesWithin(elChild);
        const text = cleanText(getVisibleText(elChild));
        if (text) blocks.push({ type: "quote", text });
      } else if (tag === "img" || INLINE_TAGS.has(tag)) {
        // 단독 이미지 / 인라인 요소 — 버퍼에 모아뒀다가 문서 순서대로 문단화
        buffer.push(elChild);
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
