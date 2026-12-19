'use client';

import React, { useState } from 'react';

/**
 * errorLogV1 Stage 3 — "Report a problem" button in the client portal.
 * One line + an auto screenshot + current page go to the agency's Error Log. Only
 * renders when the errorLogV1 flag is ON (checked by the parent before mounting).
 */
export default function ReportProblem() {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async () => {
    setBusy(true);
    let screenshot = '';
    try {
      const h2c = (await import('html2canvas')).default;
      const canvas = await h2c(document.body, { scale: 0.5, logging: false, useCORS: true, backgroundColor: '#ffffff' });
      screenshot = canvas.toDataURL('image/jpeg', 0.6);
      if (screenshot.length > 880000) screenshot = canvas.toDataURL('image/jpeg', 0.3);
      if (screenshot.length > 880000) screenshot = '';
    } catch { /* best-effort */ }
    try {
      await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reportProblem: { note: note.trim(), screenshot, page: typeof location !== 'undefined' ? location.pathname : 'portal' } }) });
    } catch { /* ignore */ }
    setBusy(false); setSent(true);
    setTimeout(() => { setOpen(false); setSent(false); setNote(''); }, 1600);
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="Report a problem" className="fixed bottom-4 right-4 z-40 flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-bold shadow-big bg-brandDark text-brandBg">
        <span>🛟</span><span className="hidden sm:inline">Report a problem</span>
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !busy && setOpen(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-cardbg text-ink p-5" onClick={(e) => e.stopPropagation()}>
            {sent ? (
              <div className="text-center py-4"><div className="text-3xl mb-2">✅</div><p className="font-bold">Thanks, we&rsquo;ve got it.</p></div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3 mb-1"><h3 className="font-black text-lg">Report a problem</h3><button type="button" onClick={() => setOpen(false)} className="w-7 h-7 grid place-items-center rounded-full bg-brandDark/5 text-ink/50">✕</button></div>
                <p className="text-[12px] text-ink/50 mb-3">Tell us what went wrong — a screenshot of this screen is attached automatically.</p>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="e.g. Can't open my leads" className="w-full rounded-xl bg-cardbg ring-1 ring-ink/15 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brandYellow" />
                <div className="mt-3 flex justify-end gap-2">
                  <button type="button" onClick={() => setOpen(false)} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-4 py-2.5">Cancel</button>
                  <button type="button" disabled={busy || !note.trim()} onClick={submit} className="rounded-xl bg-brandYellow text-ink text-sm font-black px-5 py-2.5 disabled:opacity-40">{busy ? 'Sending…' : 'Send'}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
