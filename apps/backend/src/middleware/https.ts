import type { Express, NextFunction, Request, Response } from 'express';

const HSTS_MAX_AGE_SECONDS = 31_536_000;

function configureTrustedProxy(app: Express): void {
  const configured = process.env.TRUST_PROXY?.trim();
  if (!configured || configured.toLowerCase() === 'false' || configured === '0') {
    app.set('trust proxy', false);
    return;
  }
  if (configured.toLowerCase() === 'true') {
    throw new Error('TRUST_PROXY=true is unsafe; configure the specific proxy hop or address');
  }

  const proxySetting = /^\d+$/.test(configured)
    ? Number(configured)
    : configured.split(',').map((value) => value.trim()).filter(Boolean);
  app.set('trust proxy', proxySetting);
}

export function httpsSecurityMiddleware(
  production = process.env.NODE_ENV === 'production',
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!production) {
      next();
      return;
    }

    if (!req.secure) {
      res.status(426).json({ error: 'HTTPS is required' });
      return;
    }

    res.setHeader(
      'Strict-Transport-Security',
      `max-age=${HSTS_MAX_AGE_SECONDS}`,
    );
    next();
  };
}

export function configureHttpsSecurity(
  app: Express,
  production = process.env.NODE_ENV === 'production',
): void {
  configureTrustedProxy(app);
  app.use(httpsSecurityMiddleware(production));
}
