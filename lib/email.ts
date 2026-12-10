/**
 * Email sending via Resend (free tier). Set RESEND_API_KEY in the environment.
 * EMAIL_FROM should be an address on a domain you've verified in Resend, e.g.
 * "Techinfigo <no-reply@techinfigo.com>". Until a domain is verified, Resend
 * only delivers to your own account email.
 */
export function emailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY;
}

export async function sendEmail(to: string, subject: string, html: string): Promise<{ ok: boolean; error?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: 'Email is not set up yet (RESEND_API_KEY missing).' };
  const from = process.env.EMAIL_FROM || 'Techinfigo <onboarding@resend.dev>';
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, html }),
    });
    if (res.ok) return { ok: true };
    const t = await res.text().catch(() => '');
    return { ok: false, error: `Email provider said: ${res.status} ${t.slice(0, 200)}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Email send failed.' };
  }
}

/** A simple branded wrapper for transactional emails. */
export function emailShell(title: string, bodyHtml: string): string {
  return `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#001d21">
    <div style="font-weight:800;font-size:20px;color:#001d21">TECH<span style="color:#fcb632">INFIGO</span></div>
    <h2 style="font-size:18px;margin:16px 0 8px">${title}</h2>
    <div style="font-size:14px;line-height:1.6;color:#334155">${bodyHtml}</div>
    <p style="font-size:12px;color:#94a3b8;margin-top:24px">If you didn't expect this email, you can ignore it.</p>
  </div>`;
}

/** 6-digit numeric OTP. */
export function makeOtp(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}
