import crypto from 'node:crypto';

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LEN = 64;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, KEY_LEN, SCRYPT_PARAMS);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

const scrypt = (password: string, salt: Buffer, len: number) =>
  new Promise<Buffer>((resolve, reject) =>
    crypto.scrypt(password, salt, len, SCRYPT_PARAMS, (err, key) => (err ? reject(err) : resolve(key))),
  );

/** A hash no password matches, checked when there is no such user so that answers take as long either way. */
const DUMMY_HASH = `scrypt$${crypto.randomBytes(16).toString('base64')}$${crypto.randomBytes(KEY_LEN).toString('base64')}`;

/**
 * Checks a password without blocking the server while scrypt runs. With no stored hash (an unknown user) it
 * still does the work, then says no, so a wrong username can't be told from a wrong password by timing.
 */
export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  const [alg, saltB64, keyB64] = (stored ?? DUMMY_HASH).split('$');
  if (alg !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length);
  return stored !== undefined && actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

export const randomToken = (prefix = '') => prefix + crypto.randomBytes(32).toString('base64url');

export function validatePassword(pw: string): string | null {
  if (pw.length < 8) return 'Password must be at least 8 characters';
  if (pw.length > 200) return 'Password is too long';
  return null;
}

export function validateUsername(name: string): string | null {
  if (!/^[A-Za-z0-9_.-]{2,40}$/.test(name)) return 'Username must be 2-40 characters: letters, numbers, _ . -';
  return null;
}
