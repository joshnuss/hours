import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { assistantAuthorized, scope } from '#lib/server/oauth.js';
import {
  latestRevision,
  onChange,
  readDay,
  readRange,
  saveDay,
  validDate,
} from '#lib/server/journal.js';
import editor from '../../../../hours_shared/day.html?raw';
import type { RequestHandler } from './$types';

const date = z.string().refine(validDate, 'Expected YYYY-MM-DD');
const uri = 'ui://hours/day.html';
const mimeType = 'text/html;profile=mcp-app';

async function logged<T extends ReturnType<typeof reply> | { contents: unknown[] }>(
  name: string,
  run: () => T | Promise<T>,
) {
  const started = performance.now();
  let outcome = 'error';
  try {
    const result = await run();
    const data = 'structuredContent' in result ? result.structuredContent : undefined;
    outcome = data?.conflict ? 'conflict' : data?.expired ? 'expired' : 'ok';
    return result;
  } finally {
    console.error(`[mcp http] ${name} ${outcome} ${Math.round(performance.now() - started)}ms`);
  }
}

function reply(structuredContent: Record<string, unknown>) {
  return {
    structuredContent,
    content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }],
  };
}

export const POST: RequestHandler = async ({ request, url }) => {
  if (!assistantAuthorized(request, `${url.origin}/mcp`))
    return new Response(null, {
      status: 401,
      headers: {
        'WWW-Authenticate': `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource/mcp", scope="${scope}"`,
      },
    });
  if (request.method !== 'POST')
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const server = new McpServer({ name: 'Hours', version: '1.0.0' });
  server.registerResource('Day editor', uri, { mimeType }, () =>
    logged('journal', () => ({
      contents: [{ uri, mimeType, text: editor }],
    })),
  );
  server.registerTool(
    'hours_day',
    {
      description: 'Read a journal day with Markdown and revision.',
      inputSchema: { date },
      _meta: { ui: { resourceUri: uri } },
    },
    ({ date }) => logged('hours_day', () => reply(readDay(date))),
  );
  server.registerTool(
    'hours_range',
    {
      description: 'Read existing days in an inclusive date range.',
      inputSchema: { start: date, end: date },
    },
    ({ start, end }) =>
      logged('hours_range', () => {
        if (start > end) throw new Error('Start must precede or equal end');
        return reply({ days: readRange(start, end) });
      }),
  );
  server.registerTool(
    'hours_save',
    {
      description:
        'Replace the full Markdown using its read revision. On conflict, review both versions before retrying.',
      inputSchema: {
        date,
        markdown: z.string().refine((s) => s.isWellFormed()),
        revision: z.int().nonnegative(),
      },
    },
    ({ date, markdown, revision }) =>
      logged('hours_save', () => {
        const result = saveDay(date, markdown, revision);
        return reply(result.conflict ? { ...result.day, conflict: true } : result.day);
      }),
  );
  server.registerTool(
    'hours_watch',
    {
      description: 'Wait for a journal change or heartbeat.',
      inputSchema: { after: z.int() },
      annotations: { readOnlyHint: true },
      _meta: { ui: { visibility: ['app'] } },
    },
    ({ after }) =>
      logged('hours_watch', async () => {
        // The cursor covers writes between successive host tool calls.
        if (after === latestRevision() && !request.signal.aborted) {
          await new Promise<void>((resolve) => {
            function finish() {
              unsubscribe();
              clearTimeout(timer);
              request.signal.removeEventListener('abort', finish);
              resolve();
            }
            const unsubscribe = onChange(finish);
            const timer = setTimeout(finish, 15000);
            request.signal.addEventListener('abort', finish);
          });
        }
        if (!assistantAuthorized(request, `${url.origin}/mcp`)) return reply({ expired: true });
        return reply({ revision: latestRevision() });
      }),
  );
  // Keep ordinary responses JSON. The SDK closes the watch SSE stream on delivery.
  const parsedBody = await request.json().catch(() => null);
  const watch = parsedBody?.method === 'tools/call' && parsedBody.params?.name === 'hours_watch';
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: !watch,
  });
  await server.connect(transport);
  return transport.handleRequest(request, { parsedBody });
};
export const GET = POST;
