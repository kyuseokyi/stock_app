/**
 * 애플 로그인 nonce — 원문은 서버로, sha256(원문) hex 는 애플 시트로 넘긴다.
 * 애플이 identity token 의 nonce 클레임에 받은 값을 그대로 넣으므로, 서버가 sha256(원문) 과 비교해
 * 이 앱 인스턴스가 방금 요청한 토큰인지 확인한다(가로챈 토큰 재사용 방지). 순수 함수(테스트 대상).
 * 서버 짝: backend/apps/auth/social/apple.py nonce_hash
 */
import { sha256, utf8Bytes } from './pkce';
import { createVerifierPair, type RandomGlobals } from './verifier';

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export function nonceHash(raw: string): string {
  return hex(sha256(utf8Bytes(raw)));
}

/** 보안 난수원으로 만든 원문(43자) + 애플에 넘길 해시. 난수원이 없으면 throw(호출 측이 로그인 실패로) */
export function createAppleNonce(source?: RandomGlobals): { raw: string; hashed: string } {
  const raw = createVerifierPair(source).verifier;
  return { raw, hashed: nonceHash(raw) };
}
