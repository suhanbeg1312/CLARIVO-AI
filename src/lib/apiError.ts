export type ClarivoErrorCategory =
  | 'timeout'
  | 'rate_limit'
  | 'missing_config'
  | 'gemini_auth'
  | 'gemini_unavailable'
  | 'invalid_response'
  | 'validation'
  | 'network'
  | 'unknown';

export interface ParsedApiError {
  category: ClarivoErrorCategory;
  status?: number;
  message: string;
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 62_000
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function parseApiErrorResponse(
  response: Response,
  actionLabel = 'Analysis'
): Promise<ParsedApiError> {
  const status = response.status;
  let bodyJson: { error?: unknown; code?: unknown } | null = null;
  let rawText = '';

  try {
    const contentType = response.headers.get('content-type') || '';
    rawText = await response.text();
    if (contentType.includes('application/json') || rawText.trim().startsWith('{')) {
      bodyJson = JSON.parse(rawText) as { error?: unknown; code?: unknown };
    }
  } catch {
    bodyJson = null;
  }

  const serverCode = typeof bodyJson?.code === 'string' ? bodyJson.code : '';
  const serverMsg =
    typeof bodyJson?.error === 'string' && bodyJson.error.trim().length > 0
      ? bodyJson.error.trim()
      : '';

  if (
    status === 504 ||
    serverCode === 'ANALYSIS_TIMEOUT_BUDGET' ||
    rawText.includes('FUNCTION_INVOCATION_TIMEOUT') ||
    rawText.includes('504') && rawText.toLowerCase().includes('timeout')
  ) {
    return {
      category: 'timeout',
      status,
      message:
        serverMsg ||
        `${actionLabel} exceeded the server execution timeout (HTTP 504). Please retry or split very large documents into smaller sections.`,
    };
  }

  if (status === 429 || serverCode === 'RATE_LIMITED') {
    return {
      category: 'rate_limit',
      status,
      message:
        serverMsg ||
        'Gemini API rate limit reached (HTTP 429). Please wait a few seconds and try again.',
    };
  }

  if (status === 503 && serverCode === 'MISSING_GEMINI_KEY') {
    return {
      category: 'missing_config',
      status,
      message:
        serverMsg ||
        'Server configuration missing: GEMINI_API_KEY is not configured in environment variables.',
    };
  }

  if (status === 503 || serverCode === 'GEMINI_UNAVAILABLE') {
    return {
      category: 'gemini_unavailable',
      status,
      message:
        serverMsg ||
        'Gemini AI service is temporarily experiencing high demand (HTTP 503). Please retry in a few seconds.',
    };
  }

  if (status === 403 || serverCode === 'GEMINI_AUTH_ERROR') {
    return {
      category: 'gemini_auth',
      status,
      message:
        serverMsg ||
        'Gemini API key was rejected or lacks permission (HTTP 403). Verify GEMINI_API_KEY in server settings.',
    };
  }

  if (status === 502 || serverCode === 'INVALID_AI_RESPONSE') {
    return {
      category: 'invalid_response',
      status,
      message:
        serverMsg ||
        `${actionLabel} received an invalid or malformed AI response (HTTP 502). Please retry.`,
    };
  }

  if (status === 400) {
    return {
      category: 'validation',
      status,
      message: serverMsg || 'Submitted input did not pass validation (HTTP 400).',
    };
  }

  return {
    category: 'unknown',
    status,
    message: serverMsg || `${actionLabel} failed with server status ${status}. Please try again.`,
  };
}

export function formatClientFetchException(
  err: unknown,
  actionLabel = 'Analysis'
): ParsedApiError {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return {
      category: 'timeout',
      message: `${actionLabel} timed out waiting for the server response. Please retry or analyze a shorter document.`,
    };
  }
  if (err instanceof TypeError) {
    return {
      category: 'network',
      message: `Network error connecting to the CLARIVO API (${err.message || 'request failed'}). Check your connection and try again.`,
    };
  }
  return {
    category: 'unknown',
    message:
      err instanceof Error
        ? err.message
        : `Unexpected error during ${actionLabel.toLowerCase()}.`,
  };
}
