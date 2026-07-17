import { ExtractError } from "./errors";
import { validateTargetUrl } from "./validate";

export type FetchFn = typeof fetch;

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;

const FETCH_FAILED = () =>
  new ExtractError("FETCH_FAILED", 502, "페이지를 불러올 수 없어요");

/** 대상 페이지 HTML을 안전하게 가져온다: 타임아웃/크기 제한/리다이렉트 재검증 */
export async function fetchHtml(target: URL, fetchFn: FetchFn = fetch): Promise<string> {
  let current = target;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    let res: Response;
    try {
      res = await fetchFn(current.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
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
    if (!/text\/html|application\/xhtml/i.test(contentType)) {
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
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    buf.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8").decode(buf);
}
