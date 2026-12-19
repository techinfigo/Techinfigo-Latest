'use client';

import React, { useEffect, useState } from 'react';

/**
 * consentRecordV1 Stage 1 — DPDP consent gate (client portal).
 * Shows on first login and again when the text version changes; must Allow to continue.
 * Placeholder wording (lawyer-approved text drops in at Stage 5). Only mounts when the
 * parent has confirmed the flag is ON. (Stage 2 sends the tamper-proof server record.)
 */
export const CONSENT_VERSION = 'v1-draft-2026-12';
const ACCEPT_KEY = 'consentAcceptedVersion';

export default function ConsentGate({ onAllow }: { onAllow?: (version: string) => void }) {
  const [accepted, setAccepted] = useState(true);
  const [full, setFull] = useState(false);

  useEffect(() => { try { setAccepted(localStorage.getItem(ACCEPT_KEY) === CONSENT_VERSION); } catch { setAccepted(false); } }, []);
  if (accepted) return null;

  const allow = () => { try { localStorage.setItem(ACCEPT_KEY, CONSENT_VERSION); } catch { /* ignore */ } onAllow?.(CONSENT_VERSION); setAccepted(true); };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md max-h-[90svh] overflow-y-auto rounded-2xl bg-cardbg text-ink p-6 shadow-big">
        <h2 className="text-xl font-black">Your data &amp; permissions</h2>
        <p className="text-[11px] font-bold text-ink/50 mt-0.5">Consent version {CONSENT_VERSION}</p>
        <div className="mt-3 text-sm space-y-2">
          <p>This portal manages your business&rsquo;s leads. We use your account and lead data <b>only</b> to capture &amp; manage <b>your</b> leads.</p>
          <p>Your data belongs to you. We <b>never</b> sell it or share it with anyone else. You can withdraw consent anytime.</p>
          {full && (
            <div className="rounded-xl bg-brandDark/5 p-3 text-[13px] text-ink/70 space-y-1">
              <p><b>What we access:</b> your account and the leads you or your ad/website sources send.</p>
              <p><b>What we do NOT do:</b> read your personal chats, contacts or media; sell or share your data.</p>
              <p><b>Lead Catcher app:</b> reads only call &amp; notification events to catch new leads — never your saved contacts&rsquo; chats or media.</p>
              <p className="opacity-70">(Placeholder wording — final legal text pending lawyer review.)</p>
            </div>
          )}
          <button type="button" onClick={() => setFull((s) => !s)} className="text-[13px] font-bold underline text-ink">{full ? 'Hide full text' : 'Read full text'}</button>
        </div>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button type="button" onClick={() => setFull(true)} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-4 py-2.5">Not now</button>
          <button type="button" onClick={allow} className="rounded-xl bg-brandYellow text-ink text-sm font-black px-6 py-2.5">Allow</button>
        </div>
        <p className="mt-2 text-[11px] text-ink/50">You need to allow this to continue using the portal.</p>
      </div>
    </div>
  );
}
