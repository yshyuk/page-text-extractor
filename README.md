# page-text-extractor

URL을 붙여넣으면 해당 페이지의 본문 텍스트만 추출해 보여주는 단일 페이지 서비스.
네이버 블로그는 전용 추출기로, 그 외 사이트는 Mozilla Readability로 추출한다.

## 특징

- 추출 결과를 저장·캐싱하지 않음 (실시간 추출, 요청자에게만 표시)
- 이미지는 추출하지 않고 `[이미지 N]` 위치 표시만
- SSRF 방어(내부 IP 차단), 10초 타임아웃, 5MB 크기 제한, IP당 rate limit

## 개발

```bash
npm install
npm test        # 테스트
npm run dev     # 로컬 개발 서버 (http://localhost:8787)
npm run deploy  # Cloudflare 배포
```

## 구조

- `src/index.ts` — Worker 엔트리 (정적 자산 + `POST /api/extract`)
- `src/extract.ts` — 추출 오케스트레이터 (네이버/범용 라우팅)
- `src/extractors/naver.ts` — 네이버 블로그 전용 추출기
- `src/extractors/generic.ts` — Readability 범용 추출기
- `src/fetchPage.ts` — 안전한 대상 페이지 fetch
- `src/validate.ts` — URL 검증 (SSRF 방어)
- `src/blocks.ts` — DOM → 구조화 블록 변환
- `public/` — 단일 페이지 프론트엔드
