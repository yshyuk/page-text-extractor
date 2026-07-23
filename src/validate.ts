import { ExtractError } from "./errors";

const INVALID = () =>
  new ExtractError("INVALID_URL", 400, "올바른 웹 주소를 입력해주세요");

/** SSRF 방어: 공개 인터넷의 http/https URL만 허용한다. */
export function validateTargetUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw INVALID();
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw INVALID();
  if (isBlockedHost(url.hostname)) throw INVALID();
  return url;
}

function isBlockedHost(hostname: string): boolean {
  // 후행 점(FQDN 루트 표기)은 개수와 무관하게 전부 제거한다.
  // 정규식이 마지막 점 하나만 제거하면 "127.0.0.1.." 같은 이중 점 호스트가
  // IPv4/서픽스 검사 어디에도 매칭되지 않아 차단을 우회할 수 있다.
  const h = hostname.toLowerCase().replace(/\.+$/, "");
  // IPv6 리터럴은 대역 판별이 복잡하므로 전부 차단 (일반 웹페이지는 도메인으로 접근)
  if (h.startsWith("[") || h.includes(":")) return true;
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h.endsWith(".local") || h.endsWith(".internal")) return true;

  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b, c, d] = m.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n > 255)) return true; // 형식 오류도 차단
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true; // 링크 로컬 (클라우드 메타데이터)
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // 멀티캐스트·예약 대역
  }
  return false;
}
