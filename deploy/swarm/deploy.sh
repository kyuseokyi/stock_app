#!/usr/bin/env bash
# 단일 노드 Swarm 무중단 배포 — GitHub Actions(self-hosted)가 호출. 저장소 루트에서 실행.
#   사용: bash deploy/swarm/deploy.sh backend <tag>   # 백엔드 이미지 빌드 → 마이그레이션 → 스택 갱신
#         bash deploy/swarm/deploy.sh web <tag>       # 웹·관리자·시장 이미지 빌드 → 스택 갱신
# 전제: cutover.sh 로 전환 완료(스택 stock 존재), backend/.env.production 복사 완료.
# 갱신은 start-first(새 컨테이너 healthy 뒤 옛 것 종료). 실패하면 Swarm 이 자동 롤백하고 이 스크립트는 1로 끝난다.
set -euo pipefail

STACK=stock
WHAT=${1:?backend|web}
TAG=${2:?tag}
cd "$(dirname "$0")/../.."

# 백엔드·웹 워크플로가 동시에 돌아도 스택 갱신이 겹치지 않게 서버 단위 잠금(먼저 온 쪽이 끝날 때까지 대기).
# 서버가 macOS(Mac mini)라 flock 이 없다 → mkdir 은 원자적이라 잠금으로 쓴다. 30분 넘은 잠금은 죽은 것으로 보고 치운다.
LOCK=/tmp/stock_stack_deploy.lock.d
until mkdir "$LOCK" 2>/dev/null; do
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +30 2>/dev/null)" ]; then rmdir "$LOCK" 2>/dev/null || true; continue; fi
  echo "⏳ 다른 배포가 진행 중 — 대기"; sleep 5
done
trap 'rmdir "$LOCK" 2>/dev/null || true' EXIT

# 지금 떠 있는 서비스의 이미지 태그(다른 쪽 배포가 바꾸지 않게 유지)
current_tag() {
  docker service inspect "${STACK}_$1" --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}' 2>/dev/null \
    | sed -E 's/@.*$//; s/^.*://' || true
}

# 사전 점검 — DB·터널이 실제로 떠 있고 stock_net 에서 이름이 풀리는지(재부팅 뒤 꺼짐·낡은 연결은 고친다).
# 고칠 수 없으면(예: 외장 디스크 미마운트로 DB 시작 실패) 여기서 멈춘다 → 옛 서비스는 그대로. 내용은 preflight.sh
# shellcheck source=deploy/swarm/preflight.sh
. deploy/swarm/preflight.sh
preflight "stock-app-backend:$(current_tag auth_api)" || exit 1

case "$WHAT" in
  backend)
    export BACKEND_TAG="$TAG"
    WEB_TAG=$(current_tag web_client); export WEB_TAG=${WEB_TAG:-latest}
    echo "🔨 백엔드 이미지 stock-app-backend:$TAG"
    TAG="$TAG" docker compose -f docker-compose.prod.yml build auth_api
    echo "🗄️  마이그레이션(alembic upgrade head) — 실패하면 여기서 중단되고 옛 컨테이너는 그대로"
    docker run --rm --network stock_net --env-file backend/.env.production "stock-app-backend:$TAG" alembic upgrade head
    ;;
  web)
    export WEB_TAG="$TAG"
    BACKEND_TAG=$(current_tag auth_api); export BACKEND_TAG=${BACKEND_TAG:-latest}
    echo "🔨 웹 이미지 stock-app-web:$TAG · stock-app-admin:$TAG · stock-app-market:$TAG"
    TAG="$TAG" docker compose -f docker-compose.prod.yml build web_client admin_web market_web
    ;;
  *) echo "backend|web 중 하나" >&2; exit 2 ;;
esac

# 이번 배포에서 이미지가 실제로 바뀌는 서비스만 기다린다(같은 태그 재실행이면 Swarm 이 갱신하지 않으므로 대상 아님).
if [ "$WHAT" = backend ]; then
  CANDIDATES="auth_api stock_api blog_api trading_game game_ws celery_worker celery_beat"; NEW="$BACKEND_TAG"
else
  CANDIDATES="web_client admin_web market_web"; NEW="$WEB_TAG"
fi
EXPECT=""; CREATED=""
for s in $CANDIDATES; do
  cur=$(current_tag "$s")
  [ "$cur" != "$NEW" ] && EXPECT="$EXPECT ${STACK}_$s"
  # 원래 없던 서비스(첫 배포) — UpdateStatus 가 생기지 않으므로 아래 대기에서 따로 판정한다
  [ -z "$cur" ] && CREATED="$CREATED ${STACK}_$s"
done

echo "🚀 스택 갱신(BACKEND_TAG=$BACKEND_TAG WEB_TAG=$WEB_TAG) 대상:${EXPECT:- 없음}"
# env_file(../../backend/.env.production)이 스택 파일 기준 상대경로라 그 폴더에서 실행
(cd deploy/swarm && docker stack deploy --resolve-image never -c single-node.yml "$STACK")

# 대상 서비스의 갱신이 끝날 때까지 대기(최대 5분). 시각 비교 없이 판정한다(UpdateStatus 시각 형식이 환경마다 달라 틀렸었다):
#   - 서비스 설정 이미지가 새 태그가 아니면 → Swarm 이 롤백한 것(실패). 이전 배포의 rollback 상태는 stack deploy 가 설정을 새 태그로 바꾸므로 영향 없음
#   - State paused → 실패
#   - State completed 이고 실행 중(desired=running) 태스크가 전부 새 태그·Running → 완료(start-first + healthcheck 통과 뒤에만 Running)
#   - 이번에 처음 만든 서비스(CREATED)는 UpdateStatus 가 없어 State 가 빈 값 → 태스크가 전부 새 태그·Running 이면 완료
deadline=$((SECONDS + 300))
while [ -n "$EXPECT" ]; do
  pending=0; failed=""
  for svc in $EXPECT; do
    spec=$(docker service inspect "$svc" --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}')
    state=$(docker service inspect "$svc" --format '{{if .UpdateStatus}}{{.UpdateStatus.State}}{{end}}')
    case "$spec" in *":$NEW"|*":$NEW@"*) ;; *) failed="$failed $svc(롤백됨:$state)"; continue ;; esac
    if [ "$state" = paused ]; then failed="$failed $svc(paused)"; continue; fi
    tasks=$(docker service ps "$svc" --filter desired-state=running --format '{{.Image}}|{{.CurrentState}}')
    # 갱신은 state=completed, 새로 만든 서비스는 UpdateStatus 가 없어 state 가 비어 있다
    done_state=0
    [ "$state" = completed ] && done_state=1
    case " $CREATED " in *" $svc "*) [ -z "$state" ] && done_state=1 ;; esac
    if [ "$done_state" = 1 ] && [ -n "$tasks" ] && ! printf '%s\n' "$tasks" | grep -qv ":$NEW|Running"; then
      continue   # 완료
    fi
    pending=$((pending + 1))
  done
  if [ -n "$failed" ]; then echo "::error::갱신 실패 → 자동 롤백:$failed"; docker stack ps "$STACK" --no-trunc | head -40; exit 1; fi
  if [ "$pending" -eq 0 ]; then break; fi
  if [ "$SECONDS" -ge "$deadline" ]; then echo "::error::5분 안에 갱신이 끝나지 않음"; docker stack ps "$STACK" --no-trunc | head -40; exit 1; fi
  sleep 5
done
docker stack services "$STACK"

# 오래된 태그 정리(최근 3개 유지 — 롤백용). 사용 중이면 지우지 못해도 넘어간다.
for repo in stock-app-backend stock-app-web stock-app-admin stock-app-market; do
  docker images "$repo" --format '{{.Tag}}' | { grep -v '^latest$' || true; } | tail -n +4 | while read -r t; do
    docker rmi "$repo:$t" >/dev/null 2>&1 || true
  done
done
echo "✅ $WHAT 배포 완료($TAG)"
