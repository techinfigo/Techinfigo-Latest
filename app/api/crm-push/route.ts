import { NextResponse } from 'next/server';
import { getVapidKeys, removeDevice, saveDevice, sendTest, verifyCrmUser } from '../../../lib/crm-push';
import { isCrmConfigured } from '../../../lib/crm';
import { clientKey, rateLimit } from '../../../lib/rate-limit';
import { allowOrigin } from '../../../lib/cors';

/**
 * Phone alerts for the CRM.
 *  POST   { idToken, token, origin, device }  → turn alerts on for this device
 *  POST ?test=1 { idToken, token }            → send a test alert to this device
 *  DELETE { idToken, token }                  → turn alerts off for this device
 *  GET                                        → the public Web Push key the app subscribes with
 *
 * Called from the CRM app (a different domain), so it answers CORS. No cookies
 * are used: every call is authorised by the CRM user's Firebase ID token.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function cors(request: Request): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  const origin = allowOrigin(request); // I8: only the CRM's own origin, not any origin
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

export async function GET(request: Request) {
  const headers = cors(request);
  if (!isCrmConfigured()) return NextResponse.json({ ok: false }, { status: 503, headers });
  const limit = rateLimit(`crm-push-key:${clientKey(request)}`, 60, 60 * 60 * 1000);
  if (!limit.allowed) return NextResponse.json({ ok: false }, { status: 429, headers });
  try {
    const { publicKey } = await getVapidKeys();
    return NextResponse.json({ ok: true, publicKey }, { headers: { ...headers, 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[crm-push] key failed:', error);
    return NextResponse.json({ ok: false }, { status: 500, headers });
  }
}

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: cors(request) });
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null);
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
}

export async function POST(request: Request) {
  const headers = cors(request);
  const limit = rateLimit(`crm-push:${clientKey(request)}`, 30, 60 * 60 * 1000);
  if (!limit.allowed) return NextResponse.json({ ok: false, error: 'Too many requests.' }, { status: 429, headers });

  const body = await readBody(request);
  if (!body) return NextResponse.json({ ok: false, error: 'Bad request.' }, { status: 400, headers });

  const user = await verifyCrmUser(body.idToken);
  if (!user) return NextResponse.json({ ok: false, error: 'Only the CRM owner can turn on alerts.' }, { status: 403, headers });

  try {
    if (new URL(request.url).searchParams.get('test') === '1') {
      const result = typeof body.token === 'string' ? await sendTest(body.token) : { sent: 0, detail: 'no device token' };
      return NextResponse.json(
        { ok: result.sent > 0, error: result.sent > 0 ? undefined : result.detail },
        { status: result.sent > 0 ? 200 : 404, headers },
      );
    }
    const saved = await saveDevice(user, body.token, body.origin, body.device);
    return NextResponse.json({ ok: saved }, { status: saved ? 200 : 400, headers });
  } catch (error) {
    console.error('[crm-push] failed:', error);
    return NextResponse.json({ ok: false, error: 'Could not save alerts.' }, { status: 500, headers });
  }
}

export async function DELETE(request: Request) {
  const headers = cors(request);
  const body = await readBody(request);
  const user = body ? await verifyCrmUser(body.idToken) : null;
  if (!user) return NextResponse.json({ ok: false }, { status: 403, headers });
  await removeDevice(body!.token).catch(() => {});
  return NextResponse.json({ ok: true }, { headers });
}
