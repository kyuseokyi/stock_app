import { createAppleNonce, nonceHash } from './apple-nonce';

describe('애플 nonce', () => {
  it('sha256 hex — 서버 apple.nonce_hash 와 같은 값(소문자 64자)', () => {
    // python: hashlib.sha256(b"abc").hexdigest()
    expect(nonceHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('원문은 보안 난수원에서, 해시는 원문의 sha256', () => {
    let n = 0;
    const source = { crypto: { getRandomValues: (a: Uint8Array) => a.fill(++n) } };
    const a = createAppleNonce(source);
    const b = createAppleNonce(source);
    expect(a.raw).toHaveLength(43);
    expect(a.raw).not.toBe(b.raw);
    expect(a.hashed).toBe(nonceHash(a.raw));
  });

  it('난수원이 없으면 throw', () => {
    expect(() => createAppleNonce({})).toThrow();
  });
});
