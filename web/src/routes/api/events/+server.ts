import { latestRevision, onChange } from '#lib/server/journal.js';
import { authorized } from '#lib/server/auth.js';
import type { RequestHandler } from './$types';

export function HEAD() {
  return new Response(null, { headers: { 'content-type': 'text/event-stream' } });
}

export const GET: RequestHandler = (event) => {
  let stop: () => void;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (message: string) => {
        // Slow clients reconnect and refresh instead of buffering unbounded events.
        if (!controller.desiredSize || !authorized(event)) {
          stop();
          controller.close();
          return;
        }
        controller.enqueue(Buffer.from(message));
      };
      const cursor = event.url.searchParams.has('cursor');
      const refresh = () => send((cursor ? `id: ${latestRevision()}\n` : '') + 'data: refresh\n\n');
      const unsubscribe = onChange(refresh);
      const heartbeat = setInterval(() => send(': heartbeat\n\n'), 15000);
      stop = () => {
        clearInterval(heartbeat);
        unsubscribe();
      };
      // Include writes missed while disconnected.
      refresh();
    },
    cancel() {
      stop();
    },
  });
  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream', 'x-accel-buffering': 'no' },
  });
};
