import { describe, expect, it } from "vitest";
import { ExtractError } from "../src/errors";
import { fetchHtml, type FetchFn } from "../src/fetchPage";

const htmlResponse = (body: string, init: ResponseInit = {}) =>
  new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8" },
    ...init,
  });

const expectError = async (p: Promise<unknown>, code: string, status: number) => {
  try {
    await p;
    expect.unreachable();
  } catch (e) {
    expect(e).toBeInstanceOf(ExtractError);
    expect((e as ExtractError).code).toBe(code);
    expect((e as ExtractError).status).toBe(status);
  }
};

describe("fetchHtml", () => {
  it("returns HTML body on success", async () => {
    const mockFetch = (async () => htmlResponse("<html>ok</html>")) as typeof fetch;
    expect(await fetchHtml(new URL("https://example.com/"), mockFetch)).toBe("<html>ok</html>");
  });

  it("rejects non-HTML content types with 415", async () => {
    const mockFetch = (async () =>
      new Response("%PDF-1.4", { headers: { "content-type": "application/pdf" } })) as typeof fetch;
    await expectError(
      fetchHtml(new URL("https://example.com/doc.pdf"), mockFetch),
      "UNSUPPORTED_CONTENT",
      415,
    );
  });

  it("follows redirects but re-validates each target", async () => {
    const seen: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      seen.push(u);
      if (u === "https://example.com/a") {
        return new Response(null, { status: 302, headers: { location: "https://example.com/b" } });
      }
      return htmlResponse("<html>final</html>");
    }) as typeof fetch;
    expect(await fetchHtml(new URL("https://example.com/a"), mockFetch)).toBe("<html>final</html>");
    expect(seen).toEqual(["https://example.com/a", "https://example.com/b"]);
  });

  it("rejects redirects to private addresses", async () => {
    const mockFetch = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest" },
      })) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/a"), mockFetch), "INVALID_URL", 400);
  });

  it("rejects upstream errors with 502", async () => {
    const mockFetch = (async () => new Response("nope", { status: 500 })) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/"), mockFetch), "FETCH_FAILED", 502);
  });

  it("rejects network failures with 502", async () => {
    const mockFetch = (async () => {
      throw new TypeError("network error");
    }) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/"), mockFetch), "FETCH_FAILED", 502);
  });

  it("rejects bodies over 5MB with 502", async () => {
    const big = "a".repeat(6 * 1024 * 1024);
    const mockFetch = (async () => htmlResponse(big)) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/"), mockFetch), "FETCH_FAILED", 502);
  });

  it("rejects content-types that merely contain text/html as a substring", async () => {
    // "multipart/form-data; boundary=text/html" 는 문자열로는 text/html을 포함하지만
    // 실제 미디어 타입은 multipart/form-data 다. 미디어 타입을 정확히 파싱해야 통과하지 않는다.
    const mockFetch = (async () =>
      new Response("data", {
        headers: { "content-type": "multipart/form-data; boundary=text/html" },
      })) as typeof fetch;
    await expectError(
      fetchHtml(new URL("https://example.com/"), mockFetch),
      "UNSUPPORTED_CONTENT",
      415,
    );
  });

  it("fails once the total redirect-chain time exceeds the budget, even though every hop is individually fast", async () => {
    // 각 홉은 40ms로 예산(60ms)보다 훨씬 짧지만, 홉을 거듭할수록 누적 경과 시간이
    // 예산을 초과한다. 홉마다 새 타임아웃을 부여하는 버그가 있다면 이 테스트는 실패한다
    // (매 홉이 개별적으로는 예산 안에 들어오므로 전체가 성공적으로 끝나버린다).
    const HOP_DELAY_MS = 40;
    const BUDGET_MS = 60;
    let hop = 0;
    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const current = hop++;
      const signal = init?.signal;
      return await new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (current < 2) {
            resolve(
              new Response(null, {
                status: 302,
                headers: { location: `https://example.com/hop${current + 1}` },
              }),
            );
          } else {
            resolve(htmlResponse("<html>too-late</html>"));
          }
        }, HOP_DELAY_MS);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    }) as FetchFn;

    await expectError(
      fetchHtml(new URL("https://example.com/hop0"), mockFetch, BUDGET_MS),
      "FETCH_FAILED",
      502,
    );
  });

  it("converts an abort that fires mid-body-stream into FETCH_FAILED/502, not a raw DOMException", async () => {
    // 헤더는 즉시 도착하지만(응답 자체는 바로 resolve), 바디는 5ms마다 무한히 드립되는
    // ReadableStream이라 자연 종료되지 않는다. 공유 데드라인(20ms)이 스트림을 읽는 도중
    // 소진되면, 실제 fetch 구현체가 그러듯 바디 스트림의 컨트롤러도 abort와 함께 에러난다.
    // readBodyLimited가 이 abort를 삼켜 FETCH_FAILED/502로 변환하지 못하면(하드닝 회귀),
    // 가공되지 않은 DOMException/TimeoutError가 호출자에게 그대로 새어나가야 한다.
    const BODY_TIMEOUT_MS = 20;
    const DRIP_INTERVAL_MS = 5;
    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          let stopped = false;
          const drip = () => {
            if (stopped) return;
            controller.enqueue(new TextEncoder().encode("x"));
            setTimeout(drip, DRIP_INTERVAL_MS);
          };
          drip();
          signal?.addEventListener("abort", () => {
            stopped = true;
            controller.error(new DOMException("The operation was aborted.", "TimeoutError"));
          });
        },
      });
      return new Response(stream, { headers: { "content-type": "text/html" } });
    }) as FetchFn;

    await expectError(
      fetchHtml(new URL("https://example.com/"), mockFetch, BODY_TIMEOUT_MS),
      "FETCH_FAILED",
      502,
    );
  });
});
