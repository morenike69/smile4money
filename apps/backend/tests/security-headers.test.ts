import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { securityHeaders } from '../src/middleware/security-headers.js';

describe('security headers', () => {
  const app = express();
  app.use(securityHeaders);
  app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));

  it('sets secure headers on API responses', async () => {
    const response = await request(app).get('/health');

    expect(response.headers['content-security-policy']).toBe(
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('sets secure headers on unmatched responses', async () => {
    const response = await request(app).get('/not-a-route');

    expect(response.headers['content-security-policy']).toBeDefined();
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
});
