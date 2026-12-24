import { json } from '@sveltejs/kit';
import { readRange, validDate } from '#lib/server/journal.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => {
  const from = url.searchParams.get('from') ?? '0001-01-01';
  const to = url.searchParams.get('to') ?? '9999-12-31';
  if (!validDate(from) || !validDate(to) || from > to) {
    return json({ error: 'Invalid date range' }, { status: 400 });
  }
  return json({ days: readRange(from, to) });
};
