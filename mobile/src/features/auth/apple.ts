/**
 * 애플 로그인(iOS 전용, 네이티브 시트) — App Store 4.8: 카카오·네이버가 있으면 애플 로그인도 함께 제공해야 한다.
 * 카카오·네이버(인앱 브라우저 리다이렉트)와 달리 시트가 identity token 을 바로 주므로 서버에 한 번만 보낸다.
 * 이름·이메일은 요청하지 않는다(requestedScopes 비움 — 이메일을 받지 않는 원칙, 닉네임은 서버 기본값).
 */
import * as AppleAuthentication from 'expo-apple-authentication';
import { Platform } from 'react-native';

import { appleNativeLogin, type AppleCredential } from './api';
import { createAppleNonce } from './apple-nonce';
import type { SocialLoginOutcome } from './social';

/** 애플 로그인을 쓸 수 있는 기기인지(iOS 13+). Android·웹은 항상 false */
export async function isAppleLoginAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    return await AppleAuthentication.isAvailableAsync();
  } catch {
    return false;
  }
}

const isCancel = (e: unknown) =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'ERR_REQUEST_CANCELED';

/** 애플 시트 → 자격 증명. 사용자가 닫으면 'cancel', 실패는 throw */
export async function requestAppleCredential(): Promise<AppleCredential | 'cancel'> {
  const nonce = createAppleNonce();
  try {
    const c = await AppleAuthentication.signInAsync({ requestedScopes: [], nonce: nonce.hashed });
    if (!c.identityToken || !c.authorizationCode) throw new Error('apple credential missing token');
    return { identityToken: c.identityToken, authorizationCode: c.authorizationCode, nonce: nonce.raw };
  } catch (e) {
    if (isCancel(e)) return 'cancel';
    throw e;
  }
}

export async function startAppleLogin(): Promise<SocialLoginOutcome> {
  let credential: AppleCredential | 'cancel';
  try {
    credential = await requestAppleCredential();
  } catch {
    return { type: 'error', error: 'provider_failed' };
  }
  if (credential === 'cancel') return { type: 'cancel' };
  return { type: 'success', result: await appleNativeLogin(credential.identityToken, credential.nonce) };
}
