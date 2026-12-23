import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureHttpsSecurity } from '../../src/middleware/https.js';

describe('HTTPS security middleware', () => {
  function createApp() {
    const app = express();
    configureHttpsSecurity(app, true);
    app.get('/health', (_req, res) => res.sendStatus(200));
    return app;
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rejects insecure production requests', async () => {
    const response = await request(createApp()).get('/health');

    expect(response.status).toBe(426);
    expect(response.body.error).toBe('HTTPS is required');
    expect(response.headers['strict-transport-security']).toBeUndefined();
  });

  it('sets HSTS on secure production responses', async () => {
    vi.stubEnv('TRUST_PROXY', '1');
    const response = await request(createApp())
      .get('/health')
      .set('X-Forwarded-Proto', 'https');

    expect(response.status).toBe(200);
    expect(response.headers['strict-transport-security']).toBe('max-age=31536000');
  });

  it('does not trust every forwarded header when configured with TRUST_PROXY=true', () => {
    vi.stubEnv('TRUST_PROXY', 'true');

    expect(() => createApp()).toThrow(/TRUST_PROXY=true is unsafe/);
  });
});
