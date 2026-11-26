// @vitest-environment node
// The stateless contract: a deployment with no database still corrects images,
// because the browser-computed colour code carries the calibration. A DB-less
// boot must therefore start, report ready, serve the public routes, and say
// "disabled" (501) rather than "broken" (503) on the stored-profile routes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { colorApi, type ColorApiServer } from './server';
import { nullStore, isStateless, PERSISTENCE_DISABLED_MESSAGE } from './nullStore';
import { encodePreset } from './preset';
import { openStoreFromEnvironment, resolveDbBackend } from './bootstrap';

const KEY = 'vitest-stateless-4f1c9a7e2b8d6c0f3a5e1d9b7c4a2f';
const WORD = 'Saffron';

const cardPatches = [
  { sampledColor: { r: 236, g: 228, b: 214 }, targetColor: { r: 255, g: 255, b: 255 }, role: 'white' as const },
  { sampledColor: { r: 128, g: 124, b: 118 }, targetColor: { r: 122, g: 122, b: 122 }, role: 'grey' as const },
  { sampledColor: { r: 26, g: 24, b: 26 }, targetColor: { r: 12, g: 12, b: 12 }, role: 'black' as const },
  { sampledColor: { r: 196, g: 82, b: 74 }, targetColor: { r: 195, g: 62, b: 51 }, role: 'custom' as const },
  { sampledColor: { r: 78, g: 132, b: 92 }, targetColor: { r: 60, g: 130, b: 82 }, role: 'custom' as const },
  { sampledColor: { r: 74, g: 100, b: 168 }, targetColor: { r: 51, g: 96, b: 170 }, role: 'custom' as const },
];

let server: ColorApiServer;
let base: string;
let imageBase64: string;
let code: string;

beforeAll(async () => {
  // The public word is the abuse brake on image correction, not an access key:
  // the calibration itself travels inside the colour code.
  server = colorApi(KEY, { store: nullStore(), publicPassphrase: WORD });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server did not bind');
  base = `http://127.0.0.1:${address.port}`;
  code = encodePreset('d', cardPatches);
  const png = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 200, g: 150, b: 120 } },
  })
    .png()
    .toBuffer();
  imageBase64 = png.toString('base64');
});

afterAll(async () => {
  await server.shutdown();
});

describe('stateless boot', () => {
  it('selects the null store even when a DATABASE_URL is left in the environment', async () => {
    // Coolify keeps historical secrets in the env; `none` must outrank them so
    // a redeploy cannot reopen a database that the design no longer needs.
    const opened = await openStoreFromEnvironment({
      NODE_ENV: 'production',
      COLOR_DB_BACKEND: 'none',
      DATABASE_URL: 'postgresql://user:***@127.0.0.1:1/unused',
    });
    expect(opened.backend).toBe('none');
    expect(isStateless(opened.store)).toBe(true);
    await opened.store.close();
    await opened.store.ping();
  });

  it('keeps postgres preferred when no backend is declared', () => {
    expect(resolveDbBackend({ DATABASE_URL: 'postgresql://x' })).toBe('postgres');
    expect(resolveDbBackend({})).toBe('sqlite');
    expect(resolveDbBackend({ COLOR_DB_BACKEND: 'NONE' })).toBe('none');
    expect(() => resolveDbBackend({ COLOR_DB_BACKEND: 'mysql' })).toThrow(/none/);
  });

  it('reports the backend in health and readiness without a store', async () => {
    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
    expect((await health.json()).backend).toBe('none');

    const ready = await fetch(`${base}/ready`);
    expect(ready.status).toBe(200);
    expect(await ready.json()).toMatchObject({ status: 'ready', backend: 'none', persistence: 'disabled' });
  });

  it('serves the public routes with no credential at all', async () => {
    const res = await fetch(`${base}/v1/public/preset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tier?: string; points?: number; residual?: number };
    expect(body).toMatchObject({ tier: 'd', points: 6 });
    expect(typeof body.residual).toBe('number');
  });

  it('corrects an image from the colour code alone', async () => {
    const res = await fetch(`${base}/v1/public/correct`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Calibration-Word': WORD },
      body: JSON.stringify({ code, imageBase64 }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('image/png');
    const png = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(png.width).toBe(8);
  });

  it('answers 501 on the stored-profile routes instead of pretending to have data', async () => {
    const res = await fetch(`${base}/v1/calibrations`, { headers: { Authorization: `Bearer ${KEY}` } });
    expect(res.status).toBe(501);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('PERSISTENCE_DISABLED');
    expect(body.error.message).toContain('/v1/public/correct');
  });

  it('answers 501 for a matrix-free /v1/correct that would need a revision lookup', async () => {
    const res = await fetch(`${base}/v1/correct`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64, calibration: { profileId: 'nope', revision: 1 } }),
    });
    expect(res.status).toBe(501);
  });

  it('still hides the admin surface from hosts outside the allowlist', async () => {
    const guarded = colorApi(KEY, { store: nullStore(), managementHosts: ['admin.invalid'] });
    await new Promise<void>((resolve) => guarded.listen(0, '127.0.0.1', resolve));
    const address = guarded.address();
    if (!address || typeof address === 'string') throw new Error('server did not bind');
    try {
      const res = await fetch(`http://127.0.0.1:${address.port}/v1/calibrations`, {
        headers: { Authorization: `Bearer ${KEY}` },
      });
      // 404 before 501: an unrelated host must not learn the route exists.
      expect(res.status).toBe(404);
    } finally {
      await guarded.shutdown();
    }
  });

  it('keeps the disabled-store message actionable', () => {
    expect(PERSISTENCE_DISABLED_MESSAGE).toContain('COLOR_DB_BACKEND=none');
  });
});
