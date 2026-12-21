import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, safeEqual, sha256 } from '../../src/lib/crypto';
import { hasProjectRole } from '../../src/middleware/auth';

describe('crypto', () => {
  it('round-trips encrypted values with a fresh IV each time', () => {
    const a = encrypt('gho_secret');
    const b = encrypt('gho_secret');
    expect(a).not.toBe(b);
    expect(decrypt(a)).toBe('gho_secret');
  });

  it('detects tampering via the GCM auth tag', () => {
    const [iv, tag, data] = encrypt('payload').split('.');
    const flipped = Buffer.from(data!, 'base64url');
    flipped[0] = flipped[0]! ^ 0xff;
    expect(() => decrypt([iv, tag, flipped.toString('base64url')].join('.'))).toThrow();
    expect(() => decrypt('not-valid')).toThrow();
  });

  it('hashes deterministically and compares safely', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('hasProjectRole', () => {
  it('ranks OWNER > MAINTAINER > VIEWER', () => {
    expect(hasProjectRole('OWNER', 'MAINTAINER')).toBe(true);
    expect(hasProjectRole('MAINTAINER', 'MAINTAINER')).toBe(true);
    expect(hasProjectRole('VIEWER', 'MAINTAINER')).toBe(false);
    expect(hasProjectRole('MAINTAINER', 'OWNER')).toBe(false);
  });
});
