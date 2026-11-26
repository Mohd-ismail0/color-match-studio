// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalibrationCodePanel } from '@/components/colorCorrector/CalibrationCodePanel';
import {
  PublicApiError,
  correctImageViaCode,
  describePublicApiError,
  resolvePublicBaseUrl,
  verifyCalibrationCode,
} from '@/lib/publicApi';

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });
}

const PRESET_OK = {
  code: 'LC2-D7KNQ7ZZZ460Y3XYZ0MA40C63618J650D2E2Q1Y2N29K91NHBS9RB',
  tier: 'd',
  points: 8,
  residual: 6.42,
  warnings: ['This calibration clips about 30% of typical colour channels.'],
  diagnostics: {
    clippingFraction: 0.3,
    saturationRetention: 0.912,
    minAnchorSeparation: null,
    rank1: false,
  },
};

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('resolvePublicBaseUrl', () => {
  it('falls back to the page origin so the hosted app calls its own API', () => {
    expect(resolvePublicBaseUrl('')).toContain(window.location.origin);
    expect(resolvePublicBaseUrl(null)).toContain(window.location.origin);
  });

  it('accepts any https origin and loopback http only', () => {
    expect(resolvePublicBaseUrl('https://colour.xsama.org/')).toBe('https://colour.xsama.org');
    expect(resolvePublicBaseUrl('http://127.0.0.1:8081')).toBe('http://127.0.0.1:8081');
    expect(resolvePublicBaseUrl('http://localhost:8081')).toBe('http://localhost:8081');
  });

  it('refuses to carry a code or an image over plain http to a remote host', () => {
    expect(() => resolvePublicBaseUrl('http://colour.example.com')).toThrowError(PublicApiError);
    try {
      resolvePublicBaseUrl('http://colour.example.com');
    } catch (error) {
      expect((error as PublicApiError).code).toBe('INSECURE_BASE_URL');
    }
    expect(() => resolvePublicBaseUrl('not-a-url')).toThrowError(/not a valid API origin/);
  });
});

describe('verifyCalibrationCode', () => {
  it('POSTs the code with no credential at all', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(PRESET_OK));
    vi.stubGlobal('fetch', fetchMock);

    const result = await verifyCalibrationCode(PRESET_OK.code, 'https://colour.xsama.org');

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://colour.xsama.org/v1/public/preset');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['authorization']).toBeUndefined();
    expect(JSON.parse(String(init.body))).toEqual({ code: PRESET_OK.code });
    expect(result.tier).toBe('d');
    expect(result.points).toBe(8);
    expect(result.diagnostics.saturationRetention).toBeCloseTo(0.912);
    expect(result.warnings).toHaveLength(1);
  });

  it('surfaces the server verdict for a broken code', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        jsonResponse(
          { error: { code: 'CHECKSUM_MISMATCH', message: 'That code does not match its checksum.' } },
          { status: 400 }
        )
    );
    await expect(verifyCalibrationCode('LC2-broken', 'https://colour.xsama.org')).rejects.toMatchObject({
      name: 'PublicApiError',
      status: 400,
      code: 'CHECKSUM_MISMATCH',
    });
  });

  it('requires a code before it spends a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(verifyCalibrationCode('   ')).rejects.toMatchObject({ code: 'CODE_REQUIRED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('correctImageViaCode', () => {
  it('sends the abuse word as a header and reads the verdict back from headers', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('png', {
          status: 200,
          headers: {
            'content-type': 'image/png',
            'x-calibration-tier': 'd',
            'x-calibration-points': '8',
            'x-calibration-residual': '6.42',
            'x-calibration-warnings': 'clips 30%,rank-1 fit',
          },
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const outcome = await correctImageViaCode({
      code: PRESET_OK.code,
      imageBase64: 'aW1n',
      word: 'Saffron',
      baseUrl: 'https://colour.xsama.org',
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://colour.xsama.org/v1/public/correct');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-calibration-word']).toBe('Saffron');
    expect(headers.authorization).toBeUndefined();
    expect(JSON.parse(String(init.body))).toEqual({ code: PRESET_OK.code, imageBase64: 'aW1n' });
    expect(await outcome.blob.text()).toBe('png');
    expect(outcome.tier).toBe('d');
    expect(outcome.points).toBe(8);
    expect(outcome.warnings).toEqual(['clips 30%', 'rank-1 fit']);
  });

  it('omits the word header when none is given and reports rate limits', async () => {
    vi.stubGlobal(
      'fetch',
      async (input: string) =>
        input.endsWith('/preset')
          ? jsonResponse(PRESET_OK)
          : new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many corrections.' } }), {
              status: 429,
              headers: { 'content-type': 'application/json', 'retry-after': '12' },
            })
    );
    await expect(
      correctImageViaCode({ code: PRESET_OK.code, imageBase64: 'aW1n', baseUrl: 'https://colour.xsama.org' })
    ).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 12 });
  });
});

describe('CalibrationCodePanel', () => {
  it('verifies a pasted code and shows the server tier', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(PRESET_OK));
    vi.stubGlobal('fetch', fetchMock);
    render(<CalibrationCodePanel />);

    fireEvent.change(screen.getByLabelText(/Colour code/i), { target: { value: PRESET_OK.code } });
    fireEvent.click(screen.getByRole('button', { name: /Verify code/i }));

    await waitFor(() =>
      expect(screen.getByText(/tier “d” · 8 points · ΔE 6.42/)).toBeTruthy()
    );
    expect(screen.getByText(/This calibration clips about 30%/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not offer the server image path unless the caller allows uploads', () => {
    render(<CalibrationCodePanel />);
    expect(screen.queryByLabelText(/Test image/i)).toBeNull();
    cleanup();
    render(<CalibrationCodePanel allowImageTest />);
    expect(screen.getByLabelText(/Test image/i)).toBeTruthy();
  });
});
