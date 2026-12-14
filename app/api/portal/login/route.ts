import { NextResponse } from 'next/server';
import { isCrmConfigured } from '../../../../lib/crm';
import { clientKey, rateLimit } from '../../../../lib/rate-limit';
import { PORTAL_COOKIE, login, portalCookie } from '../../../../lib/portal';
import { loginLockStatus, recordLoginFail, clearLoginFails } from '../../../../lib/login-lock';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const H = { 'Cache-Control': 'no-store' };
  if (!isCrmConfigured()) return NextResponse.json({ ok: false, error: 'Login is temporarily unavailable. Please try again shortly.' }, { status: 503, headers: H });
  // First line: best-effort per-IP throttle (in-memory).
  if (!rateLimit(`portallogin:${clientKey(request)}`, 10, 15 * 60 * 1000).allowed)
    return NextResponse.json({ ok: false, error: 'Too many attempts. Please try again after 15 minutes, or WhatsApp Techinfigo.' }, { status: 429, headers: H });
  const body = (await request.json().catch(() => null)) as { phone?: unknown; password?: unknown } | null;

  // I5: reliable per-PHONE lock (Firestore). Blocks a number after 5 wrong tries.
  const lock = await loginLockStatus(body?.phone);
  if (lock.locked) {
    const mins = Math.max(1, Math.ceil(lock.retryAfterSeconds / 60));
    return NextResponse.json({ ok: false, error: `Too many wrong attempts. Please try again in about ${mins} minute${mins > 1 ? 's' : ''}, or WhatsApp Techinfigo.` }, { status: 429, headers: H });
  }

  const token = await login(body?.phone, body?.password).catch((e) => {
    console.error('[portal login]', e);
    return null;
  });
  if (!token) {
    await recordLoginFail(body?.phone);
    return NextResponse.json({ ok: false, error: 'Incorrect mobile number or password.' }, { status: 401, headers: H });
  }
  await clearLoginFails(body?.phone); // good password → clear the counter
  const res = NextResponse.json({ ok: true }, { headers: H });
  res.cookies.set(PORTAL_COOKIE, token, portalCookie);
  return res;
}
