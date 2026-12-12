import type { IncomingMessage, ServerResponse } from 'http';
import { app } from './app.ts';

export interface VercelLikeRequest extends IncomingMessage {
  url?: string;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

function resolveTargetUrl(req: VercelLikeRequest, fixedApiPath?: string): string {
  const rawUrl = req.url || '/';
  const parsed = new URL(rawUrl, 'http://localhost');

  if (fixedApiPath) {
    if (parsed.pathname === fixedApiPath) {
      return `${parsed.pathname}${parsed.search}`;
    }
    return `${fixedApiPath}${parsed.search}`;
  }

  const queryPathParam = req.query?.__clarivo_path ?? parsed.searchParams.get('__clarivo_path');
  if (queryPathParam) {
    const joined = Array.isArray(queryPathParam)
      ? queryPathParam.join('/')
      : String(queryPathParam);
    const cleanSubpath = joined.replace(/^\/+/, '').replace(/^api\/+/, '');
    parsed.searchParams.delete('__clarivo_path');
    const remainingSearch = parsed.searchParams.toString();
    return `/api/${cleanSubpath}${remainingSearch ? `?${remainingSearch}` : ''}`;
  }

  if (parsed.pathname.startsWith('/api/') || parsed.pathname === '/api') {
    return `${parsed.pathname}${parsed.search}`;
  }

  const cleanPath = parsed.pathname.replace(/^\/+/, '');
  return `/api/${cleanPath}${parsed.search}`;
}

export function createVercelExpressHandler(fixedApiPath?: string) {
  return async function vercelExpressHandler(
    req: VercelLikeRequest,
    res: ServerResponse
  ): Promise<void> {
    req.url = resolveTargetUrl(req, fixedApiPath);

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
  };
}
