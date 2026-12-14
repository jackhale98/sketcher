/**
 * ULID generation (plan §7.3, §8.5): 48-bit millisecond time + 80 random bits, Crockford base32.
 * Monotonic within the same millisecond so ids sort in creation order.
 * Local implementation (~30 lines) instead of a dependency.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

interface CryptoLike {
  getRandomValues<T extends Uint8Array>(a: T): T;
}

function randomBytes(n: number): Uint8Array {
  const c = (globalThis as { crypto?: CryptoLike }).crypto;
  if (!c) throw new Error('crypto.getRandomValues is not available');
  return c.getRandomValues(new Uint8Array(n));
}

let lastTime = -1;
let lastRandom: number[] = [];

/** 16 base32 digits (80 bits) from random bytes. */
function randomDigits(): number[] {
  const bytes = randomBytes(10);
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out.push((acc >> bits) & 31);
    }
  }
  return out;
}

/** Increment a base32 digit array in place; false on overflow. */
function increment(d: number[]): boolean {
  for (let i = d.length - 1; i >= 0; i--) {
    if (d[i]! < 31) {
      d[i]!++;
      return true;
    }
    d[i] = 0;
  }
  return false;
}

export function ulid(now: number = Date.now()): string {
  let time = Math.max(0, Math.floor(now));
  if (time <= lastTime) {
    time = lastTime;
    if (!increment(lastRandom)) {
      time = lastTime + 1;
      lastRandom = randomDigits();
    }
  } else {
    lastRandom = randomDigits();
  }
  lastTime = time;
  let t = '';
  for (let i = 0; i < 10; i++) {
    t = ALPHABET[time % 32]! + t;
    time = Math.floor(time / 32);
  }
  return t + lastRandom.map((d) => ALPHABET[d]).join('');
}

export const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
