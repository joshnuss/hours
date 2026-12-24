import { startAuthentication, startRegistration } from '@simplewebauthn/browser';

export async function auth(path: string, body?: object) {
  const response = await fetch(`/api/auth/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not reach Hours.');
  return data;
}

export async function passkey({
  setupCode,
  ...grant
}: { setupCode?: string; device?: string; assistant?: string } = {}) {
  if (!window.isSecureContext || !window.PublicKeyCredential)
    throw new Error('Passkeys require a supported browser on HTTPS or localhost.');
  const action = setupCode === undefined ? 'login' : 'register';
  const optionsJSON = await auth(`${action}/options`, { setupCode, ...grant });
  try {
    const response =
      action === 'register'
        ? await startRegistration({ optionsJSON })
        : await startAuthentication({ optionsJSON });
    return await auth(`${action}/verify`, { ...grant, response });
  } catch (error) {
    if (error instanceof Error && error.name === 'NotAllowedError')
      throw new Error('Passkey request canceled or timed out. Please try again.');
    throw error;
  }
}
