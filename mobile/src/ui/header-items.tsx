import type { ReactElement } from 'react';

/**
 * 헤더 왼쪽·오른쪽 버튼을 iOS·Android 같은 모양(배경 없는 아이콘)으로.
 * iOS 26(Liquid Glass)은 headerLeft/headerRight 로 넣은 뷰를 유리 알약 배경으로 감싼다 →
 * 아이콘 두 개를 한 줄에 두면 하나로 묶인 버튼처럼 보이고, 뒤로 가기 꺾쇠도 동그란 배경이 생긴다.
 * iOS 에선 같은 요소를 unstable_*Items 의 custom 항목(hidesSharedBackground)으로 넘겨 배경을 끈다.
 * Android 는 headerLeft/headerRight 를 그대로 쓴다(native-stack 은 iOS 에서만 Items 를 읽는다).
 * iOS 26 미만은 배경이 원래 없고, hidesSharedBackground 는 무시된다.
 * render 는 두 경로에서 각각 불린다 — 훅·부수효과 없이 JSX 만 돌려줄 것.
 */
function item(element: ReactElement) {
  return [{ type: 'custom' as const, element, hidesSharedBackground: true }];
}

export function plainHeaderLeft(render: () => ReactElement) {
  return { headerLeft: render, unstable_headerLeftItems: () => item(render()) };
}

export function plainHeaderRight(render: () => ReactElement) {
  return { headerRight: render, unstable_headerRightItems: () => item(render()) };
}
