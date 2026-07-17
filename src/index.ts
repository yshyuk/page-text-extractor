import { ExtractError } from "./errors";
import { extractFromUrl } from "./extract";

export interface Env {
  ASSETS: Fetcher;
  RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return Response.json({ ok: true });
    }
    if (url.pathname === "/api/extract") {
      if (request.method !== "POST") {
        return errorResponse("METHOD_NOT_ALLOWED", 405, "POST 요청만 지원해요");
      }
      return handleExtract(request, env);
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

async function handleExtract(request: Request, env: Env): Promise<Response> {
  // Rate limit (바인딩이 있을 때만 — 로컬/테스트 환경에서는 생략됨)
  if (env.RATE_LIMITER) {
    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    const { success } = await env.RATE_LIMITER.limit({ key: ip });
    if (!success) {
      return errorResponse("RATE_LIMITED", 429, "잠시 후 다시 시도해주세요");
    }
  }

  let payload: { url?: unknown };
  try {
    payload = (await request.json()) as { url?: unknown };
  } catch {
    return errorResponse("INVALID_URL", 400, "올바른 웹 주소를 입력해주세요");
  }
  if (typeof payload.url !== "string") {
    return errorResponse("INVALID_URL", 400, "올바른 웹 주소를 입력해주세요");
  }

  try {
    const result = await extractFromUrl(payload.url);
    return Response.json(result);
  } catch (e) {
    if (e instanceof ExtractError) {
      return errorResponse(e.code, e.status, e.message);
    }
    return errorResponse("INTERNAL", 500, "추출 중 오류가 발생했어요");
  }
}

function errorResponse(code: string, status: number, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}
