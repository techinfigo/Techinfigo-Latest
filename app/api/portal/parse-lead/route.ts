import { NextResponse } from 'next/server';

/**
 * I9: "voice fill" (speech → Gemini → lead details) is TURNED OFF for now, by
 * Sachin's decision ("no Gemini"). This route no longer calls Gemini or any AI;
 * it just tells the client to type the details in. The portal UI no longer shows
 * the voice button either. Kept as a stub so old app versions still get a clean
 * answer and the feature can be re-enabled later if wanted.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  return NextResponse.json(
    { ok: false, error: 'Voice fill is turned off — please type the details.' },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
