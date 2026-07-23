import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ExtractError } from "./errors";
import { extractFromUrl } from "./extract";

// 로컬 단일 사용자 도구. 127.0.0.1(loopback)에만 바인딩한다 — 0.0.0.0으로 바꾸지 말 것.
// 레이트 리미터가 없는 채로 임의의 URL을 fetch하는 엔드포인트를 노출하므로, 이 바인딩이
// 곧 유일한 네트워크 경계다.
const HOST = "127.0.0.1";
// `Number(process.env.PORT) || 8787`는 PORT=0(테스트가 임의 포트를 요청할 때 쓰는 관례)을
// falsy로 취급해 8787로 되돌려버리는 버그가 있어, env 존재 여부로 먼저 분기한다.
const PORT = process.env.PORT ? Number(process.env.PORT) : 8787;

// dist/server.mjs로 번들된 뒤에도 동작해야 하므로, cwd가 아니라 이 파일(번들 결과물)의
// 위치를 기준으로 public/ 을 찾는다. dist/와 public/은 항상 프로젝트 루트의 형제 디렉터리다.
const PUBLIC_DIR = new URL("../public/", import.meta.url);

// 요청 본문 상한. 대상 페이지(fetchPage.ts의 5MB 스트리밍 캡)와는 별개로, 이 서버가
// 직접 받는 JSON 바디({url: "..."})에 대한 방어다.
const MAX_BODY_BYTES = 1024 * 1024; // 1MB

const STATIC_FILES: Record<string, { file: string; contentType: string }> = {
  "/": { file: "index.html", contentType: "text/html; charset=utf-8" },
  "/style.css": { file: "style.css", contentType: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", contentType: "text/javascript; charset=utf-8" },
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(payload);
}

function sendError(res: ServerResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { error: { code, message } });
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error("REQUEST_BODY_TOO_LARGE");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf-8");
}

async function handleExtract(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") {
    sendError(res, 405, "METHOD_NOT_ALLOWED", "POST 요청만 지원해요");
    return;
  }

  // 바디 읽기 실패(파싱 불가 JSON 포함, 너무 큰 바디 포함)는 모두 "올바르지 않은 요청"으로
  // 취급한다 — src/index.ts의 원래 동작(JSON 파싱 실패 → INVALID_URL 400)과 동일한 신호다.
  let payload: { url?: unknown };
  try {
    const raw = await readBody(req);
    payload = JSON.parse(raw) as { url?: unknown };
  } catch {
    sendError(res, 400, "INVALID_URL", "올바른 웹 주소를 입력해주세요");
    return;
  }
  if (typeof payload.url !== "string") {
    sendError(res, 400, "INVALID_URL", "올바른 웹 주소를 입력해주세요");
    return;
  }

  try {
    const result = await extractFromUrl(payload.url);
    sendJson(res, 200, result);
  } catch (e) {
    if (e instanceof ExtractError) {
      sendError(res, e.status, e.code, e.message);
    } else {
      sendError(res, 500, "INTERNAL", "추출 중 오류가 발생했어요");
    }
  }
}

async function serveStatic(pathname: string, res: ServerResponse): Promise<void> {
  const entry = STATIC_FILES[pathname];
  if (!entry) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }
  try {
    const data = await readFile(fileURLToPath(new URL(entry.file, PUBLIC_DIR)));
    res.writeHead(200, { "content-type": entry.contentType });
    res.end(data);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not Found");
  }
}

// 테스트(test/server.spec.ts)가 임의 포트(PORT=0)로 띄우고 종료할 수 있도록 export한다.
export const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

  if (url.pathname === "/api/health") {
    sendJson(res, 200, { ok: true });
    return;
  }
  if (url.pathname === "/api/extract") {
    void handleExtract(req, res);
    return;
  }
  void serveStatic(url.pathname, res);
});

server.listen(PORT, HOST, () => {
  const addr = server.address();
  const actualPort = addr && typeof addr === "object" ? addr.port : PORT;
  console.log(`http://localhost:${actualPort}`);
});
