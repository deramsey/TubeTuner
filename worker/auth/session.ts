import { getCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import type { WorkerEnv } from '../env';

export const SESSION_COOKIE = '__Host-couchwave-admin';
export const SESSION_SECONDS = 12 * 60 * 60;
const encoder = new TextEncoder();

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function tokensMatch(candidate: string, expected: string) {
  const [left, right] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(candidate)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(left, right);
}

async function signingKey(secret: string) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false,
    ['sign', 'verify']);
}

export async function issueSession(secret: string, now = Date.now()) {
  const expires = Math.floor(now / 1000) + SESSION_SECONDS;
  const payload = `v1.${expires}.${crypto.randomUUID()}`;
  const signed = await crypto.subtle.sign('HMAC', await signingKey(secret), encoder.encode(payload));
  return `${payload}.${encode(new Uint8Array(signed))}`;
}

export async function verifySession(secret: string, session: string, now = Date.now()) {
  const match = /^(v1\.(\d{1,12})\.[a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/.exec(session);
  if (!match || Number(match[2]) <= Math.floor(now / 1000)) return false;
  const signature = Uint8Array.from(atob(match[3].replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  return crypto.subtle.verify('HMAC', await signingKey(secret), signature, encoder.encode(match[1]));
}

export async function hasSession(c: Context<WorkerEnv>) {
  const cookie = getCookie(c, SESSION_COOKIE);
  return Boolean(c.env.SESSION_SECRET && cookie && await verifySession(c.env.SESSION_SECRET, cookie));
}

export function sessionCookie(c: Context<WorkerEnv>, session: string) {
  setCookie(c, SESSION_COOKIE, session, {
    path: '/', secure: true, httpOnly: true, sameSite: 'Strict', maxAge: session ? SESSION_SECONDS : 0,
  });
}
