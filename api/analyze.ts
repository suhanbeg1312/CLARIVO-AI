import type { IncomingMessage, ServerResponse } from 'http';
import { app } from '../server/app.ts';

export const config = {
  maxDuration: 60,
};

function runExpress(
  req: IncomingMessage & { url?: string; body?: unknown },
  res: ServerResponse
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    res.once('finish', resolve);
    res.once('close', resolve);
    app(
      req as Parameters<typeof app>[0],
      res as Parameters<typeof app>[1],
      (err?: unknown) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      }
    );
  });
}

export default async function handler(
  req: IncomingMessage & { url?: string; body?: unknown },
  res: ServerResponse
) {
  const queryIndex = req.url?.indexOf('?') ?? -1;
  const querySuffix = queryIndex >= 0 && req.url ? req.url.slice(queryIndex) : '';
  if (!req.url || !req.url.startsWith('/api/analyze')) {
    req.url = `/api/analyze${querySuffix}`;
  }
  await runExpress(req, res);
}
