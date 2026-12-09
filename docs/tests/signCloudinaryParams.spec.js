import { vi, describe, it, beforeEach, afterEach, expect } from 'vitest';
import { v2 as cloudinary } from 'cloudinary';

import { POST } from '../src/pages/api/sign-cloudinary-params';

const SECRET = 'test-secret';
const PRESET = 'astro-cloudinary-signed';
const NOW_MS = Date.UTC(2026, 10, 27, 12, 0, 0);
const NOW = NOW_MS / 1000;

// Sends the raw text as the request body, so malformed JSON can be tested too.
function callRaw(text) {
  const request = new Request('http://localhost/api/sign-cloudinary-params', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: text,
  });

  return POST({ request });
}

function call(body) {
  return callRaw(JSON.stringify(body));
}

function upload(overrides = {}) {
  return { timestamp: NOW, source: 'uw', upload_preset: PRESET, ...overrides };
}

async function expectBadRequest(res, error) {
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error });
}

describe('docs/src/pages/api/sign-cloudinary-params', () => {
  beforeEach(() => {
    vi.stubEnv('CLOUDINARY_API_SECRET', SECRET);
    // Only fake the clock, faking timers would stall reading the request body.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW_MS);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('signs upload requests', () => {
    it('returns the SDK signature for the parameters the widget sends', async () => {
      const paramsToSign = upload();
      const res = await call({ paramsToSign });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        signature: cloudinary.utils.api_sign_request(paramsToSign, SECRET),
      });
    });

    it('accepts a timestamp exactly at the edge of the window, in both directions', async () => {
      expect((await call({ paramsToSign: upload({ timestamp: NOW + 300 }) })).status).toBe(200);
      expect((await call({ paramsToSign: upload({ timestamp: NOW - 300 }) })).status).toBe(200);
    });
  });

  describe('rejects parameters that are not an upload', () => {
    it.each([
      ['a delete-shaped request', { public_id: 'sample', timestamp: NOW }],
      ['an extra key', upload({ folder: 'x' })],
      ['overwrite', upload({ overwrite: true })],
      ['notification_url', upload({ notification_url: 'https://example.com' })],
      ['eval', upload({ eval: 'x' })],
    ])('%s', async (_name, paramsToSign) => {
      await expectBadRequest(await call({ paramsToSign }), 'Invalid parameters');
    });
  });

  describe('rejects the wrong upload preset', () => {
    it('a different preset', async () => {
      await expectBadRequest(await call({ paramsToSign: upload({ upload_preset: 'other' }) }), 'Invalid parameters');
    });

    it('no preset', async () => {
      const { upload_preset, ...paramsToSign } = upload();

      await expectBadRequest(await call({ paramsToSign }), 'Invalid parameters');
    });
  });

  describe('rejects malformed requests', () => {
    it.each([
      ['an empty object', {}],
      ['a string', { paramsToSign: 'timestamp=1' }],
      ['null', { paramsToSign: null }],
      ['an array', { paramsToSign: [] }],
      ['a body that is JSON null', null],
    ])('%s', async (_name, body) => {
      await expectBadRequest(await call(body), 'Invalid parameters');
    });

    it.each([
      ['invalid JSON', 'not json'],
      ['an empty body', ''],
    ])('%s', async (_name, text) => {
      await expectBadRequest(await callRaw(text), 'Invalid parameters');
    });
  });

  describe('rejects values that could add a parameter to the signed string', () => {
    it.each([
      ['an & in source', upload({ source: 'uw&tags=smug' })],
      ['an = in source', upload({ source: 'uw=1' })],
      ['a boolean source', upload({ source: true })],
      ['a null source', upload({ source: null })],
      ['an object source', upload({ source: { a: 1 } })],
      ['a null timestamp', upload({ timestamp: null })],
    ])('%s', async (_name, paramsToSign) => {
      await expectBadRequest(await call({ paramsToSign }), 'Invalid parameter value');
    });

    it('an & after the expected preset', async () => {
      await expectBadRequest(
        await call({ paramsToSign: upload({ upload_preset: `${PRESET}&x=1` }) }),
        'Invalid parameters'
      );
    });
  });

  describe('rejects timestamps outside the window', () => {
    it.each([
      ['just past the window in the future', NOW + 301],
      ['an hour in the future', NOW + 3600],
      ['a year in the future', NOW + 31536000],
      ['just past the window in the past', NOW - 301],
      ['a day in the past', NOW - 86400],
      ['a numeric string', String(NOW)],
    ])('%s', async (_name, timestamp) => {
      await expectBadRequest(await call({ paramsToSign: upload({ timestamp }) }), 'Invalid timestamp');
    });

    it('a missing timestamp', async () => {
      const { timestamp, ...paramsToSign } = upload();

      await expectBadRequest(await call({ paramsToSign }), 'Invalid timestamp');
    });

    // JSON can't carry NaN or Infinity (JSON.stringify turns both into null), so
    // these go through as text, the way a raw request body could.
    it.each([
      ['a timestamp too large for a number', '1e999'],
      ['a negative timestamp too large for a number', '-1e999'],
    ])('%s', async (_name, timestamp) => {
      const body = `{"paramsToSign":{"timestamp":${timestamp},"source":"uw","upload_preset":"${PRESET}"}}`;

      await expectBadRequest(await callRaw(body), 'Invalid timestamp');
    });
  });
});
