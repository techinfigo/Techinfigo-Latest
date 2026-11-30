import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { rateLimit } from '../../../../lib/rate-limit';
import { PORTAL_COOKIE, readPortal } from '../../../../lib/portal';

/**
 * Voice → lead: takes the spoken text (from the phone's speech-to-text) and uses
 * Gemini to pull out the lead's details. The Gemini key stays on the server.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MODEL = process.env.GEMINI_MODEL || 'gemini-2.0-flash-lite';

export async function POST(request: Request) {
  const H = { 'Cache-Control': 'no-store' };
  const session = await readPortal((await cookies()).get(PORTAL_COOKIE)?.value);
  if (!session) return NextResponse.json({ ok: false, error: 'Please log in again.' }, { status: 401, headers: H });
  if (!rateLimit(`portalparse:${session.clientId}`, 60, 60 * 60 * 1000).allowed)
    return NextResponse.json({ ok: false, error: 'Please try again shortly.' }, { status: 429, headers: H });

  const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
  const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 1500) : '';
  if (!text) return NextResponse.json({ ok: false, error: 'Nothing was heard.' }, { status: 400, headers: H });

  const key = process.env.GEMINI_API_KEY;
  if (!key) return NextResponse.json({ ok: false, error: 'Voice fill is not set up yet.', needsKey: true }, { status: 200, headers: H });

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
  const prompt = `You extract CRM lead details from a short spoken note that may be in Hindi, Hinglish or English. Today is ${today} (India, Asia/Kolkata timezone). Understand words like "aaj"=today, "kal"=tomorrow, "parson"=day after tomorrow, "agle hafte"=next week, weekday names, and times like "shaam 5 baje"=5pm.
Return ONLY a JSON object with these string keys (use "" when not mentioned):
- name: the person's name
- phone: digits only, 10 digits if an Indian mobile is spoken
- company: their business or brand name
- service: what they want / are enquiring about
- budget: any budget mentioned
- followUpDate: a date as YYYY-MM-DD if a follow-up day is mentioned, else ""
- notes: any other useful detail
Spoken note: """${text}"""`;

  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0 },
      }),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      console.error('[parse-lead] gemini error', res.status, t.slice(0, 300));
      // 429 = free-tier limit reached; tell the client to let the user type.
      return NextResponse.json({ ok: false, error: res.status === 429 ? 'AI limit reached — please fill it in by hand.' : 'Could not read that — please type it in.', limit: res.status === 429 }, { status: 200, headers: H });
    }
    const j = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const raw = j?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    let lead: Record<string, string> = {};
    try { lead = JSON.parse(raw); } catch { lead = {}; }
    const pick = (k: string) => (typeof lead[k] === 'string' ? lead[k].trim().slice(0, 300) : '');
    return NextResponse.json({
      ok: true,
      lead: {
        name: pick('name'),
        phone: pick('phone').replace(/[^\d+]/g, '').slice(0, 15),
        company: pick('company'),
        service: pick('service'),
        budget: pick('budget'),
        followUpDate: pick('followUpDate'),
        notes: pick('notes'),
      },
      transcript: text,
    }, { headers: H });
  } catch (e) {
    console.error('[parse-lead]', e);
    return NextResponse.json({ ok: false, error: 'Could not read that — please type it in.' }, { status: 200, headers: H });
  }
}
