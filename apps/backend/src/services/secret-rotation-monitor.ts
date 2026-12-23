const ROTATION_PERIOD_MS = 90 * 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

const ROTATABLE_SECRETS = [
  {
    target: 'jwt',
    secretVariable: 'JWT_SECRET',
    rotatedAtVariable: 'JWT_SECRET_LAST_ROTATED_AT',
  },
  {
    target: 'api',
    secretVariable: 'API_CREDENTIAL_FALLBACK_SECRET',
    rotatedAtVariable: 'API_CREDENTIAL_FALLBACK_SECRET_LAST_ROTATED_AT',
  },
  {
    target: 'oracle',
    secretVariable: 'ORACLE_SECRET_KEY',
    rotatedAtVariable: 'ORACLE_SECRET_KEY_LAST_ROTATED_AT',
  },
  {
    target: 'lichess',
    secretVariable: 'LICHESS_API_TOKEN',
    rotatedAtVariable: 'LICHESS_API_TOKEN_LAST_ROTATED_AT',
  },
  {
    target: 'chessdotcom',
    secretVariable: 'CHESSDOTCOM_API_KEY',
    rotatedAtVariable: 'CHESSDOTCOM_API_KEY_LAST_ROTATED_AT',
  },
] as const;

type RotationStatus = 'missing' | 'invalid' | 'overdue';

export interface RotationAlertLogger {
  error(context: object, message: string): void;
}

function isConfiguredSecret(value: string | undefined): value is string {
  return Boolean(value && !/^YOUR_[A-Z0-9_]+_HERE$/.test(value));
}

export function checkSecretRotation(
  logger: RotationAlertLogger,
  environment: NodeJS.ProcessEnv = process.env,
  now = Date.now(),
): void {
  for (const secret of ROTATABLE_SECRETS) {
    if (!isConfiguredSecret(environment[secret.secretVariable])) continue;

    const rotatedAt = environment[secret.rotatedAtVariable];
    let status: RotationStatus | undefined;
    let ageDays: number | undefined;

    if (!rotatedAt) {
      status = 'missing';
    } else {
      const timestamp = Date.parse(rotatedAt);
      if (
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(rotatedAt) ||
        !Number.isFinite(timestamp) ||
        !new Date(timestamp).toISOString().startsWith(rotatedAt.slice(0, 19)) ||
        timestamp > now
      ) {
        status = 'invalid';
      } else {
        ageDays = Math.floor((now - timestamp) / (24 * 60 * 60 * 1000));
        if (now - timestamp >= ROTATION_PERIOD_MS) status = 'overdue';
      }
    }

    if (status) {
      logger.error(
        {
          rotation_target: secret.target,
          rotation_status: status,
          ...(ageDays === undefined ? {} : { age_days: ageDays }),
        },
        'secret_rotation_alert',
      );
    }
  }
}

export function startSecretRotationMonitor(
  logger: RotationAlertLogger,
): () => void {
  if (process.env.NODE_ENV !== 'production') return () => undefined;

  checkSecretRotation(logger);
  const interval = setInterval(
    () => checkSecretRotation(logger),
    CHECK_INTERVAL_MS,
  );
  interval.unref();
  return () => clearInterval(interval);
}
