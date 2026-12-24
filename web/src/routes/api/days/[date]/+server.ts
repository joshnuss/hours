import { json } from '@sveltejs/kit';
import { readDay, saveDay, validDate } from '#lib/server/journal.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => {
  if (!validDate(params.date)) return json({ error: 'Invalid date' }, { status: 400 });
  return json(readDay(params.date));
};

export const PUT: RequestHandler = async ({ params, request }) => {
  if (!validDate(params.date)) return json({ error: 'Invalid date' }, { status: 400 });
  let body;
  try {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > 4 * 1024 * 1024) return json({ error: 'Day too large' }, { status: 413 });
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) {
      return json({ error: 'Expected UTF-8 JSON' }, { status: 400 });
    }
    throw error;
  }
  if (
    typeof body?.markdown !== 'string' ||
    !body.markdown.isWellFormed() ||
    !Number.isSafeInteger(body.revision) ||
    body.revision < 0
  ) {
    return json({ error: 'Expected Markdown and a non-negative integer revision' }, { status: 400 });
  }
  const { day, conflict } = saveDay(params.date, body.markdown, body.revision);
  return json(day, { status: conflict ? 409 : 200 });
};
