/**
 * Client for the *stateless public* surface of the calibration API.
 *
 * The colour code produced by the browser calibration IS the calibration: the
 * server re-derives exactly the same matrix from it, so this client carries no
 * bearer token and the app stores no profile. A code is a shared input, never a
 * secret — whoever holds the code holds the calibration, so treat a code you
 * have pasted here as something anyone with that string can reproduce.
 *
 * Nothing on this surface is authenticated, which means an image sent here
 * leaves the browser: hence `allowUploads` callers must show that plainly.
 */

export interface PublicPresetResult {
  code: string;
  tier: string;
  points: number;
  residual: number;
  warnings: string[];
  diagnostics: {
    clippingFraction: number;
    saturationRetention: number;
    minAnchorSeparation: number | null;
    rank1: boolean;
  };
}

export interface PublicCorrectionResult {
  blob: Blob;
  tier: string;
  points: number;
  residual: number;
  warnings: string[];
}

export class PublicApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds: number | null;

  constructor(
    status: number,
    code: string,
    message: string,
    retryAfterSeconds: number | null = null
  ) {
    super(message);
    this.name = 'PublicApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

/**
 * Resolve where to call. Blank means the page's own origin, so the hosted app
 * talks to the API that served it. Plain http is accepted only for loopback:
 * pasted codes and uploaded product photos must not cross a network in clear.
 */
export function resolvePublicBaseUrl(baseUrl?: string | null): string {
  const fallback =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://127.0.0.1:8081';
  const raw = (baseUrl ?? '').trim() || fallback;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PublicApiError(0, 'INVALID_BASE_URL', `"${raw}" is not a valid API origin.`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new PublicApiError(0, 'INVALID_BASE_URL', `Only http(s) API origins are supported (got ${url.protocol}).`);
  }
  if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new PublicApiError(
      0,
      'INSECURE_BASE_URL',
      'Plain http is only allowed for a loopback API host. Use an https:// origin so the colour code and your images stay private in transit.'
    );
  }
  return url.origin;
}

function toPublicApiError(response: Response, payload: unknown): PublicApiError {
  const record = (payload ?? {}) as { error?: { code?: string; message?: string } };
  const code = record.error?.code ?? `HTTP_${response.status}`;
  const message =
    record.error?.message ??
    (response.ok ? 'The API returned an unexpected response.' : `Request failed with ${response.status}.`);
  const retryAfter = Number(response.headers.get('retry-after'));
  return new PublicApiError(
    response.status,
    code,
    message,
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null
  );
}

async function readErrorBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function verifyCalibrationCode(
  code: string,
  baseUrl?: string | null
): Promise<PublicPresetResult> {
  const trimmed = (code ?? '').trim();
  if (!trimmed) {
    throw new PublicApiError(0, 'CODE_REQUIRED', 'Paste a colour code first.');
  }
  const response = await fetch(`${resolvePublicBaseUrl(baseUrl)}/v1/public/preset`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: trimmed }),
    cache: 'no-store',
  });
  const payload = await readErrorBody(response);
  if (!response.ok) {
    throw toPublicApiError(response, payload);
  }
  const result = payload as Partial<PublicPresetResult> | null;
  if (!result || typeof result.tier !== 'string' || typeof result.points !== 'number') {
    throw new PublicApiError(response.status, 'BAD_RESPONSE', 'The API returned an unreadable preset verdict.');
  }
  return {
    code: typeof result.code === 'string' ? result.code : trimmed,
    tier: result.tier,
    points: result.points,
    residual: typeof result.residual === 'number' ? result.residual : Number.NaN,
    warnings: Array.isArray(result.warnings) ? result.warnings.filter((w): w is string => typeof w === 'string') : [],
    diagnostics: {
      clippingFraction: result.diagnostics?.clippingFraction ?? Number.NaN,
      saturationRetention: result.diagnostics?.saturationRetention ?? Number.NaN,
      minAnchorSeparation: result.diagnostics?.minAnchorSeparation ?? null,
      rank1: Boolean(result.diagnostics?.rank1),
    },
  };
}

export async function correctImageViaCode(options: {
  code: string;
  imageBase64: string;
  word?: string | null;
  baseUrl?: string | null;
  signal?: AbortSignal;
}): Promise<PublicCorrectionResult> {
  const trimmed = (options.code ?? '').trim();
  if (!trimmed) {
    throw new PublicApiError(0, 'CODE_REQUIRED', 'Paste a colour code first.');
  }
  if (!options.imageBase64) {
    throw new PublicApiError(0, 'IMAGE_REQUIRED', 'Choose an image to correct.');
  }
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const word = (options.word ?? '').trim();
  // Abuse brake published with the app; it is not a secret and carries no
  // authorisation meaning. Sent as a header so it never lands in a URL log.
  if (word) headers['x-calibration-word'] = word;

  const response = await fetch(`${resolvePublicBaseUrl(options.baseUrl)}/v1/public/correct`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ code: trimmed, imageBase64: options.imageBase64 }),
    signal: options.signal,
    cache: 'no-store',
  });
  if (!response.ok) {
    throw toPublicApiError(response, await readErrorBody(response));
  }
  const blob = await response.blob();
  const points = Number(response.headers.get('x-calibration-points'));
  const residual = Number(response.headers.get('x-calibration-residual'));
  const warningsHeader = response.headers.get('x-calibration-warnings');
  return {
    blob,
    tier: response.headers.get('x-calibration-tier') ?? '',
    points: Number.isFinite(points) ? points : 0,
    residual: Number.isFinite(residual) ? residual : Number.NaN,
    warnings: warningsHeader
      ? warningsHeader
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean)
      : [],
  };
}

/** Base64 of a file without the data-URL prefix (the API wants bare base64). */
export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result ?? '');
      const comma = value.indexOf(',');
      resolve(comma >= 0 ? value.slice(comma + 1) : value);
    };
    reader.onerror = () => reject(new PublicApiError(0, 'READ_FAILED', 'Could not read that file.'));
    reader.readAsDataURL(file);
  });
}

export function describePublicApiError(error: unknown): string {
  if (error instanceof PublicApiError) {
    const suffix = error.retryAfterSeconds ? ` Retry in ${error.retryAfterSeconds}s.` : '';
    return `${error.message}${suffix}`;
  }
  if (error instanceof DOMException && error.name === 'AbortError') return 'Cancelled.';
  if (error instanceof TypeError) return 'Could not reach the API. Check the base URL and your connection.';
  return error instanceof Error ? error.message : 'Unexpected error.';
}
