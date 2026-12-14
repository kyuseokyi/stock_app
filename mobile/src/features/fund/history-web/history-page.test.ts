import type { ReportColors } from '../report-web/report-page';
import { HISTORY_HTML, toHistoryScript } from './history-page';

describe('history-page', () => {
  it('렌더 진입점·준비 신호가 있고 템플릿 치환 흔적·innerHTML 이 없다', () => {
    expect(HISTORY_HTML).toContain('window.__history = function');
    expect(HISTORY_HTML).toContain('id="app"');
    expect(HISTORY_HTML).toContain("post({ type: 'ready' })");
    expect(HISTORY_HTML).not.toContain('${');
    expect(HISTORY_HTML).not.toContain('`');
    expect(HISTORY_HTML).not.toContain('innerHTML');
  });

  it('화면 모델만 그린다 — 포맷 로직 없음', () => {
    expect(HISTORY_HTML).toContain('render(msg.view)');
    expect(HISTORY_HTML).not.toContain('toLocaleString');
    expect(HISTORY_HTML).not.toContain('Intl.');
  });

  it('빠진 평일은 기록이 없다는 뜻이 드러나는 문구로 표시한다', () => {
    expect(HISTORY_HTML).toContain("r.gapFrom + ' 이후 기록 없음'");
  });

  it('채운 날은 배지와 ≈ 로 구분하고, 달 행을 누르면 그 달 키를 보낸다', () => {
    expect(HISTORY_HTML).toContain("exact: '계산', est: '추정'");
    expect(HISTORY_HTML).toContain("'≈' + c.text");
    expect(HISTORY_HTML).toContain("post({ type: 'month', key: r.key })");
    expect(HISTORY_HTML).toContain('renderMonth(msg.month)');
  });

  it('행에는 평가금 대신 그날 입출금 상태만, 평가금은 목록 위 현재 평가금 한 곳', () => {
    expect(HISTORY_HTML).not.toContain('val(approx(r.value, est)');
    expect(HISTORY_HTML).toContain("r.flow && r.flowLabel");
    expect(HISTORY_HTML).toContain("'현재 평가금 '");
    expect(HISTORY_HTML).toContain("if (v.current)");
  });

  it('그래프 위 안내 상자는 코드는 남기고 숨긴다', () => {
    expect(HISTORY_HTML).toContain('var SHOW_LEGEND = false;');
    expect(HISTORY_HTML).toContain('if (SHOW_LEGEND && v.filled) app.appendChild(legend());');
  });

  it('리포트와 같은 스타일 토큰을 쓴다', () => {
    expect(HISTORY_HTML).toContain('--accent');
    expect(HISTORY_HTML).toContain('.row {');
  });

  it('주입 스크립트는 JSON 그대로 전달하고 true 로 끝난다', () => {
    const s = toHistoryScript({
      type: 'render',
      view: { accounts: [], account: '', range: 'all', chart: null, chartNeed: 5, rows: [], current: null, total: 0, filled: false },
      month: null,
      colors: {} as ReportColors,
    });
    expect(s.startsWith('window.__history&&window.__history({"type":"render","view":{')).toBe(true);
    expect(s.endsWith(');true;')).toBe(true);
  });
});
