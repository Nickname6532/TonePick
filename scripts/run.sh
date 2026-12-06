#!/usr/bin/env bash
# 백엔드를 컴파일하고 실행한다. 프론트엔드(frontend/)도 같은 서버가 서빙한다.
#   ./scripts/run.sh            -> http://localhost:8080
#   PORT=9000 ./scripts/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backend/out
javac -encoding UTF-8 -d backend/out backend/src/tonepick/*.java
exec java -cp backend/out tonepick.Main
