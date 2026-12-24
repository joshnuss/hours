import { once } from 'node:events';

process.env.HOST ||= '127.0.0.1';
process.env.PORT ||= '8765';
process.env.BODY_SIZE_LIMIT = '4M';
process.env.ORIGIN ||= new URL(`http://localhost:${process.env.PORT}`).origin;

const { origin, protocol, hostname } = new URL(process.env.ORIGIN);
if (
  origin !== process.env.ORIGIN ||
  !(protocol === 'https:' || (protocol === 'http:' && hostname === 'localhost'))
) {
  throw new Error('Set ORIGIN to an HTTPS origin or http://localhost:8765, without a trailing slash.');
}

const { server } = await import('./build/index.js');
if (!server.listening) await once(server, 'listening');
console.log(`Open Hours: ${origin}\nMCP server: ${origin}/mcp`);
