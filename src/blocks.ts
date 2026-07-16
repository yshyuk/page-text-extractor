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

  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        const text = cleanText(child.textContent);
        if (text) blocks.push({ type: "heading", level: Number(tag[1]), text });
      } else if (tag === "p") {
        for (const _img of Array.from(child.querySelectorAll("img"))) {
          blocks.push({ type: "image", index: ++imageIndex });
        }
        pushParagraph(child.textContent ?? "");
      } else if (tag === "ul" || tag === "ol") {
        const items = Array.from(child.querySelectorAll("li"))
          .map((li) => cleanText(li.textContent))
          .filter((t) => t.length > 0);
        if (items.length) blocks.push({ type: "list", ordered: tag === "ol", items });
      } else if (tag === "blockquote") {
        const text = cleanText(child.textContent);
        if (text) blocks.push({ type: "quote", text });
      } else if (tag === "img") {
        blocks.push({ type: "image", index: ++imageIndex });
      } else if (INLINE_TAGS.has(tag)) {
        // 부모 레벨에서 처리됨 — 단독으로 만나면 무시
      } else {
        const childTags = Array.from(child.children).map((c) => c.tagName.toLowerCase());
        const hasImg = child.querySelector("img") !== null;
        if (childTags.every((t) => INLINE_TAGS.has(t)) && !hasImg) {
          // 자식이 인라인 요소뿐이면 (예: 텍스트 + <br>) 하나의 문단으로 취급
          pushParagraph(child.textContent ?? "");
        } else {
          walk(child);
        }
      }
    }
  };

  walk(root);
  return blocks;
}
