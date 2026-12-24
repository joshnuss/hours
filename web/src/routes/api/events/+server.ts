import { onChange } from '#lib/server/journal.js';

export function HEAD() {
  return new Response(null, { headers: { 'content-type': 'text/event-stream' } });
}

export function GET() {
  let stop: () => void;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (message: string) => {
        // Slow clients reconnect and refresh instead of buffering unbounded events.
        if (!controller.desiredSize) {
          stop();
          controller.close();
          return;
        }
        controller.enqueue(Buffer.from(message));
      };
      const refresh = () => send('data: refresh\n\n');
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
}
