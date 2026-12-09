#!/usr/bin/env bash
# 백엔드를 컴파일하고 실행한다. 프론트엔드(frontend/)도 같은 서버가 서빙한다.
#   ./scripts/run.sh            -> http://localhost:8080
#   PORT=9000 ./scripts/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backend/out
CP="backend/out"
if [ -d "backend/lib" ] && compgen -G "backend/lib/*.jar" >/dev/null; then
  CP="backend/out:backend/lib/*"
fi
javac -encoding UTF-8 -cp "$CP" -d backend/out backend/src/tonepick/*.java
exec java -cp "$CP" tonepick.Main
