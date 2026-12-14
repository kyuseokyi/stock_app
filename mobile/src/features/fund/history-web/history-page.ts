// 펀드 히스토리 WebView 페이지 — 일별(당일 손익 막대 + 날짜별 목록)·월별(연 요약 + 달 막대 + 달 목록). 리포트 페이지와 같은 방식:
// RN 이 window.__history({type:'render', view|month, colors}) 로 화면 모델(core toHistoryView·toMonthView)을 넣는다.
// 페이지는 {type:'ready'} 와 달 행을 눌렀을 때 {type:'month', key} 만 보낸다.
// 포맷·기간 필터는 core 에서 끝났다 — 여기선 그리기만. 값은 textContent 로만 넣는다.
import type { HistoryView, MonthView } from '../core';
import { REPORT_CSS, type ReportColors } from '../report-web/report-page';

// view 와 month 중 하나만 넣는다(탭) — month 가 있으면 월별을 그린다
export type HistoryMessage = { type: 'render'; view: HistoryView | null; month: MonthView | null; colors: ReportColors };
export type HistoryPageMessage = { type: 'ready' } | { type: 'month'; key: string };

export const toHistoryScript = (msg: HistoryMessage): string =>
  `window.__history&&window.__history(${JSON.stringify(msg)});true;`;

const CSS = `
.chart { display:block; width:100%; height:150px; margin:8px 0; }
.chart rect.up { fill:var(--up); } .chart rect.down { fill:var(--down); }
.chart rect.filled { fill-opacity:.3; } /* 계산·추정한 날, 진행 중인 달 */
.chart line { stroke:var(--line); stroke-width:1; vector-effect:non-scaling-stroke; }
.ctitle { font-size:13px; font-weight:600; color:var(--text-2); margin-bottom:4px; }
.edge { display:flex; justify-content:space-between; align-items:baseline; font-size:12px; color:var(--text-2); }
.edge .num { font-weight:600; color:var(--text); }
.axis { display:flex; justify-content:space-between; font-size:12px; color:var(--text-2); }
.hrow { padding:9px 0; border-top:1px solid var(--line); }
.hrow .line { display:flex; justify-content:space-between; align-items:baseline; gap:16px; }
.hrow .k { color:var(--text-2); font-size:14px; }
.hrow .gap { margin-left:6px; font-size:11px; color:var(--text-2); }
.hrow .v { font-weight:600; white-space:pre; }
.hrow .sub { margin-top:2px; text-align:right; font-size:13px; white-space:nowrap; }
.empty { text-align:center; color:var(--text-2); padding:48px 0; }
.badge { display:inline-block; margin-left:6px; padding:1px 6px; border-radius:6px; font-size:11px; font-weight:600;
  background:var(--surface-2); color:var(--text-2); vertical-align:1px; }
.badge.now { background:var(--accent-soft); color:var(--accent); }
.hrow.soft .v, .hrow.soft .sub .num { opacity:.62; }
.hrow .vnote { font-size:12px; color:var(--text-2); white-space:nowrap; }
.hrow .flow { margin-top:2px; text-align:right; font-size:12px; color:var(--text-2); }
.hrow .fstat { font-size:13px; font-weight:600; white-space:nowrap; text-align:right; }
.hrow .fnote { display:block; font-size:11px; font-weight:400; color:var(--text-2); }
.cur { display:flex; justify-content:space-between; align-items:baseline; gap:16px; }
.cur .ck { font-size:14px; color:var(--text-2); }
.cur .ck .muted { font-size:12px; }
.cur .cv { font-size:20px; font-weight:800; white-space:pre; }
.legend { font-size:12px; line-height:1.6; }
.legend b { display:inline-block; margin-right:4px; }
.ycard .yt { font-size:15px; font-weight:700; margin-bottom:6px; }
.ycard .foot { margin-top:6px; font-size:12px; color:var(--text-2); }
.mrow { cursor:pointer; }
`;

// 페이지 스크립트(ES2017) — 백틱 금지(바깥 String.raw 가 끝난다).
const PAGE_SCRIPT = String.raw`
(function () {
  var app = document.getElementById('app');
  var NS = 'http://www.w3.org/2000/svg';

  function post(m) { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(m)); }
  function h(tag, cls, kids) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    (kids || []).forEach(function (k) {
      if (k === null || k === undefined || k === false || k === '') return;
      el.appendChild(typeof k === 'string' ? document.createTextNode(k) : k);
    });
    return el;
  }
  function val(c, cls, tag) {
    return h(tag || 'span', ['num', c.tone, cls].filter(Boolean).join(' '), [c.text, c.unit ? h('span', 'unit', [c.unit]) : null]);
  }

  // 당일 손익 막대 — 0원 기준선(zero) 위는 수익(up), 아래는 손실(down). 좌표 0..1(1=위) → viewBox 세로 2..38
  function y(v) { return (1 - v) * 36 + 2; }
  function chart(c, title) {
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'chart');
    svg.setAttribute('viewBox', '0 0 100 40');
    svg.setAttribute('preserveAspectRatio', 'none');
    var w = (c.width / c.bars.length) * 100;
    c.bars.forEach(function (b) {
      if (b.tone === 'zero') return; // 0원은 기준선만
      var top = Math.min(y(b.from), y(b.to));
      var rect = document.createElementNS(NS, 'rect');
      rect.setAttribute('class', b.tone + (b.filled ? ' filled' : ''));
      rect.setAttribute('x', String(b.x * 100 - w / 2));
      rect.setAttribute('y', String(top));
      rect.setAttribute('width', String(w));
      rect.setAttribute('height', String(Math.max(Math.abs(y(b.from) - y(b.to)), 0.4))); // 아주 작은 손익도 보이게
      svg.appendChild(rect);
    });
    var base = document.createElementNS(NS, 'line');
    base.setAttribute('x1', '0'); base.setAttribute('x2', '100');
    base.setAttribute('y1', String(y(c.zero))); base.setAttribute('y2', String(y(c.zero)));
    svg.appendChild(base);
    return h('div', 'card', [
      h('div', 'ctitle', [title]),
      h('div', 'edge', [h('span', '', ['최고']), val(c.max)]),
      svg,
      h('div', 'edge', [h('span', '', ['최저']), val(c.min)]),
      h('div', 'axis', [h('span', 'num', [c.start]), h('span', 'num', [c.end])])
    ]);
  }

  function noChart(v) {
    return h('div', 'card muted', [v.chartNeed > 0
      ? '기록이 ' + v.chartNeed + '일 더 쌓이면 당일 손익 그래프를 보여드려요'
      : '이 기간은 기록이 적어 그래프를 그리지 않았어요. 기간을 넓혀 보세요']);
  }

  // 추정한 값은 숫자 앞에 ≈ — 배지를 못 봐도 숫자만 보고 추정임을 알 수 있게
  function approx(c, on) { return on && c.text !== '—' ? { text: '≈' + c.text, unit: c.unit, tone: c.tone, raw: c.raw } : c; }
  var BADGE = { exact: '계산', est: '추정', sum: '계산' };

  function row(r) {
    var est = r.kind === 'est';
    var date = [h('span', 'num', [r.date])];
    if (BADGE[r.kind]) date.push(h('span', 'badge', [BADGE[r.kind]]));
    if (r.gapFrom) date.push(h('span', 'gap', [r.gapFrom + ' 이후 기록 없음']));
    if (r.kind === 'sum') {
      return h('div', 'hrow', [
        h('div', 'line', [h('div', 'k', date), val(r.day, 'v', 'div')]),
        h('div', 'sub muted', [r.label])
      ]);
    }
    // 행에는 평가금 대신 그날 입출금 상태만(2026-12-14) — 평가금은 목록 위 '현재 평가금' 한 곳
    var flow = r.flow && r.flowLabel
      ? h('div', 'fstat', [h('span', 'muted', [r.flowLabel + ' ']), val(r.flow), r.flowNote ? h('span', 'fnote', [r.flowNote]) : null])
      : null;
    return h('div', 'hrow' + (r.kind === 'real' ? '' : ' soft'), [
      h('div', 'line', [h('div', 'k', date), flow]),
      h('div', 'sub', [h('span', 'muted', ['당일 ']), val(approx(r.day, est)), h('span', 'muted', [' · 월 ']), val(approx(r.month, est))])
    ]);
  }

  // 그래프 위 계산·추정 안내 — 너무 자세해 숨김(2026-12-09). 지우지 않고 남겨 둔다. 배지·≈ 는 그대로 보인다
  var SHOW_LEGEND = false;
  function legend() {
    return h('div', 'card legend muted', [
      h('div', '', [h('b', '', ['계산']), '리포트 값으로 계산한 정확한 값']),
      h('div', '', [h('b', '', ['추정']), '펀드공시 수익률로 나눈 값이에요. 실제와 수십 원 차이 날 수 있어요']),
      h('div', '', ['평가금이 빠진 날은 그 사이 입출금이 있거나 달이 바뀌어 입금일을 몰라 손익만 채웠어요'])
    ]);
  }

  function render(v) {
    app.textContent = '';
    if (!v.total) {
      app.appendChild(h('p', 'empty', ['리포트를 열 때마다 하루 한 건씩 기록돼요']));
      return;
    }
    if (SHOW_LEGEND && v.filled) app.appendChild(legend());
    app.appendChild(v.chart ? chart(v.chart, '당일 손익') : noChart(v));
    if (v.current) {
      app.appendChild(h('div', 'card cur', [
        h('div', 'ck', ['현재 평가금 ', h('span', 'muted', [v.current.date + ' 기준'])]),
        val(v.current.value, 'cv', 'div')
      ]));
    }
    app.appendChild(h('div', 'card', [h('div', 'kv', v.rows.map(row))]));
  }

  // ── 월별 ──
  function kvLine(k, c, extra) { return h('div', 'row', [h('div', 'k', [k]), h('div', 'v', [val(c), extra || null])]); }

  function yearCard(c) {
    var lines = [
      kvLine('번 돈', c.pnl),
      kvLine(c.rateLabel, c.rate),
      kvLine('넣은 돈(순입금)', c.flow),
      kvLine('평가금 증가', c.growth)
    ];
    if (c.best) lines.push(kvLine('가장 좋았던 달 · ' + c.best.label, c.best.pnl));
    if (c.worst) lines.push(kvLine('가장 아쉬운 달 · ' + c.worst.label, c.worst.pnl));
    if (c.totalIn) lines.push(kvLine('누적 넣은 돈', c.totalIn));
    return h('div', 'card ycard', [
      h('div', 'yt', [c.year + '년']),
      h('div', 'kv', lines),
      h('div', 'foot', ['평가금 증가 = 넣은 돈 + 번 돈' + (c.totalIn ? ' · 누적 넣은 돈은 계좌 시작일부터 넣은 돈 − 뺀 돈' : '')])
    ]);
  }

  function monthRow(r) {
    var title = [h('span', 'num', [r.label])];
    if (r.status) title.push(h('span', 'badge' + (r.current ? ' now' : ''), [r.status]));
    var sub = [h('span', 'muted', ['수익률 ']), val(r.rate)];
    if (r.flow) sub.push(h('span', 'muted', [' · 순입금 ']), val(r.flow));
    var el = h('div', 'hrow mrow', [
      h('div', 'line', [h('div', 'k', title), val(r.pnl, 'v', 'div')]),
      h('div', 'sub', sub),
      r.flowNote ? h('div', 'flow', ['입출금일 ' + r.flowNote]) : null,
      r.mtd ? h('div', 'flow', ['지난달 이맘때보다 ', val(approx(r.mtd.diff, r.mtd.est))]) : null
    ]);
    el.addEventListener('click', function () { post({ type: 'month', key: r.key }); });
    return el;
  }

  function renderMonth(m) {
    app.textContent = '';
    if (!m.total) {
      app.appendChild(h('p', 'empty', ['리포트를 열 때마다 하루 한 건씩 기록돼요']));
      return;
    }
    if (m.card) app.appendChild(yearCard(m.card));
    if (m.chart) app.appendChild(chart(m.chart, '월 수익금'));
    app.appendChild(h('div', 'card', [h('div', 'kv', m.rows.map(monthRow))]));
  }

  function applyColors(c) {
    var st = document.documentElement.style;
    Object.keys(c || {}).forEach(function (k) { st.setProperty('--' + k, c[k]); });
  }

  window.__history = function (msg) {
    if (!msg || msg.type !== 'render') return;
    applyColors(msg.colors);
    if (msg.month) renderMonth(msg.month); else if (msg.view) render(msg.view);
  };
  post({ type: 'ready' });
})();
`;

export const HISTORY_HTML = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<style>${REPORT_CSS}${CSS}</style></head><body><main class="wrap" id="app"></main>
<script>${PAGE_SCRIPT}</script></body></html>`;
