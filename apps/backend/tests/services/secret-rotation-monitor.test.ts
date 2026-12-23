import { describe, expect, it, vi } from 'vitest';
import { checkSecretRotation } from '../../src/services/secret-rotation-monitor.js';

describe('secret rotation monitor', () => {
  const now = Date.parse('2026-12-22T00:00:00.000Z');

  it('alerts when configured secrets lack rotation metadata or exceed 90 days', () => {
    const error = vi.fn();

    checkSecretRotation(
      { error },
      {
        JWT_SECRET: 'configured-jwt-secret',
        ORACLE_SECRET_KEY: 'configured-oracle-key',
        ORACLE_SECRET_KEY_LAST_ROTATED_AT: '2026-09-22T00:00:00.000Z',
        LICHESS_API_TOKEN: 'YOUR_LICHESS_TOKEN_HERE',
      },
      now,
    );

    expect(error).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(
      { rotation_target: 'jwt', rotation_status: 'missing' },
      'secret_rotation_alert',
    );
    expect(error).toHaveBeenCalledWith(
      { rotation_target: 'oracle', rotation_status: 'overdue', age_days: 91 },
      'secret_rotation_alert',
    );
  });

  it('does not alert for a recently rotated configured secret', () => {
    const error = vi.fn();

    checkSecretRotation(
      { error },
      {
        JWT_SECRET: 'configured-jwt-secret',
        JWT_SECRET_LAST_ROTATED_AT: '2026-12-01T00:00:00.000Z',
      },
      now,
    );

    expect(error).not.toHaveBeenCalled();
  });

  it('alerts when rotation metadata is not an ISO-8601 UTC timestamp', () => {
    const error = vi.fn();

    checkSecretRotation(
      { error },
      {
        JWT_SECRET: 'configured-jwt-secret',
        JWT_SECRET_LAST_ROTATED_AT: '12/01/2026',
      },
      now,
    );

    expect(error).toHaveBeenCalledWith(
      { rotation_target: 'jwt', rotation_status: 'invalid' },
      'secret_rotation_alert',
    );
  });
});
