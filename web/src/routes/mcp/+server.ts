import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { chatTime as time } from '#lib/journal.js';
import { assistantAuthorized, scope } from '#lib/server/oauth.js';
import { activities, applyChange, date, daySchema, inputs, range } from '#lib/server/activities.js';
import view from '../../../day.html?raw';
import type { RequestHandler } from './$types';

const outputSchema = daySchema.extend({
  conflict: z
    .boolean()
    .describe('If true, nothing changed. Review the returned day before retrying.'),
});
const uri = 'ui://hours/day.html';
const _meta = { ui: { resourceUri: uri } };
const mimeType = 'text/html;profile=mcp-app';

const methods = new Set([
  'initialize',
  'notifications/initialized',
  'ping',
  'tools/list',
  'tools/call',
  'resources/list',
  'resources/read',
  'resources/templates/list',
  'prompts/list',
]);

function reply(structuredContent: Record<string, unknown>) {
  return {
    structuredContent,
    content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }],
  };
}

function write(change: Parameters<typeof applyChange>[0]) {
  const { result, index, previous } = applyChange(change);
  if (result.conflict || index === undefined) return reply(result);
  const entry = result.entries[index];
  let summary: string;
  switch (change.op) {
    case 'add':
      summary = `Added ${entry.activity} · ${time(entry.minutes)}`;
      break;
    case 'remove':
      summary = `Removed ${previous.activity} · ${time(previous.minutes)}`;
      break;
    case 'move':
      summary = `Moved ${previous.activity} · #${index + 1} → #${change.to + 1}`;
      break;
    case 'edit': {
      const name =
        previous.activity === entry.activity
          ? entry.activity
          : `${previous.activity} → ${entry.activity}`;
      const duration =
        previous.minutes === entry.minutes
          ? time(entry.minutes)
          : `${time(previous.minutes)} → ${time(entry.minutes)}`;
      summary = `Edited ${name} · ${duration}`;
    }
  }
  return { ...reply(result), _meta: { summary } };
}

export const POST: RequestHandler = async ({ request, url, locals: { mcpLog } }) => {
  if (!assistantAuthorized(request, `${url.origin}/mcp`))
    // Some MCP hosts forward only the response body in the frame's error message.
    return Response.json(
      { error: 'Unauthorized' },
      {
        status: 401,
        headers: {
          'WWW-Authenticate': `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource/mcp", scope="${scope}"`,
        },
      },
    );
  if (request.method !== 'POST')
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });

  function logged<T extends ReturnType<typeof reply> | { contents: unknown[] }>(
    name: string,
    run: () => T,
  ) {
    const started = performance.now();
    mcpLog(`${name} start`);
    let outcome = 'error';
    try {
      const result = run();
      outcome =
        'structuredContent' in result && result.structuredContent.conflict ? 'conflict' : 'ok';
      return result;
    } finally {
      mcpLog(`${name} ${outcome} ${Math.round(performance.now() - started)}ms`);
    }
  }

  const server = new McpServer({ name: 'Hours', version: '1.0.0' });
  server.registerResource('Hours result', uri, { mimeType }, () =>
    logged('journal', () => ({
      contents: [{ uri, mimeType, text: view }],
    })),
  );
  server.registerTool(
    'hours_day',
    {
      description: 'Read activities and revision for one day (YYYY-MM-DD).',
      inputSchema: { date },
      outputSchema: daySchema,
      annotations: { readOnlyHint: true },
      _meta,
    },
    ({ date }) => logged('hours_day', () => reply(activities(date))),
  );
  server.registerTool(
    'hours_range',
    {
      description: 'Read existing days in an inclusive date range.',
      inputSchema: { start: date, end: date },
      outputSchema: { days: z.array(daySchema) },
      annotations: { readOnlyHint: true },
      _meta,
    },
    ({ start, end }) =>
      logged('hours_range', () => {
        if (start > end) throw new Error('Start must precede or equal end');
        // Existing days alone cannot distinguish an empty day from a sparse week.
        return { ...reply(range(start, end)), _meta: { start, end } };
      }),
  );
  server.registerTool(
    'hours_add',
    {
      description: 'Append one activity. Use a duration like 45m or 1h30m.',
      inputSchema: inputs.add,
      outputSchema,
      _meta,
      annotations: { destructiveHint: false },
    },
    (args) => logged('hours_add', () => write({ op: 'add', ...args })),
  );
  server.registerTool(
    'hours_edit',
    {
      description: 'Change activity, duration or both for one ID. Omitted fields stay unchanged.',
      inputSchema: inputs.edit,
      outputSchema,
      _meta,
    },
    (args) => logged('hours_edit', () => write({ op: 'edit', ...args })),
  );
  server.registerTool(
    'hours_move',
    {
      description: 'Move one activity to a zero-based position in this day.',
      inputSchema: inputs.move,
      outputSchema,
      _meta,
    },
    (args) => logged('hours_move', () => write({ op: 'move', ...args })),
  );
  server.registerTool(
    'hours_remove',
    {
      description: 'Remove exactly one activity by ID.',
      inputSchema: inputs.remove,
      outputSchema,
      _meta,
      annotations: { destructiveHint: true },
    },
    (args) => logged('hours_remove', () => write({ op: 'remove', ...args })),
  );
  // SDK validation can reject a call before its handler runs, even with HTTP 200.
  class Transport extends WebStandardStreamableHTTPServerTransport {
    override send(...args: Parameters<WebStandardStreamableHTTPServerTransport['send']>) {
      const [message] = args;
      if ('error' in message) mcpLog(`RPC error ${message.error.code}`);
      if ('result' in message && message.result.isError) mcpLog('tool error');
      return super.send(...args);
    }
  }
  const transport = new Transport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  transport.onmessage = (message) => {
    if ('method' in message)
      mcpLog(methods.has(message.method) ? message.method : 'unknown method');
  };
  await server.connect(transport);
  return transport.handleRequest(request);
};
export const GET = POST;
