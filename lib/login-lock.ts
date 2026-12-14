/**
 * I5: per-phone login lock, stored in Firestore so it is reliable on Vercel
 * (the in-memory IP limiter in rate-limit.ts resets on every cold start and is
 * per-instance, so it cannot reliably stop a brute-force spread across requests).
 *
 * After MAX_FAILS wrong passwords for a phone number within WINDOW_MS, that
 * number is locked for LOCK_MS. A correct password clears the counter. This is
 * keyed by PHONE NUMBER, not only by IP, so it also stops a slow distributed
 * guess against one account. All Firestore errors fail OPEN (never lock a real
 * user out because of an infra blip) — the scrypt hash still protects the password.
 */
import { crmDb } from './crm';

const LOCKS = 'loginLocks';
const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;

const keyFor = (phoneRaw: unknown): string => {
  const digits = String(phoneRaw ?? '').replace(/\D/g, '');
  return digits.slice(-10) || 'unknown';
};

/** Is this phone number currently locked out? */
export async function loginLockStatus(phoneRaw: unknown): Promise<{ locked: boolean; retryAfterSeconds: number }> {
  try {
    const snap = await crmDb().collection(LOCKS).doc(keyFor(phoneRaw)).get();
    if (!snap.exists) return { locked: false, retryAfterSeconds: 0 };
    const lockedUntil = Number(snap.get('lockedUntil') || 0);
    const now = Date.now();
    if (lockedUntil > now) return { locked: true, retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000) };
    return { locked: false, retryAfterSeconds: 0 };
  } catch {
    return { locked: false, retryAfterSeconds: 0 }; // fail open
  }
}

/** Record one failed attempt; lock the number if it crosses the limit. */
export async function recordLoginFail(phoneRaw: unknown): Promise<void> {
  const ref = crmDb().collection(LOCKS).doc(keyFor(phoneRaw));
  const now = Date.now();
  try {
    await crmDb().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists ? (snap.data() as Record<string, unknown>) : {};
      const firstFailAt = Number(data.firstFailAt || 0);
      const freshWindow = !firstFailAt || now - firstFailAt > WINDOW_MS;
      const fails = (freshWindow ? 0 : Number(data.fails || 0)) + 1;
      if (fails >= MAX_FAILS) {
        // Lock, and reset the counter so the next window starts clean.
        tx.set(ref, { fails: 0, firstFailAt: 0, lockedUntil: now + LOCK_MS, updatedAt: now }, { merge: true });
      } else {
        tx.set(ref, { fails, firstFailAt: freshWindow ? now : firstFailAt, updatedAt: now }, { merge: true });
      }
    });
  } catch {
    /* best effort — never block a login flow because the counter write failed */
  }
}

/** A correct password clears the counter and any lock for this number. */
export async function clearLoginFails(phoneRaw: unknown): Promise<void> {
  try {
    await crmDb().collection(LOCKS).doc(keyFor(phoneRaw)).delete();
  } catch {
    /* best effort */
  }
}
