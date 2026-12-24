import { json } from '@sveltejs/kit';
import { deviceId, logout, session, signIn } from '#lib/server/auth.js';
import { listDevices, pending, pollDevice, revoke, startDevice } from '#lib/server/devices.js';
import { options, owner, validSetupCode, verify } from '#lib/server/passkeys.js';
import { assistantRequest, assistants, decide, disconnect } from '#lib/server/oauth.js';
import type { RequestHandler } from './$types';

const fail = (status: number, error: string) => json({ error }, { status });
const expired = () => fail(404, 'Device request not found or expired. Run hours login again.');
const ok = () => json({ ok: true });
const missing = () => fail(404, 'Assistant request expired. Start again in your assistant.');

export const GET: RequestHandler = (event) => {
  switch (event.params.action) {
    case 'status':
      return json({ registered: !!owner(), signedIn: !!session(event) });
    case 'assistant': {
      const info = assistantRequest(event.url.searchParams.get('id') ?? '');
      return info ? json(info) : missing();
    }
    case 'assistants':
      if (!session(event)) return fail(401, 'Sign in to Hours');
      return json({ assistants: assistants() });
    case 'devices':
      if (!session(event)) return fail(401, 'Sign in to Hours');
      return json({ devices: listDevices() });
    case 'device': {
      const device = pending(event.url.searchParams.get('id') ?? '');
      if (!device || device.approved) return expired();
      return json({ name: device.name, code: device.code });
    }
    default:
      return fail(404, 'Unknown operation');
  }
};

export const POST: RequestHandler = async (event) => {
  const {
    request,
    params: { action },
  } = event;
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return fail(415, 'Expected JSON');
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return fail(400, 'Expected an object');
  switch (action) {
    case 'deny': {
      const redirect = decide(body.assistant, false);
      return redirect ? json({ redirect }) : missing();
    }
    case 'disconnect':
      if (!session(event)) return fail(401, 'Sign in to Hours');
      if (typeof body.id !== 'string') return fail(400, 'Expected an assistant ID');
      disconnect(body.id);
      return ok();
    case 'logout':
      logout(event);
      return ok();
    case 'device/start': {
      if (!owner()) return fail(409, 'Set up a passkey in the browser first.');
      if (typeof body.name !== 'string' || !/^[\w .()-]{1,64}$/.test(body.name))
        return fail(400, 'Invalid device name');
      const device = startDevice(body.name);
      return device ? json(device) : fail(429, 'Too many pending devices');
    }
    case 'device/poll': {
      if (typeof body.pollSecret !== 'string') return expired();
      const result = pollDevice(body.id, body.pollSecret);
      return result ? json(result, { status: result.pending ? 202 : 200 }) : expired();
    }
    case 'device/logout': {
      const id = deviceId(request);
      if (!id) return fail(401, 'Device not signed in');
      revoke(id);
      return ok();
    }
    case 'revoke':
      if (!session(event)) return fail(401, 'Sign in to Hours');
      if (typeof body.id !== 'string') return fail(400, 'Expected a device ID');
      revoke(body.id);
      return ok();
    case 'register/options':
    case 'register/verify':
    case 'login/options':
    case 'login/verify': {
      const register = action.startsWith('register/');
      if (register === !!owner())
        return fail(409, register ? 'Already registered' : 'Set up a passkey first');
      const device = body.device === undefined ? undefined : pending(body.device);
      if (body.device !== undefined && (register || !device || device.approved)) return expired();
      if (body.assistant !== undefined && (register || device || !assistantRequest(body.assistant)))
        return missing();
      const purpose = body.assistant
        ? `assistant:${body.assistant}`
        : register
          ? 'register'
          : device
            ? `device:${body.device}`
            : 'login';
      if (action.endsWith('/options')) {
        if (register && !validSetupCode(body.setupCode))
          return fail(403, 'Check the server setup code.');
        const result = await options(event, purpose);
        return result ? json(result) : fail(429, 'Too many pending requests');
      }
      if (!(await verify(event, purpose, body.response)))
        return fail(401, 'Passkey verification failed. Please try again.');
      if (body.assistant) {
        const redirect = decide(body.assistant, true);
        return redirect ? json({ ok: true, redirect }) : missing();
      }
      if (device) {
        if (pending(body.device) !== device) return expired();
        device.approved = true;
      } else signIn(event);
      return ok();
    }
    default:
      return fail(404, 'Unknown operation');
  }
};
