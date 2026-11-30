import { NextResponse } from 'next/server';
import { isCrmConfigured } from '../../../../lib/crm';
import { clientKey, rateLimit } from '../../../../lib/rate-limit';
import { PORTAL_COOKIE, login, portalCookie } from '../../../../lib/portal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const H = { 'Cache-Control': 'no-store' };
  if (!isCrmConfigured()) return NextResponse.json({ ok: false, error: 'Login is temporarily unavailable. Please try again shortly.' }, { status: 503, headers: H });
  if (!rateLimit(`portallogin:${clientKey(request)}`, 10, 15 * 60 * 1000).allowed)
    return NextResponse.json({ ok: false, error: 'Too many attempts. Please try again after 15 minutes, or WhatsApp Techinfigo.' }, { status: 429, headers: H });
  const body = (await request.json().catch(() => null)) as { phone?: unknown; password?: unknown } | null;
  const token = await login(body?.phone, body?.password).catch((e) => {
    console.error('[portal login]', e);
    return null;
  });
  if (!token) return NextResponse.json({ ok: false, error: 'Incorrect mobile number or password.' }, { status: 401, headers: H });
  const res = NextResponse.json({ ok: true }, { headers: H });
  res.cookies.set(PORTAL_COOKIE, token, portalCookie);
  return res;
}
