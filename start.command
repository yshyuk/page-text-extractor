#!/bin/bash
# page-text-extractor 실행 스크립트 (macOS)
#
# 사용법: Finder에서 이 파일을 더블클릭하거나, 터미널에서 ./start.command 실행.
# 로컬 개발 서버를 띄우고, 준비되면 기본 브라우저로 화면을 연다.
# 이 창을 닫거나 Ctrl-C를 누르면 서버도 함께 종료된다.

set -euo pipefail

# 스크립트가 있는 폴더로 이동 (더블클릭 시 홈 디렉터리에서 실행되는 것 방지)
cd "$(dirname "$0")"

PORT=8787
URL="http://localhost:${PORT}"

# ── node/npm 확보 ────────────────────────────────────────────────
# 기본 셸에 nvm 초기화가 없을 수 있으므로 직접 찾는다.
if ! command -v npm >/dev/null 2>&1; then
  # nvm이 설치돼 있으면 로드
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [ -s "$NVM_DIR/nvm.sh" ]; then
    # shellcheck disable=SC1090
    . "$NVM_DIR/nvm.sh" >/dev/null 2>&1 || true
  fi
fi
# 그래도 없으면 nvm이 설치한 최신 node를 PATH에 직접 추가
if ! command -v npm >/dev/null 2>&1; then
  latest_node_bin="$(ls -d "$HOME/.nvm/versions/node"/*/bin 2>/dev/null | sort -V | tail -1 || true)"
  if [ -n "$latest_node_bin" ]; then
    export PATH="$latest_node_bin:$PATH"
  fi
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "❌ node/npm을 찾지 못했습니다."
  echo "   Node.js 18 이상을 설치한 뒤 다시 실행하세요: https://nodejs.org"
  echo ""
  echo "   (이 창은 아무 키나 누르면 닫힙니다)"
  read -r -n 1 -s
  exit 1
fi

echo "✅ node $(node --version) / npm $(npm --version) 사용"

# ── 최초 실행이면 의존성 설치 ────────────────────────────────────
if [ ! -d node_modules ]; then
  echo "📦 처음 실행이라 라이브러리를 설치합니다 (1~2분 걸릴 수 있어요)..."
  npm install
fi

# ── 서버 실행 + 종료 처리 ────────────────────────────────────────
# npm run dev = 빌드(esbuild) 후 node dist/server.mjs 실행. 빌드는 몇 초면 끝난다.
echo "🚀 서버를 시작합니다..."
npm run dev >/tmp/page-text-extractor-dev.log 2>&1 &
SERVER_PID=$!

# 창을 닫거나 Ctrl-C를 누르면 서버 프로세스를 정리한다.
# npm run dev는 "npm run build && node dist/server.mjs"라 실제 서버는 SERVER_PID(npm)의
# 손자 프로세스일 수 있다 — 신호가 전달되지 않는 셸에서도 확실히 죽도록 커맨드라인으로도 잡는다.
cleanup() {
  echo ""
  echo "🛑 서버를 종료합니다."
  kill "$SERVER_PID" 2>/dev/null || true
  pkill -f "dist/server\.mjs" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# 서버가 응답할 때까지 최대 30초 대기 (0.5초 간격)
echo -n "⏳ 서버 준비 대기 중"
ready=0
for _ in $(seq 1 60); do
  if curl -sf --max-time 2 "${URL}/api/health" >/dev/null 2>&1; then
    ready=1
    break
  fi
  # 서버가 죽었으면 즉시 중단하고 로그를 보여준다
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo ""
    echo "❌ 서버가 시작 중 종료되었습니다. 로그:"
    tail -20 /tmp/page-text-extractor-dev.log
    echo ""
    echo "   (아무 키나 누르면 닫힙니다)"
    read -r -n 1 -s
    exit 1
  fi
  echo -n "."
  sleep 0.5
done
echo ""

if [ "$ready" -ne 1 ]; then
  echo "❌ 30초 안에 서버가 준비되지 않았습니다. 로그:"
  tail -20 /tmp/page-text-extractor-dev.log
  echo ""
  echo "   (아무 키나 누르면 닫힙니다)"
  read -r -n 1 -s
  exit 1
fi

echo "✅ 준비 완료 → 브라우저를 엽니다: ${URL}"
open "${URL}"

echo ""
echo "────────────────────────────────────────────────"
echo "  이 창을 열어두면 서버가 계속 실행됩니다."
echo "  다 쓰면 이 창을 닫거나 Ctrl-C를 누르세요."
echo "────────────────────────────────────────────────"

# 서버가 살아있는 동안 이 창을 유지한다.
wait "$SERVER_PID"
