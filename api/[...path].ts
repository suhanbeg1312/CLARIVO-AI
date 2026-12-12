import type { IncomingMessage, ServerResponse } from 'http';
import { app } from '../server/app.ts';

export const config = {
  maxDuration: 60,
};

interface VercelLikeRequest extends IncomingMessage {
  url?: string;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

function normalizeApiUrl(req: VercelLikeRequest): string {
  const rawUrl = req.url || '/';
  if (rawUrl.startsWith('/api/') || rawUrl === '/api') {
    return rawUrl;
  }

  const queryIndex = rawUrl.indexOf('?');
  const querySuffix = queryIndex >= 0 ? rawUrl.slice(queryIndex) : '';
  const pathSegments = req.query?.path;
  if (Array.isArray(pathSegments) && pathSegments.length > 0) {
    return `/api/${pathSegments.join('/')}${querySuffix}`;
  }
  if (typeof pathSegments === 'string' && pathSegments.length > 0) {
    return `/api/${pathSegments}${querySuffix}`;
  }

  const cleanPath = (queryIndex >= 0 ? rawUrl.slice(0, queryIndex) : rawUrl).replace(/^\/+/, '');
  return `/api/${cleanPath}${querySuffix}`;
}

export default async function handler(req: VercelLikeRequest, res: ServerResponse) {
  req.url = normalizeApiUrl(req);

  await new Promise<void>((resolve, reject) => {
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
