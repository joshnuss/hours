import { randomInt } from 'node:crypto';
import { digest, secret } from './auth.js';
import { db } from './database.js';

type Pending = { name: string; code: string; proof: string; approved: boolean; expires: number };
const requests = new Map<string, Pending>();

export function pending(id: string) {
  const request = requests.get(id);
  if (request && request.expires > Date.now()) return request;
  requests.delete(id);
}

export function startDevice(name: string) {
  for (const id of requests.keys()) pending(id);
  if (requests.size >= 100) return;
  const id = secret();
  const pollSecret = secret();
  const code = randomInt(100000, 1000000).toString();
  requests.set(id, {
    name,
    code,
    proof: digest(pollSecret),
    approved: false,
    expires: Date.now() + 300000,
  });
  return { id, code, pollSecret };
}

export function pollDevice(id: string, pollSecret: string) {
  const request = pending(id);
  if (!request || request.proof !== digest(pollSecret)) return;
  if (!request.approved) return { pending: true };
  const token = secret();
  db()
    .prepare('INSERT INTO devices (id, name, createdAt, digest) VALUES (?, ?, ?, ?)')
    .run(id, request.name, Date.now(), digest(token));
  requests.delete(id);
  return { token };
}

export function listDevices() {
  return db().prepare('SELECT id, name, createdAt FROM devices ORDER BY createdAt DESC').all();
}

export function revoke(id: string) {
  db().prepare('DELETE FROM devices WHERE id = ?').run(id);
}
