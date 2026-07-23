import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker, { type Env } from "../src/index";
// Vite의 `?raw` import 쿼리는 워커 런타임(esbuild)에서는 그대로 동작하지만 tsc는 이 구문에 대한
// 앰비언트 타입 선언을 인식하지 못한다. 신규 의존성 없이 원문 텍스트를 읽는 유일한 방법이라
// 이 한 줄만 명시적으로 억제한다 (런타임 동작에는 영향 없음).
// @ts-expect-error -- Vite raw-import query, no ambient module types available
import wranglerRaw from "../wrangler.jsonc?raw";

// wrangler.jsonc는 JSONC이지만 현재 프로젝트 파일엔 주석이 없다. 향후 주석이 추가되어도
// 이 테스트가 파싱 에러로 깨지지 않도록 최소한의 comment stripper를 둔다 (신규 의존성 없이).
function stripJsonComments(text: string): string {
  let result = "";
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (inLineComment) {
      if (c === "\n") {
        inLineComment = false;
        result += c;
      }
      continue;
    }
    if (inBlockComment) {
      if (c === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      result += c;
      if (c === "\\") {
        result += next;
        i++;
      } else if (c === '"') {
        inString = false;
      }
      continue;
    }
    if (c === '"') {
      inString = true;
      result += c;
      continue;
    }
    if (c === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (c === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    result += c;
  }
  return result;
}

describe("worker", () => {
  it("GET /api/health returns ok", async () => {
    const res = await SELF.fetch("https://example.com/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("serves static index page", async () => {
    const res = await SELF.fetch("https://example.com/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<!doctype html>");
  });

  it("POST /api/extract rejects invalid JSON body", async () => {
    const res = await SELF.fetch("https://example.com/api/extract", {
      method: "POST",
      body: "not json",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("INVALID_URL");
    expect(body.error.message).toBe("올바른 웹 주소를 입력해주세요");
  });

  it("POST /api/extract rejects missing url field", async () => {
    const res = await SELF.fetch("https://example.com/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("POST /api/extract rejects SSRF targets", async () => {
    const res = await SELF.fetch("https://example.com/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "http://169.254.169.254/" }),
    });
    expect(res.status).toBe(400);
  });

  it("GET /api/extract is not allowed", async () => {
    const res = await SELF.fetch("https://example.com/api/extract");
    expect(res.status).toBe(405);
  });

  // Finding 1: RATE_LIMITER.limit()이 거부(reject)되면 핸들러 밖으로 예외가 새어나가는 대신
  // 스펙 준수 JSON 에러 응답을 반환해야 한다. SELF.fetch는 서비스 바인딩 경계를 넘어가면서
  // env를 구조적 복제(structured clone)하므로 함수(스텁)를 주입할 수 없다 — 그래서 worker.fetch를
  // 같은 아이솔레이트 안에서 직접 호출해 env를 완전히 대체한다. 이 핸들러는 ExecutionContext를
  // 쓰지 않으므로 (waitUntil 등 미사용) ctx 없이 2-인자로 호출한다.
  it("POST /api/extract returns INTERNAL 500 JSON when the rate limiter throws", async () => {
    const stubEnv: Env = {
      ...(env as unknown as Env),
      RATE_LIMITER: {
        limit: async () => {
          throw new Error("rate limiter unavailable");
        },
      },
    };
    const request = new Request("https://example.com/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://example.com" }),
    });
    // workers-types의 Request<Cf> 타입 매개변수가 리터럴 핸들러의 satisfies 추론과 살짝
    // 어긋나 발생하는 순수 타입 마찰이라 캐스트로 흡수한다 (런타임 동작에는 영향 없음).
    const res = await worker.fetch(request as unknown as Parameters<typeof worker.fetch>[0], stubEnv);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("INTERNAL");
    expect(body.error.message).toBe("추출 중 오류가 발생했어요");
  });

  // Finding 2: env.RATE_LIMITER 가드는 옵셔널이라, wrangler.jsonc에서 바인딩이 빠지거나
  // 오타가 나도 런타임 에러 없이 조용히 레이트 리밋이 사라질 수 있다. 이 테스트는 배포 설정
  // 파일 자체를 검사해서, 그런 config drift가 나면 CI가 시끄럽게 실패하도록 한다.
  //
  // limit/period 값도 함께 검사한다: 바인딩 이름/타입만 확인하면 이 테스트를 그대로 둔 채
  // simple.limit을 예컨대 999999로 바꿔서 사실상 무제한으로 풀어버리는 config drift가
  // 조용히 통과한다 — 이 엔드포인트는 인증 없이 임의의 URL을 fetch하는 공개 API라
  // 남용 방지 값 자체가 보안 설정이다.
  it("wrangler.jsonc declares the RATE_LIMITER binding (guards against config drift)", () => {
    const config = JSON.parse(stripJsonComments(wranglerRaw)) as {
      unsafe?: {
        bindings?: Array<{
          name: string;
          type: string;
          simple?: { limit?: number; period?: number };
        }>;
      };
    };
    const bindings = config.unsafe?.bindings ?? [];
    const rateLimiterBinding = bindings.find((b) => b.name === "RATE_LIMITER");
    expect(rateLimiterBinding).toBeDefined();
    expect(rateLimiterBinding?.type).toBe("ratelimit");
    expect(rateLimiterBinding?.simple?.limit).toBe(10);
    expect(rateLimiterBinding?.simple?.period).toBe(60);
  });
});
