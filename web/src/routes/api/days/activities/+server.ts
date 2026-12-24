import { json } from '@sveltejs/kit';
import { activities, applyChange, InvalidChange, mutation, range } from '#lib/server/activities.js';
import { validDate } from '#lib/server/journal.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => {
  const date = url.searchParams.get('date');
  if (date && validDate(date)) return json(activities(date));
  const start = url.searchParams.get('from') ?? '';
  const end = url.searchParams.get('to') ?? '';
  if (!validDate(start) || !validDate(end) || start > end)
    return json({ error: 'Invalid date range' }, { status: 400 });
  return json(range(start, end));
};

export const PUT: RequestHandler = async ({ request }) => {
  const parsed = mutation.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, { status: 400 });
  try {
    const { result } = applyChange(parsed.data);
    return json(result, { status: result.conflict ? 409 : 200 });
  } catch (error) {
    if (!(error instanceof InvalidChange)) throw error;
    return json({ error: error.message }, { status: 400 });
  }
};
