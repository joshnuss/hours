import { timingSafeEqual } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
  type WebAuthnCredential,
} from '@simplewebauthn/server';
import { cookieName, cookieOptions, secret } from './auth.js';
import { db } from './database.js';
import type { RequestEvent } from '@sveltejs/kit';

export function owner() {
  return db().prepare('SELECT id, publicKey, counter FROM owner').get() as
    WebAuthnCredential | undefined;
}

export function validSetupCode(code: unknown) {
  const expected = process.env.HOURS_SETUP_CODE;
  if (!expected || !/^[!-~]{32,128}$/.test(expected) || typeof code !== 'string') return false;
  const bytes = Buffer.from(code);
  return bytes.length === expected.length && timingSafeEqual(bytes, Buffer.from(expected));
}

type Ceremony = { challenge: string; origin: string; purpose: string; expires: number };
const challenges = new Map<string, Ceremony>();

export async function options({ url, cookies }: RequestEvent, purpose: string) {
  const rpID = url.hostname;
  const result =
    purpose === 'register'
      ? await generateRegistrationOptions({
          rpName: 'Hours',
          rpID,
          userName: 'Journal owner',
          authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        })
      : await generateAuthenticationOptions({
          rpID,
          userVerification: 'required',
          allowCredentials: [{ id: owner()!.id }],
        });
  for (const [key, item] of challenges) if (item.expires <= Date.now()) challenges.delete(key);
  if (challenges.size >= 256) return;
  const id = secret();
  challenges.set(id, {
    challenge: result.challenge,
    origin: url.origin,
    purpose,
    expires: Date.now() + 120000,
  });
  cookies.set(cookieName(url, 'challenge'), id, cookieOptions(url, 120));
  return result;
}

export async function verify(
  { url, cookies }: RequestEvent,
  purpose: string,
  response: RegistrationResponseJSON | AuthenticationResponseJSON,
) {
  const name = cookieName(url, 'challenge');
  const id = cookies.get(name) ?? '';
  const attempt = challenges.get(id);
  challenges.delete(id);
  cookies.delete(name, cookieOptions(url, 0));
  if (
    !attempt ||
    attempt.expires <= Date.now() ||
    attempt.origin !== url.origin ||
    attempt.purpose !== purpose
  )
    return false;
  const expected = {
    expectedChallenge: attempt.challenge,
    expectedOrigin: url.origin,
    expectedRPID: url.hostname,
    requireUserVerification: true,
  };
  if (purpose === 'register') {
    const result = await verifyRegistrationResponse({
      ...expected,
      response: response as RegistrationResponseJSON,
    }).catch(() => null);
    if (!result?.verified) return false;
    const key = result.registrationInfo.credential;
    // Two browsers can finish setup concurrently. Only the first may claim the journal.
    return !!db()
      .prepare('INSERT OR IGNORE INTO owner VALUES (1, ?, ?, ?)')
      .run(key.id, key.publicKey, key.counter).changes;
  }
  const credential = owner();
  if (!credential || credential.id !== response?.id) return false;
  const result = await verifyAuthenticationResponse({
    ...expected,
    credential,
    response: response as AuthenticationResponseJSON,
  }).catch(() => null);
  if (!result?.verified) return false;
  return !!db()
    .prepare('UPDATE owner SET counter = ? WHERE id = ? AND counter = ?')
    .run(result.authenticationInfo.newCounter, credential.id, credential.counter).changes;
}
