"""주식 API 마이크로서비스 (FastAPI) — 스켈레톤.

역할: 스크리너 검색 결과, 차트 데이터 등 조회 전용(ClickHouse 주 통신).
아직 뼈대만 존재하며, 스크리너/차트 라우터는 후속 단계에서 추가한다.

실행:
    cd backend
    uv run uvicorn apps.stock_api.main:app --reload --port 8002
"""

from __future__ import annotations

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from strawberry.fastapi import GraphQLRouter

from apps.ai_analyst.router import ai_router, market_router
from apps.ai_analyst.skills.router import router as ai_skills_router
from apps.stock_api.graphql.schema import schema
from apps.stock_api.routers import credit_admin, daily_surge_admin, market_admin, screener_admin, stocks, themes_admin
from apps.stock_api.services.market_access import MarketAccess, market_access
from apps.stock_api.services.market_access import screener_admin as screener_admin_access
from shared.cors import build_allowed_origins
from shared.health import add_health_routes

app = FastAPI(title="FunNote - Stock API Service", version="0.1.0")

# --- CORS --- (local/develop/product 공통 정책은 shared.cors 참조)
app.add_middleware(
    CORSMiddleware,
    allow_origins=build_allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)



async def graphql_context(access: MarketAccess = Depends(market_access),
                          admin=Depends(screener_admin_access)) -> dict:
    """GraphQL 요청마다 시세 열람 판정을 한 번 — 리졸버는 info.context['market_access'] 를 읽는다(A안 설계 2-2).
    screener_admin: SCREENER_VIEW 관리자 — 조건검색의 관리자 전용 조건(신용잔고)을 쓸 수 있는가."""
    return {"market_access": access, "screener_admin": admin}


# GraphQL: searchStocks / getChartData (어드민 차트 삽입 · 클라이언트 차트 조회)
graphql_app = GraphQLRouter(schema, context_getter=graphql_context)
app.include_router(graphql_app, prefix="/graphql")

# 테마 관리자 보정(관리자 JWT) — KIS 테마 숨김·이름 수정, 관리자 테마, 종목 추가·제외
app.include_router(themes_admin.router)

# 관리자 시장 데이터(관리자 JWT) — 데이터 현황, KIS 를 호출하지 않는 계산 수동 실행
app.include_router(market_admin.router)

# 급등락·테마 분석(관리자 JWT) — 날짜별 급등·급락·거래대금 상위, 테마 묶음·대장주, 공시, 이유 메모, 네이버 뉴스 바로 보기
app.include_router(daily_surge_admin.router)

# 신용잔고·시장 자금(관리자 JWT, SCREENER_VIEW) — 금투협 신용융자·예탁금, KIS 종목별 신용잔고 순위·추이
app.include_router(credit_admin.router)

# 스크리너 탭 보이기 스위치(관리자 JWT) — 종목 찾기 전체·조건검색·차트 패턴 탭 켜고 끄기(공개 읽기는 GraphQL screenerFeatures)
app.include_router(screener_admin.router)

# 종목 단위 공개 GET — 대차잔고 추이(/api/v1/stocks/{ticker}/lending, 키움 ka20068 — 데이터 없으면 [])
app.include_router(stocks.router)

# AI 시황(공개 GET) — 모닝 브리핑·급등락 원인·수급·트리맵(/api/v1/market/*), 스크리너 정성 분석(/api/v1/ai/*)
app.include_router(market_router)
app.include_router(ai_router)

# 관리자 AI Lab A단계(관리자 JWT·SCREENER_VIEW) — 스킬 카탈로그 열람·정량 팩트 미리 보기(외부 AI 호출 없음)
app.include_router(ai_skills_router)


@app.get("/health", tags=["health"])
async def health():
    return {"status": "ok", "service": "stock_api"}


add_health_routes(app, "stock_api")  # /ready(DB — Redis 미사용)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("apps.stock_api.main:app", host="0.0.0.0", port=8002, reload=True)
