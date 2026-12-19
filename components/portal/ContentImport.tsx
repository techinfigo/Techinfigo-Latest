'use client';

import React, { useRef, useState } from 'react';

/**
 * contentCalendarV1 Stage 2 — bulk upload a month of content from Excel / CSV.
 * Reuses the lead-import flow: upload → map columns → preview (added / clashes /
 * problems) → Confirm. One row = one post. Required: Date + Format + Topic.
 */

type Mapping = Record<string, string>;
type Row = string[];
type Sheet = { fileName: string; columns: string[]; rows: Row[] };

const TARGETS: { key: string; label: string; req?: boolean }[] = [
  { key: 'date', label: 'Date', req: true },
  { key: 'format', label: 'Format', req: true },
  { key: 'topic', label: 'Topic', req: true },
  { key: 'hook', label: 'Hook' },
  { key: 'script', label: 'Script' },
  { key: 'caption', label: 'Caption' },
  { key: 'cta', label: 'CTA' },
  { key: 'time', label: 'Time' },
  { key: '__extra', label: 'More' },
  { key: '__ignore', label: 'Ignore' },
];
const AUTO: [string, string[]][] = [
  ['date', ['date', 'day', 'when', 'publishdate', 'postdate', 'postingdate', 'schedule']],
  ['format', ['format', 'type', 'kind', 'contenttype', 'posttype']],
  ['topic', ['topic', 'title', 'subject', 'idea', 'theme', 'about']],
  ['hook', ['hook', 'opening', 'intro', 'hookline']],
  ['script', ['script', 'body', 'voiceover', 'vo', 'dialogue', 'content', 'text']],
  ['caption', ['caption', 'desc', 'description']],
  ['cta', ['cta', 'calltoaction', 'action', 'link', 'button']],
  ['time', ['time', 'slot', 'posttime']],
];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const autoMatch = (c: string): string => { const n = norm(c); if (!n) return '__ignore'; for (const [t, kws] of AUTO) if (kws.some((k) => n.includes(k) || k.includes(n))) return t; return '__extra'; };

const pad = (n: number) => String(n).padStart(2, '0');
const toYMD = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// Accept Date objects, YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY. '' = unparseable.
export const normalizeDate = (v: string): string => {
  const s = (v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  let m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (m) { let [, d, mo, y] = m; if (y.length === 2) y = '20' + y; return `${y}-${pad(+mo)}-${pad(+d)}`; }
  const x = new Date(s); return isNaN(x.getTime()) ? '' : toYMD(x);
};
const FORMATS = ['Reel', 'Carousel', 'Story', 'Post', 'Ad'];
const normalizeFormat = (v: string): string => {
  const n = norm(v); const hit = FORMATS.find((f) => norm(f) === n || n.startsWith(norm(f)));
  return hit || (v ? v.trim().slice(0, 16) : '');
};
const sigOf = (c: string[]) => 'contentMap:' + c.map(norm).join('|');

export default function ContentImport({ open, onClose, existingDates = [] }: { open: boolean; onClose: () => void; existingDates?: string[] }) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [step, setStep] = useState<'upload' | 'map' | 'review' | 'done'>('upload');
  const [result, setResult] = useState<{ ok: Array<Record<string, string>>; clashes: number; bad: { rowNo: number; reason: string }[] } | null>(null);
  const [done, setDone] = useState<{ added: number; clashes: number; skipped: number; batchId: string } | null>(null);
  const [undone, setUndone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  if (!open) return null;

  const reset = () => { setSheet(null); setMapping({}); setResult(null); setDone(null); setUndone(false); setStep('upload'); setError(''); };
  const finish = () => { if (done && !undone) { try { window.location.reload(); } catch { /* ignore */ } } onClose(); };

  const readFile = async (f: File) => {
    setError(''); setBusy(true);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      const first = wb.SheetNames[0];
      if (!first) { setError('This file has no sheets.'); setBusy(false); return; }
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[first], { header: 1, blankrows: false, defval: '' }) as unknown[][];
      if (!aoa.length) { setError('This file looks empty.'); setBusy(false); return; }
      const cell = (v: unknown) => (v instanceof Date ? toYMD(v) : String(v ?? '').trim());
      const header = (aoa[0] || []).map((c) => cell(c));
      let last = header.length; while (last > 0 && !header[last - 1]) last--;
      const columns = header.slice(0, last).map((h, i) => h || `Column ${i + 1}`);
      if (!columns.length) { setError('Could not find column names in the first row.'); setBusy(false); return; }
      const rows = (aoa.slice(1) as unknown[][]).map((r) => columns.map((_, i) => cell(r[i]))).filter((r) => r.some((v) => v !== ''));
      let saved: Mapping | null = null; try { const raw = localStorage.getItem(sigOf(columns)); saved = raw ? JSON.parse(raw) : null; } catch { /* ignore */ }
      const init: Mapping = {}; columns.forEach((c) => { init[c] = (saved && saved[c]) || autoMatch(c); });
      setSheet({ fileName: f.name, columns, rows }); setMapping(init); setStep('map');
    } catch { setError('Could not read this file. Upload a .xlsx, .xls or .csv.'); }
    setBusy(false);
  };
  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; if (f) void readFile(f); if (e.target) e.target.value = ''; };
  const setCol = (c: string, t: string) => setMapping((m) => { const next = { ...m, [c]: t }; if (sheet) try { localStorage.setItem(sigOf(sheet.columns), JSON.stringify(next)); } catch { /* ignore */ } return next; });

  const used = new Set(Object.values(mapping).filter((t) => t !== '__extra' && t !== '__ignore'));
  const ready = ['date', 'format', 'topic'].every((k) => Object.values(mapping).includes(k));

  const build = () => {
    if (!sheet) return;
    const ex = new Set(existingDates);
    const ok: Array<Record<string, string>> = []; const bad: { rowNo: number; reason: string }[] = []; let clashes = 0;
    sheet.rows.forEach((r, i) => {
      const rowNo = i + 2; const post: Record<string, string> = {}; const more: string[] = [];
      sheet.columns.forEach((c, ci) => {
        const v = (r[ci] || '').trim(); if (!v) return;
        const t = mapping[c];
        if (t === 'date') post.date = normalizeDate(v);
        else if (t === 'format') post.format = normalizeFormat(v);
        else if (['topic', 'hook', 'script', 'caption', 'cta', 'time'].includes(t)) post[t] = v;
        else if (t === '__extra') more.push(`${c}: ${v}`);
      });
      if (more.length) post.script = (post.script ? post.script + '\n\n' : '') + more.join('\n'); // extra -> appended to script "More"
      if (!post.date) { bad.push({ rowNo, reason: 'Missing / unreadable date' }); return; }
      if (!post.format) { bad.push({ rowNo, reason: 'Missing format' }); return; }
      if (!post.topic) { bad.push({ rowNo, reason: 'Missing topic' }); return; }
      if (ex.has(post.date)) clashes++;
      ok.push(post);
    });
    setResult({ ok, clashes, bad });
    setStep('review');
  };

  const confirm = async () => {
    if (!result) return;
    setError(''); setBusy(true);
    const batchId = `cnt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      const res = await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ importContent: result.ok, batchId }) });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; added?: number; clashes?: number; skipped?: number; error?: string };
      if (res.ok && j.ok) { setDone({ added: j.added ?? result.ok.length, clashes: j.clashes ?? result.clashes, skipped: j.skipped ?? 0, batchId }); setStep('done'); }
      else setError(j.error || 'Could not upload. Please try again.');
    } catch { setError('Please check your internet and try again.'); }
    setBusy(false);
  };
  const undo = async () => {
    if (!done) return; setError(''); setBusy(true);
    try { const res = await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ undoContent: done.batchId }) }); const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }; if (res.ok && j.ok) setUndone(true); else setError(j.error || 'Could not undo.'); } catch { setError('Please check your internet.'); }
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={finish}>
      <div className="w-full sm:max-w-2xl max-h-[90svh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-cardbg text-ink p-5 sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-1">
          <h3 className="text-lg font-black">Upload content calendar</h3>
          <button type="button" onClick={finish} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold shrink-0">✕</button>
        </div>

        {step === 'upload' && (<>
          <p className="text-sm text-ink/55 mb-4">One row = one post. First row = column names (Date, Format, Topic, Hook, Script, Caption, CTA).</p>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={onPick} className="hidden" />
          <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className="w-full rounded-2xl border-2 border-dashed border-ink/20 text-ink/70 font-bold py-6 hover:bg-brandDark/5 disabled:opacity-50">{busy ? 'Reading…' : '⬆️ Choose Excel / CSV file'}</button>
          {error && <p className="mt-3 rounded-xl bg-red-50 ring-1 ring-red-200 px-3 py-2 text-sm font-bold text-red-700">{error}</p>}
        </>)}

        {step === 'map' && sheet && (<>
          <p className="text-sm text-ink/55 mb-4">Match your columns. <b>Date, Format, Topic</b> are required. Anything set to <b>More</b> is kept on the post.</p>
          <div className="space-y-2">
            {sheet.columns.map((c, ci) => { const sv = sheet.rows.find((r) => r[ci])?.[ci] || ''; return (
              <div key={ci} className="flex items-center gap-3 rounded-xl ring-1 ring-ink/10 px-3 py-2">
                <div className="min-w-0 flex-1"><div className="font-bold text-sm truncate">{c}</div>{sv ? <div className="text-[11px] text-ink/45 truncate">e.g. {sv}</div> : null}</div>
                <span className="text-ink/30">→</span>
                <select value={mapping[c] || '__extra'} onChange={(e) => setCol(c, e.target.value)} className="rounded-lg bg-brandDark/5 ring-1 ring-ink/10 px-2.5 py-2 text-sm font-semibold text-ink outline-none focus:ring-2 focus:ring-brandYellow">
                  {TARGETS.map((t) => { const taken = t.key !== '__extra' && t.key !== '__ignore' && used.has(t.key) && mapping[c] !== t.key; return <option key={t.key} value={t.key} disabled={taken}>{t.label}{t.req ? ' *' : ''}{taken ? ' (used)' : ''}</option>; })}
                </select>
              </div>); })}
          </div>
          {!ready && <p className="mt-3 rounded-xl bg-amber-50 ring-1 ring-amber-200 px-3 py-2 text-sm font-semibold text-amber-800">Map a column to Date, Format and Topic.</p>}
          <div className="mt-5 flex items-center justify-between gap-2">
            <button type="button" onClick={reset} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-4 py-3">Another file</button>
            <button type="button" disabled={!ready} onClick={build} className="rounded-xl bg-brandYellow text-ink text-sm font-black px-5 py-3 shadow-glow disabled:opacity-40">Next: preview</button>
          </div>
        </>)}

        {step === 'review' && result && (<>
          <p className="text-sm text-ink/55 mb-4"><b className="text-ink">Nothing is saved yet.</b></p>
          <div className="grid grid-cols-3 gap-2 mb-4">
            <div className="rounded-xl ring-1 ring-ink/10 p-3 text-center"><div className="text-2xl font-black text-emerald-600">{result.ok.length}</div><div className="text-[11px] font-bold text-ink/55">Posts to add</div></div>
            <div className="rounded-xl ring-1 ring-ink/10 p-3 text-center"><div className="text-2xl font-black text-amber-600">{result.clashes}</div><div className="text-[11px] font-bold text-ink/55">Date clashes</div></div>
            <div className="rounded-xl ring-1 ring-ink/10 p-3 text-center"><div className="text-2xl font-black text-red-600">{result.bad.length}</div><div className="text-[11px] font-bold text-ink/55">Problem rows</div></div>
          </div>
          {result.clashes > 0 && <p className="text-[12px] text-ink/55 mb-2">A date clash just means that date already has a post — both are kept.</p>}
          {result.bad.length > 0 && (
            <div className="mb-3 rounded-xl bg-red-50 ring-1 ring-red-200 p-3">
              <p className="text-[12px] font-bold text-red-700 mb-1">Problem rows (skipped):</p>
              <ul className="text-[12px] text-red-700/90 space-y-0.5 max-h-32 overflow-y-auto">{result.bad.slice(0, 20).map((b, i) => <li key={i}>Row {b.rowNo}: {b.reason}</li>)}{result.bad.length > 20 && <li>…and {result.bad.length - 20} more</li>}</ul>
            </div>
          )}
          {error && <p className="mb-3 rounded-xl bg-red-50 ring-1 ring-red-200 px-3 py-2 text-sm font-bold text-red-700">{error}</p>}
          <div className="mt-5 flex items-center justify-between gap-2">
            <button type="button" onClick={() => setStep('map')} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-4 py-3">Back</button>
            <button type="button" disabled={busy || result.ok.length === 0} onClick={confirm} className="rounded-xl bg-brandYellow text-ink text-sm font-black px-5 py-3 shadow-glow disabled:opacity-40">{busy ? 'Uploading…' : `Confirm & add ${result.ok.length}`}</button>
          </div>
        </>)}

        {step === 'done' && done && (<>
          {!undone ? (<>
            <div className="my-4 text-center"><div className="text-4xl mb-1">✅</div><p className="text-lg font-black">{done.added} post{done.added === 1 ? '' : 's'} added</p>{done.skipped > 0 && <p className="text-sm text-ink/55 mt-1">{done.skipped} skipped.</p>}</div>
            {error && <p className="mb-3 rounded-xl bg-red-50 ring-1 ring-red-200 px-3 py-2 text-sm font-bold text-red-700">{error}</p>}
            <div className="flex items-center justify-between gap-2">
              <button type="button" disabled={busy} onClick={undo} className="rounded-xl bg-brandDark/5 text-ink/70 text-sm font-bold px-4 py-3 disabled:opacity-40">{busy ? 'Undoing…' : '↩ Undo'}</button>
              <button type="button" onClick={finish} className="rounded-xl bg-brandYellow text-ink text-sm font-black px-5 py-3 shadow-glow">Done</button>
            </div>
          </>) : (
            <div className="my-4 text-center"><div className="text-4xl mb-1">↩</div><p className="text-lg font-black">Upload undone</p><button type="button" onClick={finish} className="mt-4 rounded-xl bg-brandYellow text-ink text-sm font-black px-5 py-3 shadow-glow">Close</button></div>
          )}
        </>)}
      </div>
    </div>
  );
}
