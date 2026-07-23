// @types/node가 전역 fetch/Request/Response는 제공하지만 "RequestInfo" 별칭은
// 제공하지 않는다. test/fetchPage.spec.ts, test/extract.spec.ts(둘 다 이번 리팩터링의
// 수정 대상이 아님)가 목(mock) fetch 함수의 인자 타입으로 이 별칭을 참조하므로 그 타입
// 하나만 보강한다.
//
// tsconfig에 "dom" lib을 통째로 추가하지 않는 이유는 src/blocks.ts 상단 주석 참고 —
// dom lib을 넣으면 window/document 등 이 서버(Node) 런타임에 실제로 존재하지 않는
// 브라우저 전역까지 타입상 허용돼 버려서, 존재하지 않는 API를 쓰는 실수를 tsc가 못 잡는다.
export {};

declare global {
  type RequestInfo = Request | string;
}
