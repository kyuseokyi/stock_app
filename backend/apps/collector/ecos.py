"""한국은행 경제통계시스템(ECOS) — 원/달러 매매기준율(일별)·국내 거시 지표(KR_SERIES). 키: ECOS_API_KEY(없으면 수집 건너뜀).

API: https://ecos.bok.or.kr/api/StatisticSearch/{KEY}/json/kr/{시작행}/{끝행}/{통계표}/{주기}/{시작일}/{종료일}/{항목}
  - 통계표 731Y001(주요국 통화의 대원화 환율), 항목 0000001(원/미국달러 매매기준율), 주기 D(YYYYMMDD).
  - 정상: {"StatisticSearch": {"list_total_count": n, "row": [{"TIME": "20261119", "DATA_VALUE": "1,385.2", ...}]}}
  - 오류: {"RESULT": {"CODE": "INFO-200", "MESSAGE": "해당하는 데이터가 없습니다."}} — 데이터 없음 외 코드는 오류로 올린다.
  - 월 주기(M)는 TIME 이 'YYYYMM' → 그달 1일로 저장(FRED 월별과 같은 규칙).
  - StatisticItemList/{KEY}/json/kr/1/{끝행}/{통계표} — 통계표의 항목 목록(ITEM_CODE·ITEM_NAME·CYCLE). 항목 코드를 이름으로 찾을 때 쓴다.
키 발급: ecos.bok.or.kr → 개발 명세서 → 인증키 신청(무료).

⚠️ 키가 URL 경로에 들어간다 → 예외 메시지·로그에 URL 이나 requests 예외 원문을 남기지 않는다(EcosError 는 키 없는 문장만).
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import date

import requests

BASE = "https://ecos.bok.or.kr/api/StatisticSearch"
ITEM_LIST_BASE = "https://ecos.bok.or.kr/api/StatisticItemList"
ITEM_LIST_ROWS = 500
_TIMEOUT = 20
STAT_CODE = "731Y001"
ITEM_CODE = "0000001"
CYCLE = "D"
# macro_series 의 series_id — FRED id(대문자 영숫자)와 겹치지 않게 출처 접두어를 붙인다
SERIES_ID = "ECOS:USDKRW"
NO_DATA_CODE = "INFO-200"


class EcosError(Exception):
    """ECOS 호출 실패 — 메시지에 키·URL 을 넣지 않는다(로그·Celery 결과에 그대로 남으므로)."""


def api_key() -> str | None:
    k = (os.getenv("ECOS_API_KEY") or "").strip()
    return k or None


def _value(raw) -> float | None:
    s = str(raw if raw is not None else "").replace(",", "").strip()
    if s in ("", "-", "."):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _day(raw) -> date | None:
    """'YYYYMMDD'(일) 또는 'YYYYMM'(월 → 1일). 그 밖은 None."""
    s = str(raw or "").strip()
    if not s.isdigit() or len(s) not in (6, 8):
        return None
    try:
        return date(int(s[:4]), int(s[4:6]), int(s[6:]) if len(s) == 8 else 1)
    except ValueError:
        return None


def _norm_name(s) -> str:
    """항목 이름 비교용 — 공백·괄호를 지운다('국고채(3년)' == '국고채 3년')."""
    return "".join(ch for ch in str(s or "") if ch not in " ()[]·")


def _body(data, key: str):
    """응답에서 key 본문을 꺼낸다. 데이터 없음(INFO-200)은 None, 그 밖의 RESULT 코드는 EcosError."""
    if not isinstance(data, dict):
        raise EcosError("ECOS 응답 형식이 달라요")
    body = data.get(key)
    if body is None:
        result = data.get("RESULT") or {}
        code = str(result.get("CODE") or "")
        if code == NO_DATA_CODE:
            return None
        msg = str(result.get("MESSAGE") or "")[:120]
        raise EcosError(f"ECOS 오류 {code or '코드 없음'}: {msg}")
    return body


def parse_rows(data, expect_name: str | None = None) -> list[tuple[date, float | None]]:
    """StatisticSearch 응답 → [(날짜, 값)] 날짜순. 데이터 없음(INFO-200)은 빈 목록, 그 밖의 RESULT 코드는 EcosError.

    expect_name 이 있으면 행의 ITEM_NAME1 에 그 이름(공백·괄호 무시)이 들어 있어야 한다 — 통계표·항목 코드가
    잘못돼 다른 지표가 오면 저장하지 않고 EcosError 로 올린다(틀린 숫자를 화면에 내보내지 않으려고).
    """
    body = _body(data, "StatisticSearch")
    if body is None:
        return []
    rows = body.get("row") or []
    if expect_name and rows:
        want = _norm_name(expect_name)
        got = str(rows[0].get("ITEM_NAME1") or "")
        if want not in _norm_name(got):
            raise EcosError(f"ECOS 항목 이름이 달라요(기대 '{expect_name}', 받은 '{got[:40]}')")
    out = []
    for row in rows:
        d = _day(row.get("TIME"))
        if d is not None:
            out.append((d, _value(row.get("DATA_VALUE"))))
    return sorted(out)


def find_item_code(data, name: str, cycle: str) -> str | None:
    """StatisticItemList 응답에서 이름이 정확히 name(공백·괄호 무시)이고 cycle 주기를 가진 항목 코드. 없으면 None."""
    body = _body(data, "StatisticItemList")
    if body is None:
        return None
    want = _norm_name(name)
    for row in body.get("row") or []:
        if _norm_name(row.get("ITEM_NAME")) == want and str(row.get("CYCLE") or "") == cycle:
            code = str(row.get("ITEM_CODE") or "").strip()
            if code:
                return code
    return None


@dataclass(frozen=True)
class EcosSeries:
    """국내 거시 지표 한 개. item_code 가 None 이면 StatisticItemList 에서 item_name 으로 찾는다."""
    series_id: str      # macro_series 의 series_id ('ECOS:' 접두어 — FRED id 와 겹치지 않게, 옛 앱은 이 접두어를 미국 지표에서 뺀다)
    stat_code: str
    item_code: str | None
    cycle: str          # D | M
    item_name: str      # 응답 ITEM_NAME1 확인용(공백·괄호 무시, 부분 일치)


# 통계표·항목 코드 출처: ecos-reader(choo121600/ecos-reader) src/ecos/constants.py — 기준금리 722Y001/0101000,
# 시장금리 817Y002/010200000(국고채 3년)·010210000(10년), CPI 901Y009/0(총지수), 국제수지 301Y013/000000(경상수지).
# 실업률은 공개 자료로 항목 코드를 확인하지 못해 통계표 901Y027 의 항목 목록에서 이름('실업률')으로 찾는다 — 없으면 건너뛴다.
KR_SERIES: tuple[EcosSeries, ...] = (
    EcosSeries("ECOS:BASE_RATE", "722Y001", "0101000", "D", "기준금리"),
    EcosSeries("ECOS:KTB3Y", "817Y002", "010200000", "D", "국고채(3년)"),
    EcosSeries("ECOS:KTB10Y", "817Y002", "010210000", "D", "국고채(10년)"),
    EcosSeries("ECOS:CPI", "901Y009", "0", "M", "총지수"),
    EcosSeries("ECOS:UNEMP", "901Y027", None, "M", "실업률"),
    EcosSeries("ECOS:CURRENT_ACCOUNT", "301Y013", "000000", "M", "경상수지"),
)


def _period(d: date, cycle: str) -> str:
    return d.strftime("%Y%m%d") if cycle == "D" else d.strftime("%Y%m")


class EcosClient:
    def __init__(self, key: str, session=None):
        self.key = key
        self.session = session or requests.Session()

    def usdkrw_daily(self, start: date, end: date) -> list[tuple[date, float | None]]:
        """start~end(포함) 원/달러 매매기준율. 끝 행 번호는 달력 일수(영업일보다 항상 많다)."""
        return self.search(STAT_CODE, CYCLE, ITEM_CODE, start, end)

    def search(self, stat_code: str, cycle: str, item_code: str, start: date, end: date,
               expect_name: str | None = None) -> list[tuple[date, float | None]]:
        """start~end(포함) 한 항목의 관측값. 끝 행 번호는 달력 일수(어느 주기든 관측 수보다 많다)."""
        rows = max(1, (end - start).days + 1)
        url = (f"{BASE}/{self.key}/json/kr/1/{rows}/{stat_code}/{cycle}/"
               f"{_period(start, cycle)}/{_period(end, cycle)}/{item_code}")
        return parse_rows(self._get_json(url), expect_name)

    def item_code_by_name(self, stat_code: str, name: str, cycle: str) -> str | None:
        """통계표의 항목 목록에서 이름·주기가 맞는 항목 코드. 없으면 None."""
        url = f"{ITEM_LIST_BASE}/{self.key}/json/kr/1/{ITEM_LIST_ROWS}/{stat_code}"
        return find_item_code(self._get_json(url), name, cycle)

    def series(self, s: EcosSeries, start: date, end: date) -> list[tuple[date, float | None]]:
        """EcosSeries 한 개 관측값. 항목 코드를 이름으로 찾지 못하면 EcosError."""
        item = s.item_code or self.item_code_by_name(s.stat_code, s.item_name, s.cycle)
        if not item:
            raise EcosError(f"ECOS 항목을 찾지 못했어요({s.stat_code} '{s.item_name}')")
        return self.search(s.stat_code, s.cycle, item, start, end, expect_name=s.item_name)

    def _get_json(self, url: str):
        try:
            resp = self.session.get(url, timeout=_TIMEOUT)
        except requests.RequestException as e:
            # requests 예외 문장에는 URL(=키)이 들어간다 → 종류 이름만
            raise EcosError(f"ECOS 요청 실패({type(e).__name__})") from None
        if resp.status_code != 200:
            raise EcosError(f"ECOS HTTP {resp.status_code}")  # raise_for_status 문장도 URL 을 담아 쓰지 않는다
        try:
            data = resp.json()
        except ValueError:
            raise EcosError("ECOS 응답이 JSON 이 아니에요") from None
        return data
