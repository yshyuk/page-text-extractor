const form = document.getElementById("extract-form");
const input = document.getElementById("url-input");
const submitBtn = document.getElementById("submit-btn");
const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");
const titleEl = document.getElementById("result-title");
const metaEl = document.getElementById("result-meta");
const bodyEl = document.getElementById("result-body");
const copyBtn = document.getElementById("copy-btn");

let currentPlainText = "";

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = input.value.trim();
  if (!url) return;

  setStatus("추출하는 중...", false, true);
  resultEl.hidden = true;
  submitBtn.disabled = true;

  try {
    const res = await fetch("/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus(data.error?.message ?? "추출 중 오류가 발생했어요", true);
      return;
    }
    renderResult(data, url);
    statusEl.hidden = true;
  } catch {
    setStatus("서버에 연결할 수 없어요", true);
  } finally {
    submitBtn.disabled = false;
  }
});

function setStatus(message, isError, isLoading = false) {
  statusEl.hidden = false;
  statusEl.classList.toggle("error", isError);
  statusEl.classList.toggle("loading", isLoading);

  // innerHTML/문자열 템플릿을 쓰지 않고 DOM API로만 구성한다(이 프론트엔드의 XSS 방어 원칙).
  // 로딩 중일 때만 장식용 스피너를 텍스트 앞에 붙인다 — 스피너는 aria-hidden이라
  // #status의 aria-live 알림에는 영향을 주지 않고, 로딩 중이 아닐 때(에러 등)는 붙지 않는다.
  statusEl.textContent = "";
  if (isLoading) {
    const spinner = document.createElement("span");
    spinner.className = "spinner";
    spinner.setAttribute("aria-hidden", "true");
    statusEl.append(spinner);
  }
  statusEl.append(document.createTextNode(message));
}

// http/https 스킴만 허용 — 브라우저가 href를 해석할 때 쓰는 것과 동일한 URL 파서로 검사
function isHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function renderResult(data, originalUrl) {
  titleEl.textContent = data.title || "(제목 없음)";

  metaEl.textContent = "";
  const parts = [data.author, data.publishedAt].filter(Boolean).join(" · ");
  if (parts) metaEl.append(parts + " · ");
  const linkText = `원본 보기 (${data.source})`;
  if (isHttpUrl(originalUrl)) {
    const link = document.createElement("a");
    link.href = originalUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = linkText;
    metaEl.append(link);
  } else {
    // http/https가 아닌 스킴(javascript:, data: 등)은 href로 만들지 않고 일반 텍스트로 표시
    metaEl.append(linkText);
  }

  bodyEl.textContent = "";
  const plainLines = [data.title || ""];
  for (const block of data.blocks) {
    bodyEl.append(renderBlock(block));
    plainLines.push(blockToPlainText(block));
  }
  currentPlainText = plainLines.filter(Boolean).join("\n\n");
  resultEl.hidden = false;
}

// textContent만 사용해 렌더링 — 원본 HTML을 삽입하지 않으므로 XSS 안전
function renderBlock(block) {
  switch (block.type) {
    case "heading": {
      const level = Math.min(Math.max(block.level + 1, 3), 6);
      const h = document.createElement(`h${level}`);
      h.textContent = block.text;
      return h;
    }
    case "list": {
      const list = document.createElement(block.ordered ? "ol" : "ul");
      for (const item of block.items) {
        const li = document.createElement("li");
        li.textContent = item;
        list.append(li);
      }
      return list;
    }
    case "quote": {
      const q = document.createElement("blockquote");
      q.textContent = block.text;
      return q;
    }
    case "image": {
      const span = document.createElement("span");
      span.className = "image-placeholder";
      span.textContent = `[이미지 ${block.index}]`;
      return span;
    }
    default: {
      const p = document.createElement("p");
      p.textContent = block.text ?? "";
      return p;
    }
  }
}

function blockToPlainText(block) {
  switch (block.type) {
    case "list":
      return block.items.map((item) => `- ${item}`).join("\n");
    case "image":
      return `[이미지 ${block.index}]`;
    default:
      return block.text ?? "";
  }
}

copyBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(currentPlainText);
    copyBtn.textContent = "복사됨!";
  } catch {
    copyBtn.textContent = "복사 실패";
  }
  setTimeout(() => (copyBtn.textContent = "전체 복사"), 1500);
});
