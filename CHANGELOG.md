# Changelog

모든 변경 사항은 이 파일에 기록됩니다.
형식: [Semantic Versioning](https://semver.org/lang/ko/)

---

## [1.0.0] - 2026-07-23

첫 릴리즈. URL을 붙여넣으면 해당 페이지의 본문 텍스트만 추출해 보여주는 로컬 단일 페이지 도구.

### 새 기능
- **네이버 블로그 전용 추출기** — SmartEditor ONE + 구버전 에디터 지원. `PostView.naver`를 직접 요청해 iframe 없이 본문 추출 (실제 블로그로 end-to-end 검증)
- **범용 추출기** — Mozilla Readability 기반, 네이버 외 사이트 폴백
- **단일 페이지 UI** — URL 입력 → 서식 있는 본문 표시, "전체 복사"(플레인 텍스트), 로딩 스피너, 다크모드, 모바일 대응
- 이미지는 가져오지 않고 위치만 표시
- 추출 결과를 저장·캐싱·로깅하지 않음 (실시간 추출, 요청자에게만 표시)

### 보안
- **SSRF 방어** — 내부 IP·비허용 스킴 차단, 리다이렉트 매 홉 재검증
- **리소스 바운드** — 요청 전체 10초 타임아웃, 5MB 스트리밍 제한, 리다이렉트 5회
- **XSS 방어** — 백엔드는 타입 있는 블록 배열만 전송, 프론트는 `textContent`로만 렌더링
- **정적 파일 화이트리스트 서빙** — 경로 순회(path traversal) 원천 차단
- **`127.0.0.1` 전용 바인딩** — 로컬 loopback만 수신

### 내부
- Node HTTP 서버(`src/server.ts`) — esbuild 번들(`dist/server.mjs`)로 실행
- 테스트 61개(vitest), `tsc --noEmit` 타입 검사 통과
- macOS 더블클릭 실행 스크립트(`start.command`)

### 문서
- README에 사용법·운영 방침(법적 포지션)·동작 구조 다이어그램(mermaid)·알려진 한계 정리

### 라이선스
- MIT
