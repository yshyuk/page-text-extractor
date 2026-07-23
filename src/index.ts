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
  // Rate limit (바인딩이 있을 때만 적용).
  //
  // env.RATE_LIMITER는 옵셔널 타입이지만, wrangler.jsonc가 실제로 이 바인딩을 선언하고
  // 있다는 사실은 런타임이 아니라 test/worker.spec.ts의 별도 테스트
  // ("wrangler.jsonc declares the RATE_LIMITER binding")가 CI에서 검증한다. 즉 배포 설정에서
  // 바인딩이 빠지거나 오타가 나는 config drift가 발생하면, 이 옵셔널 체크가 그 사실을 조용히
  // 숨기는 대신 그 config 테스트가 CI를 시끄럽게 실패시킨다. 이 런타임 가드 자체는 그 밖의
  // 방어적 상황(예: 이 핸들러를 수동으로 구성한 env로 직접 호출하는 테스트)을 위해 유지한다.
  //
  // 레이트 리미터 자체가 실패(throw)하는 경우는 fail-closed로 처리한다: 이 서비스는 인증 없이
  // 임의의 URL을 fetch하는 공개 엔드포인트라 남용 방지가 핵심 방어선 중 하나이며, 리미터 장애가
  // 바로 그 방어선을 무력화하는 조건과 겹칠 수 있다(예: 급증한 트래픽이 리미터 자체도 과부하시키는
  // 상황). 리미터 실패를 "허용"으로 흘려보내면 바로 그 순간 무제한 남용에 노출된다. 대신 500
  // INTERNAL로 응답한다 — 429(RATE_LIMITED)로 응답하지 않는 이유는, 리미터 실패는 "한도 초과"를
  // 의미하지 않고 "판단 불가"를 의미하기 때문에 429는 사실과 다른 신호가 된다.
  if (env.RATE_LIMITER) {
    try {
      const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      if (!success) {
        return errorResponse("RATE_LIMITED", 429, "잠시 후 다시 시도해주세요");
      }
    } catch {
      return errorResponse("INTERNAL", 500, "추출 중 오류가 발생했어요");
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
