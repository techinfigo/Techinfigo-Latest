/**
 * I8: CRM-facing APIs (portal-admin, crm-push, cred-requests, proposals) are called
 * only by the Techinfigo CRM app, which runs on another domain. They used to echo
 * ANY origin (Access-Control-Allow-Origin: <origin> || '*'), which lets any website
 * make cross-site calls to them. This limits the allowed origin to the CRM's own
 * domain (plus anything set in CRM_APP_URL, and localhost in development).
 *
 * The known CRM origin is hard-coded as a safe default so these APIs keep working
 * even if the CRM_APP_URL env var is not set on the server.
 */

const DEFAULT_CRM_ORIGINS = ['https://crm.techinfigo.com'];

const clean = (s: string | undefined | null): string | null => {
  if (!s) return null;
  try {
    return new URL(s).origin;
  } catch {
    return null;
  }
};

function allowedOrigins(): string[] {
  const list = new Set<string>(DEFAULT_CRM_ORIGINS);
  // Extra origins from env (comma-separated), e.g. a preview deployment URL.
  (process.env.CRM_APP_URL || '')
    .split(',')
    .map((s) => clean(s.trim()))
    .forEach((o) => o && list.add(o));
  if (process.env.NODE_ENV !== 'production') {
    list.add('http://localhost:3000');
    list.add('http://localhost:5173');
  }
  return [...list];
}

/** Returns the request's Origin if it is an allowed CRM origin, else null. */
export function allowOrigin(request: Request): string | null {
  const origin = clean(request.headers.get('origin'));
  if (!origin) return null;
  return allowedOrigins().includes(origin) ? origin : null;
}
