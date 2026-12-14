import { NextResponse } from 'next/server';

/**
 * I8: receives Content-Security-Policy violation reports (the policy runs in
 * report-only mode, so nothing is ever blocked — the browser just POSTs here
 * what WOULD have been blocked). We log a short line to the server logs so the
 * policy can be tuned before it is ever enforced. Always answers 204 quickly.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const text = await request.text();
    if (text && text.length < 20_000) {
      // Keep it compact; these can be noisy.
      console.warn('[csp-report]', text.slice(0, 2000));
    }
  } catch {
    /* ignore — a report that cannot be read is not worth failing on */
  }
  return new NextResponse(null, { status: 204 });
}

// Some browsers probe with OPTIONS first.
export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
