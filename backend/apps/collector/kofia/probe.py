"""금투협 종합통계(공공데이터포털) 소량 실측 도구 — 신용공여 잔고 추이·증시자금 추이.

실행(DATA_GO_KR_API_KEY 필요, 로컬·서버 어디서나):
    uv run python -m apps.collector.kofia.probe [--days 10]

data.go.kr 명세(15094809)에는 응답 항목 표가 없어 영문 필드명·단위를 이 도구로 확인한다.
- 오퍼레이션 이름은 명세서(docs/credit_balance_and_market_funds_spec_and_plan.md 2-1)의 이름으로 부른다.
- 응답 최상위 구조, 전체 건수, 첫 행의 키 목록, 앞 몇 행, 최신 basDt 를 출력한다.
- 인증키는 절대 출력하지 않는다(오류 문구 속 URL 의 serviceKey 도 가린다). 데이터는 저장하지 않는다.
"""

from __future__ import annotations

import argparse
import os
from datetime import date, timedelta

import requests

BASE_URL = "https://apis.data.go.kr/1160100/service/GetKofiaStatisticsInfoService"
OPERATIONS = (
    ("getGrantingOfCreditBalanceInfo", "신용공여 잔고 추이"),
    ("getSecuritiesMarketTotalCapitalInfo", "증시자금 추이"),
)
SHOW_ROWS = 3
TIMEOUT = 15


def api_key() -> str:
    return os.getenv("DATA_GO_KR_API_KEY", "").strip()


def redact(text: str, key: str) -> str:
    """오류 문구 등에 섞인 인증키(원문·URL 인코딩 모두)를 가린다."""
    if not key:
        return text
    out = text.replace(key, "***")
    return out.replace(requests.utils.quote(key, safe=""), "***")


def extract_items(body: dict) -> tuple[list[dict], dict]:
    """response.body.items.item → (행 목록, 머리 정보). item 이 dict 하나면 리스트로 감싼다."""
    resp = body.get("response") or {}
    header = resp.get("header") or {}
    b = resp.get("body") or {}
    items = (b.get("items") or {}) if isinstance(b.get("items"), dict) else {}
    item = items.get("item") or []
    rows = item if isinstance(item, list) else [item]
    meta = {"resultCode": header.get("resultCode"), "resultMsg": header.get("resultMsg"),
            "totalCount": b.get("totalCount")}
    return rows, meta


def probe_operation(session: requests.Session, op: str, label: str, key: str, begin: date, end: date) -> None:
    print(f"[{op}] {label} · basDt {begin:%Y%m%d} 이상 {end:%Y%m%d} 미만")
    params = {"serviceKey": key, "resultType": "json", "numOfRows": 50, "pageNo": 1,
              "beginBasDt": f"{begin:%Y%m%d}", "endBasDt": f"{end:%Y%m%d}"}
    try:
        resp = session.get(f"{BASE_URL}/{op}", params=params, timeout=TIMEOUT)
    except requests.RequestException as e:
        print(f"  요청 오류: {type(e).__name__}: {redact(str(e), key)[:200]}")
        return
    print(f"  HTTP {resp.status_code} · Content-Type {resp.headers.get('Content-Type')}")
    try:
        body = resp.json()
    except ValueError:
        print(f"  JSON 아님 — 앞부분: {redact(resp.text, key)[:300]}")
        return
    print(f"  최상위 키: {sorted(body)}")
    rows, meta = extract_items(body)
    print(f"  머리: {meta} · 받은 행 {len(rows)}")
    if not rows or not rows[0]:
        return
    print(f"  첫 행 키: {sorted(rows[0])}")
    for r in sorted(rows, key=lambda r: str(r.get("basDt", "")), reverse=True)[:SHOW_ROWS]:
        print(f"  {r}")
    print(f"  최신 basDt: {max(str(r.get('basDt', '')) for r in rows)}")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="금투협 신용공여·증시자금 소량 실측")
    ap.add_argument("--days", type=int, default=10, help="오늘부터 거슬러 올라갈 달력일 수")
    args = ap.parse_args(argv)

    key = api_key()
    if not key:
        print("DATA_GO_KR_API_KEY 가 없어요 — 공공데이터포털 인증키(Decoding)를 env 에 넣은 뒤 다시 실행하세요. "
              "(호출하지 않고 종료)")
        return 0
    end = date.today() + timedelta(days=1)  # endBasDt 는 '미만'이라 오늘을 포함하려고 하루 뒤
    begin = date.today() - timedelta(days=args.days)
    with requests.Session() as s:
        for op, label in OPERATIONS:
            probe_operation(s, op, label, key, begin, end)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
