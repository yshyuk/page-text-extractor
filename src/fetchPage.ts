import { ExtractError } from "./errors";
import { validateTargetUrl } from "./validate";

export type FetchFn = typeof fetch;

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;

const FETCH_FAILED = () =>
  new ExtractError("FETCH_FAILED", 502, "페이지를 불러올 수 없어요");

const ACCEPTED_CONTENT_TYPES = new Set(["text/html", "application/xhtml+xml"]);

/** content-type 헤더에서 media type만 추출한다 (charset 등 파라미터, 공백, 대소문자 무시) */
function parseMediaType(contentType: string): string {
  return contentType.split(";", 1)[0].trim().toLowerCase();
}

/**
 * 대상 페이지 HTML을 안전하게 가져온다: 타임아웃/크기 제한/리다이렉트 재검증
 * timeoutMs는 리다이렉트 홉 전체 + 바디 읽기까지 포함한 단일 예산이다 (테스트에서만 조절, 기본 10초).
 */
export async function fetchHtml(
  target: URL,
  fetchFn: FetchFn = fetch,
  timeoutMs: number = TIMEOUT_MS,
): Promise<string> {
  // 전체 작업(리다이렉트 전부 + 바디 읽기)에 대해 단 하나의 데드라인만 둔다.
  // 홉마다 새 타임아웃을 만들면 각 홉이 독립적인 예산을 받아 전체 소요 시간이
  // (홉 수 × 타임아웃)까지 늘어날 수 있다.
  const signal = AbortSignal.timeout(timeoutMs);
  let current = target;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    let res: Response;
    try {
      res = await fetchFn(current.toString(), {
        redirect: "manual",
        signal,
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; PageTextExtractor/1.0)",
          accept: "text/html,application/xhtml+xml",
          "accept-language": "ko,en;q=0.8",
        },
      });
    } catch {
      throw FETCH_FAILED();
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw FETCH_FAILED();
      // 리다이렉트 목적지도 SSRF 검증 (실패 시 INVALID_URL 그대로 전파)
      current = validateTargetUrl(new URL(location, current).toString());
      continue;
    }
    if (!res.ok) throw FETCH_FAILED();

    const contentType = res.headers.get("content-type") ?? "";
    if (!ACCEPTED_CONTENT_TYPES.has(parseMediaType(contentType))) {
      throw new ExtractError("UNSUPPORTED_CONTENT", 415, "웹 페이지만 지원해요");
    }
    return readBodyLimited(res, MAX_BYTES);
  }
  throw FETCH_FAILED();
}

async function readBodyLimited(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw FETCH_FAILED();
      }
      chunks.push(value);
    }
  } catch (e) {
    // 5MB 초과 시 위에서 이미 던진 ExtractError는 그대로 다시 던진다 (동일 오류를 한 번
    // 더 감싸 새 인스턴스로 바꾸지 않음 — 나중에 원인(cause) 등을 실을 수도 있는 정보 손실 방지).
    // 예산 만료로 인한 abort(reader.read()/cancel() 거부) 등 예기치 못한 스트림 오류만
    // 다른 fetch 실패와 동일하게 FETCH_FAILED/502로 통일한다.
    if (e instanceof ExtractError) throw e;
    throw FETCH_FAILED();
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    buf.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8").decode(buf);
}
