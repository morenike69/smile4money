import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { requireAuth } from '../../src/middleware/auth.js';

describe('authentication failure logging', () => {
  let logLines: string[];

  beforeEach(() => {
    logLines = [];
    vi.spyOn(console, 'log').mockImplementation((line) => {
      logLines.push(String(line));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createApp() {
    const app = express();
    app.set('trust proxy', true);
    app.get('/private', requireAuth, (_req, res) => res.sendStatus(204));
    return app;
  }

  it('logs missing credentials with a safe reason and status', async () => {
    const response = await request(createApp())
      .get('/private')
      .set('X-Forwarded-For', '198.51.100.10');

    expect(response.status).toBe(401);
    expect(logLines.map((line) => JSON.parse(line))).toContainEqual(
      expect.objectContaining({
        message: 'auth_failure',
        auth_failure_reason: 'missing_header',
        status: 401,
      }),
    );
  });

  it('logs invalid signatures without logging the bearer token', async () => {
    const token = jwt.sign({ address: 'G123' }, 'not-the-configured-secret');
    const response = await request(createApp())
      .get('/private')
      .set('X-Forwarded-For', '198.51.100.11')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
    expect(logLines.join('\n')).not.toContain(token);
    expect(logLines.map((line) => JSON.parse(line))).toContainEqual(
      expect.objectContaining({
        message: 'auth_failure',
        auth_failure_reason: 'invalid_signature',
        status: 401,
      }),
    );
  });

  it('emits a rate event at five failures in the five-minute window', async () => {
    const app = createApp();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await request(app)
        .get('/private')
        .set('X-Forwarded-For', '198.51.100.12');
      expect(response.status).toBe(401);
    }

    const entries = logLines.map((line) => JSON.parse(line));
    expect(entries.filter((entry) => entry.message === 'auth_failure')).toHaveLength(5);
    expect(entries).toContainEqual(
      expect.objectContaining({
        message: 'auth_failure_rate_exceeded',
        count: 5,
      }),
    );
    expect(logLines.join('\n')).not.toContain('198.51.100.12');
  });

  it('rejects JWTs without expiry and JWTs that outlive the 15-minute policy', async () => {
    const app = createApp();
    const noExpiry = jwt.sign(
      { address: 'G123', iat: Math.floor(Date.now() / 1000) },
      process.env.JWT_SECRET ?? 'test-secret',
      { noTimestamp: true },
    );
    const longLived = jwt.sign(
      { address: 'G123' },
      process.env.JWT_SECRET ?? 'test-secret',
      { expiresIn: '16m' },
    );

    for (const token of [noExpiry, longLived]) {
      const response = await request(app)
        .get('/private')
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(401);
    }
  });

  it('accepts a signed JWT with the required address and 15-minute lifetime', async () => {
    const token = jwt.sign(
      { address: 'G123' },
      process.env.JWT_SECRET ?? 'test-secret',
      { expiresIn: '15m' },
    );
    const response = await request(createApp())
      .get('/private')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(204);
  });

  it('rejects a raw bearer address instead of treating it as authenticated', async () => {
    const response = await request(createApp())
      .get('/private')
      .set('Authorization', 'Bearer G123');

    expect(response.status).toBe(401);
  });

  it('fails closed when production has a placeholder JWT secret', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', 'YOUR_JWT_SECRET_HERE');
    const token = jwt.sign(
      { address: 'G123' },
      'YOUR_JWT_SECRET_HERE',
      { expiresIn: '15m' },
    );
    const response = await request(createApp())
      .get('/private')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
  });

  it('limits authentication failures to five attempts per client in five minutes', async () => {
    const app = createApp();
    const statuses: number[] = [];

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await request(app)
        .get('/private')
        .set('X-Forwarded-For', '198.51.100.13');
      statuses.push(response.status);
    }

    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    expect(logLines.join('\n')).not.toContain('198.51.100.13');
  });
});
