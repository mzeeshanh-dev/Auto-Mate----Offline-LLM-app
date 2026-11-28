/**
 * Time-ordered unique identifiers (ULID-style, Crockford base32).
 * 48-bit millisecond timestamp + 80 bits of randomness. Identifiers sort
 * lexicographically by creation time, which keeps indexes append-friendly.
 * Not used for any security purpose.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export type RandomSource = () => number;

export function createId(now: number = Date.now(), random: RandomSource = Math.random): string {
  let time = '';
  let t = Math.floor(now);
  for (let i = 0; i < 10; i++) {
    time = ALPHABET.charAt(t % 32) + time;
    t = Math.floor(t / 32);
  }
  let rand = '';
  for (let i = 0; i < 16; i++) {
    rand += ALPHABET.charAt(Math.floor(random() * 32) % 32);
  }
  return time + rand;
}

export const ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
