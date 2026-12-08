"""외부 연동(AI 시황 분석) 설정 getter — 값은 호출 시점에 env 에서 읽는다(빈 문자열은 None).

Settings 클래스를 두지 않고 `apps/collector/fred.py:api_key()` 와 같은 함수형 패턴을 따른다.
비밀값은 여기서 절대 로그/출력하지 않는다.
"""
from __future__ import annotations

import os

# 스펙 원안의 gemini-2.0-flash 는 2026-06-01 공식 종료(지원 중단) → 현행 flash 계열을 기본값으로 둔다.
# 다른 모델을 쓰려면 GEMINI_MODEL 로 덮어쓴다.
DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"


def _env(name: str) -> str | None:
    v = (os.getenv(name) or "").strip()
    return v or None


def gemini_api_key() -> str | None:
    return _env("GEMINI_API_KEY")


def gemini_model() -> str:
    return _env("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL


# 네이버 검색 Open API(뉴스) 전용 키. 기존 NAVER_CLIENT_ID/SECRET 은 소셜 로그인(네이버 아이디로 로그인)
# 앱 키라 용도·권한(사용 API)이 다르므로 섞어 쓰지 않는다.
def naver_search_client_id() -> str | None:
    return _env("NAVER_SEARCH_CLIENT_ID")


def naver_search_client_secret() -> str | None:
    return _env("NAVER_SEARCH_CLIENT_SECRET")


def naver_search_use_api_hub() -> bool:
    """NAVER API HUB(네이버 클라우드 플랫폼 신규 규격) 사용 여부.
    기본값은 True (NAVER_SEARCH_API_HUB=false 명시 시 구버전 Developers Open API로 폴백).
    """
    v = (_env("NAVER_SEARCH_API_HUB") or "true").lower()
    return v in ("1", "true", "yes", "on")


def opendart_api_key() -> str | None:

    return _env("OPENDART_API_KEY")


def krx_credentials() -> tuple[str, str] | None:
    """pykrx 가 KRX(data.krx.co.kr) 로그인에 쓰는 KRX_ID/KRX_PW — 둘 다 있어야 반환."""
    uid, pw = _env("KRX_ID"), _env("KRX_PW")
    if uid and pw:
        return uid, pw
    return None


def _flag(name: str, default: bool) -> bool:
    v = _env(name)
    return default if v is None else v.lower() in ("1", "true", "yes", "on")


def daily_surge_keywords_enabled() -> bool:
    """급등락 원인 키워드(공개 RSS·Google News 제목) 수집 — false 면 키워드 단계를 건너뛴다(이전 값 유지)."""
    return _flag("DAILY_SURGE_KEYWORDS_ENABLED", True)


def daily_surge_keywords_gemini_enabled() -> bool:
    """원인 키워드 Gemini 배치 정제 — false 이거나 GEMINI_API_KEY 가 없으면 1차 규칙 결과만 저장."""
    return _flag("DAILY_SURGE_KEYWORDS_GEMINI_ENABLED", True)


def premarket_enabled() -> bool:
    """장전(NXT 프리마켓) 변동 종목 분석(평일 08:32) — false 면 건너뛴다."""
    return _flag("PREMARKET_ENABLED", True)


def premarket_source() -> str:
    """장전 시세 출처 — multi(멀티종목 시세 NX 로 직접 정렬)·rank(KIS 순위 API NX, 상위 30)·auto(multi 가 비면 rank)."""
    v = (_env("PREMARKET_SOURCE") or "auto").lower()
    return v if v in ("auto", "rank", "multi") else "auto"


def _num(name: str, default: float) -> float:
    try:
        v = _env(name)
        return default if v is None else float(v)
    except ValueError:
        return default


def premarket_min_value() -> float:
    """장전 후보 최소 거래대금(원) — 기본 5억. 프리마켓은 거래가 적어 소량 거래로 튄 종목을 거른다."""
    return _num("PREMARKET_MIN_VALUE", 500_000_000)


def premarket_min_move() -> float:
    """장전 후보 최소 |등락률|(%) — 기본 3."""
    return _num("PREMARKET_MIN_MOVE", 3.0)


def premarket_max() -> int:
    """장전 저장 최대 종목 수 — 기본 50."""
    return max(1, int(_num("PREMARKET_MAX", 50)))


def close_bet_enabled() -> bool:
    """장중 15시(종가매매) 상승 종목 분석(평일 15:00) — false 면 건너뛴다."""
    return _flag("CLOSE_BET_ENABLED", True)


def close_bet_source() -> str:
    """15시 시세 출처 — multi(멀티종목 시세 UN, 비면 J)·rank(KIS 순위 API UN, 상위 30)·auto(multi 가 비면 rank)."""
    v = (_env("CLOSE_BET_SOURCE") or "auto").lower()
    return v if v in ("auto", "rank", "multi") else "auto"


def close_bet_min_value() -> float:
    """15시 후보 최소 거래대금(원) — 기본 30억."""
    return _num("CLOSE_BET_MIN_VALUE", 3_000_000_000)


def close_bet_min_move() -> float:
    """15시 후보 최소 상승률(%) — 기본 4(상승 종목만)."""
    return _num("CLOSE_BET_MIN_MOVE", 4.0)


def close_bet_max() -> int:
    """15시 저장 최대 종목 수 — 기본 200(문턱 통과 종목 거의 전부 — 동반 테마 묶음이 빠짐없이 잡히게)."""
    return max(1, int(_num("CLOSE_BET_MAX", 200)))


def close_bet_keyword_max() -> int:
    """15시 원인 키워드(Google·Gemini) 대상 최대 수 — 거래대금 큰 순, 기본 80(비용·Google 429 묶어 둠)."""
    return max(1, int(_num("CLOSE_BET_KEYWORD_MAX", 80)))
