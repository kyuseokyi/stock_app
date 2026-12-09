import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { CHART_HTML } from '../chart-web/chart-page';
import {
  DAILY_VISIBLE_DAYS,
  loadMessage,
  tickMessage,
  toInjectScript,
  type ChartColors,
  type ChartLine,
  type ChartMessage,
  type ChartRows,
  type MaPeriods,
  type PageEvent,
  type TrendLineData,
} from '../lib/chart-bridge';
import { MA_PERIODS } from '../lib/indicators';

/**
 * 화면에 그릴 캔들 묶음. seq 가 바뀌면 전체 로드, 같은 seq 에서 data 만 바뀌면 틱(마지막 봉 갱신).
 * prepended = 이번 로드에서 앞에 붙인 과거 캔들 수(보던 캔들 유지용)
 */
export type TvChartData = { data: ChartRows; seq: number; keepView: boolean; prepended?: number };

type TvChartProps = {
  view: TvChartData | null;
  lines: ChartLine[];
  ma: boolean;
  bb: boolean;
  /** 매물대(보이는 구간 가격대별 거래량) — 생략 = 끔 */
  vp?: boolean;
  colors: ChartColors;
  height: number;
  onReady?: () => void;
  /** 이동평균 기간(생략 = 5·20·60, 게임). 렌더마다 새 배열을 넘기지 말 것(모듈 상수로) */
  maPeriods?: MaPeriods;
  /** 일봉 첫 화면 일수(생략 = 180, 게임) */
  visibleDays?: number;
  /**
   * 일봉 왼쪽 끝까지 끌었을 때 과거 캔들 받기(생략 = 끔). 받아 붙였으면(view 를 prepended 와 함께 새 seq 로) true,
   * 더 없으면 false. 실패는 throw → 다음에 다시 끌면 재시도
   */
  onNeedOlder?: () => Promise<boolean>;
  /** 매물대가 켜져 있을 때 보이는 구간 POC 가 바뀌면(끄면 null) — 지지·저항 후보용 */
  onPoc?: (price: number | null) => void;
  /** 지지·저항 수평선(저항·지지 순, 없는 선은 points 빈 배열) — 바뀔 때만 보낸다. 렌더마다 새 배열을 넘기지 말 것(useMemo) */
  trend?: TrendLineData[];
};

const NO_TREND: TrendLineData[] = [];
const SOURCE = { html: CHART_HTML }; // 모듈 상수 — 렌더마다 새 객체면 WebView 가 다시 로드된다

/**
 * lightweight-charts(웹과 같은 차트 엔진)를 WebView 로 띄운다. 데이터·가격선·지표 표시만 메시지로 넘긴다.
 * 페이지가 준비되기 전 메시지는 버리고, ready 를 받으면 현재 상태 전체를 다시 보낸다(첫 로드·WebView 재시작 공통).
 */
export function TvChart({
  view,
  lines,
  ma,
  bb,
  vp = false,
  colors,
  height,
  onReady,
  maPeriods = MA_PERIODS,
  visibleDays = DAILY_VISIBLE_DAYS,
  onNeedOlder,
  onPoc,
  trend = NO_TREND,
}: TvChartProps) {
  const ref = useRef<WebView>(null);
  const [ready, setReady] = useState(false);
  const [instance, setInstance] = useState(0); // 렌더 프로세스가 죽으면 key 를 바꿔 새로 띄운다
  const sentSeq = useRef<number | null>(null);

  const send = (msg: ChartMessage | null) => {
    if (msg) ref.current?.injectJavaScript(toInjectScript(msg));
  };

  // 색(테마) → 데이터 → 가격선·지표 순서. ready 직후엔 모두 다시 보낸다
  useEffect(() => {
    if (ready) send({ type: 'init', colors });
  }, [ready, colors]);
  useEffect(() => {
    if (!ready || view === null) return;
    if (sentSeq.current !== view.seq) {
      // 새 WebView(sentSeq=null)면 보던 위치가 없으니 첫 화면 구간부터
      const continued = sentSeq.current !== null; // 새 WebView 가 아니면 보던 위치·붙인 과거를 이어 간다
      send(
        loadMessage(view.data, continued && view.keepView, Date.now(), {
          maPeriods,
          visibleDays,
          prepended: continued ? view.prepended : 0,
          history: onNeedOlder !== undefined,
        }),
      );
      sentSeq.current = view.seq;
    } else {
      send(tickMessage(view.data, maPeriods));
    }
  }, [ready, view, maPeriods, visibleDays, onNeedOlder]);
  useEffect(() => {
    if (ready) send({ type: 'lines', lines });
  }, [ready, lines]);
  useEffect(() => {
    if (ready) send({ type: 'trend', lines: trend });
  }, [ready, trend]);
  useEffect(() => {
    if (ready) send({ type: 'vis', ma, bb, vp });
  }, [ready, ma, bb, vp]);

  const onMessage = (e: WebViewMessageEvent) => {
    let msg: PageEvent;
    try {
      msg = JSON.parse(e.nativeEvent.data) as PageEvent;
    } catch {
      return;
    }
    if (msg.type === 'ready') {
      sentSeq.current = null;
      setReady(true);
      onReady?.();
    } else if (msg.type === 'needOlder') {
      if (!onNeedOlder) {
        send({ type: 'older', more: false });
        return;
      }
      // true 면 부모가 prepended 를 담은 새 view 를 넘긴다(그 load 가 페이지의 요청 중 상태를 푼다)
      onNeedOlder()
        .then((more) => {
          if (!more) send({ type: 'older', more: false });
        })
        .catch(() => send({ type: 'older', more: true }));
    } else if (msg.type === 'poc') {
      onPoc?.(msg.price);
    } else if (msg.type === 'error' && __DEV__) {
      console.warn('[TvChart]', msg.message);
    }
  };

  const restart = () => {
    setReady(false);
    setInstance((n) => n + 1);
  };

  return (
    <View style={{ height }}>
      <WebView
        key={instance}
        ref={ref}
        source={SOURCE}
        originWhitelist={['*']}
        onMessage={onMessage}
        onRenderProcessGone={restart}
        onContentProcessDidTerminate={restart}
        javaScriptEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        setBuiltInZoomControls={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        webviewDebuggingEnabled={__DEV__}
        // 차트 색은 앱 테마가 직접 넘긴다 — 기기 강제 다크(삼성 '앱에 다크 모드 적용' 등)가 캔들·글자색을 다시 칠하지 않게.
        // 페이지에도 color-scheme 을 선언해 알고리즘 다크닝 대상에서 빠진다(chart-page.ts)
        forceDarkOn={false}
        style={{ backgroundColor: 'transparent' }}
      />
    </View>
  );
}
