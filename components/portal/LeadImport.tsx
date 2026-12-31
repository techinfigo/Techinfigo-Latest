'use client';

import React, { useRef, useState } from 'react';

/**
 * leadImportExcelV1 — client uploads their own leads from Excel / CSV.
 *
 * STAGE 1: upload + parse + show detected columns (done).
 * STAGE 2 (this step): a column-mapping screen. Each column found in the file is
 *   matched to a CRM lead field (auto-matched where the name is obvious), or set to
 *   "Extra details" or "Ignore". The mapping is remembered per device so the same
 *   sheet auto-maps next time. Still NO saving — de-dupe / preview / save come later.
 * The whole thing only renders when the leadImportExcelV1 flag is ON.
 */

export type ParsedSheet = { fileName: string; columns: string[]; rows: string[][] };
export type Mapping = Record<string, string>; // column name -> target key

// Target lead fields the client can map a column to. __extra keeps the column in the
// lead's "Extra details"; __ignore drops it.
export const IMPORT_TARGETS: { key: string; label: string; req?: boolean }[] = [
  { key: 'name', label: 'Name', req: true },
  { key: 'phone', label: 'Phone', req: true },
  { key: 'email', label: 'Email' },
  { key: 'city', label: 'City / Area' },
  { key: 'service', label: 'Service / Interest' },
  { key: 'status', label: 'Status / Stage' },
  { key: 'source', label: 'Source' },
  { key: 'date', label: 'Date (when lead came)' },
  { key: 'company', label: 'Company' },
  { key: 'notes', label: 'Notes' },
  { key: '__extra', label: 'Extra details' },
  { key: '__ignore', label: 'Ignore' },
];

// Obvious-name auto-match. Checked in this order; first target that matches wins.
const AUTO: [string, string[]][] = [
  ['name', ['name', 'fullname', 'customer', 'client', 'leadname', 'contactname']],
  ['phone', ['phone', 'mobile', 'contact', 'whatsapp', 'number', 'mob', 'cell', 'contactno', 'phoneno', 'mobileno']],
  ['email', ['email', 'mail', 'emailid', 'emailaddress']],
  ['city', ['city', 'area', 'location', 'place', 'town', 'region']],
  ['service', ['service', 'interest', 'enquiry', 'enquiryfor', 'product', 'treatment', 'course', 'requirement', 'lookingfor']],
  ['status', ['status', 'stage', 'state']],
  ['source', ['source', 'from', 'channel', 'via', 'campaign', 'medium']],
  ['company', ['company', 'business', 'firm', 'organisation', 'organization']],
  ['notes', ['note', 'notes', 'remark', 'remarks', 'message', 'comment', 'comments', 'description']],
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
// Only an exact "Date"-type header maps to Date, so "Follow Up Date" / "Site Visit
// Date" stay as extra details instead of fighting for the Date field.
const DATE_EXACT = ['date', 'leaddate', 'enquirydate', 'enquiredate', 'createddate', 'createdon', 'entrydate'];
const autoMatch = (col: string): string => {
  const n = norm(col);
  if (!n) return '__ignore';
  if (DATE_EXACT.includes(n)) return 'date';
  for (const [target, kws] of AUTO) {
    if (kws.some((k) => n.includes(k) || k.includes(n))) return target;
  }
  return '__extra'; // unknown columns are kept, not dropped
};

// STAGE 3: clean a phone to a 10-digit key (strip +91 / 0 / spaces, and the ".0"
// Excel adds when a number column is read, e.g. "9914220134.0"). '' = invalid.
export const normPhone = (raw: string): string => {
  const cleaned = String(raw || '').trim().replace(/\.0+$/, '');
  const digits = cleaned.replace(/\D/g, '');
  const d = digits.length > 10 ? digits.slice(-10) : digits;
  return d.length === 10 ? d : '';
};

export type BuiltLead = { name: string; phone: string; norm: string; email?: string; address?: string; company?: string; source?: string; rawStatus?: string; note?: string; date?: string; details?: Record<string, string> };
export type ReviewRow = { rowNo: number; status: 'new' | 'duplicate' | 'bad'; reason?: string; built?: BuiltLead };
export type ImportResult = { rows: ReviewRow[]; newCount: number; dupCount: number; badCount: number };

// STAGE 3: turn mapped rows into clean leads, classified as new / duplicate / bad.
// Extra columns are kept in details; de-dupe is by phone against existing + the file.
export function buildImport(sheet: ParsedSheet, mapping: Mapping, existingLeads: { phone?: string }[]): ImportResult {
  const existing = new Set(existingLeads.map((l) => normPhone(String(l.phone || ''))).filter(Boolean));
  const seen = new Set<string>(); // phones already taken earlier in this same file
  const rows: ReviewRow[] = [];
  let newCount = 0, dupCount = 0, badCount = 0;
  sheet.rows.forEach((r, i) => {
    const rowNo = i + 2; // +1 for the header row, +1 for 1-based
    let name = '', phoneRaw = '', email = '', address = '', company = '', source = '', rawStatus = '', note = '', date = '';
    const details: Record<string, string> = {};
    sheet.columns.forEach((col, ci) => {
      const v = (r[ci] || '').trim();
      if (!v) return;
      switch (mapping[col]) {
        case 'name': name = v; break;
        case 'phone': phoneRaw = v; break;
        case 'email': email = v; break;
        case 'city': address = v; break;
        case 'company': company = v; break;
        case 'source': source = v; break;
        case 'date': date = v; break;
        case 'status': rawStatus = v; break;
        case 'notes': note = note ? `${note} · ${v}` : v; break;
        case 'service': details['Service / Interest'] = v; break;
        case '__ignore': break;
        default: details[col] = v; // __extra or anything unmapped -> keep in details
      }
    });
    const phone = normPhone(phoneRaw);
    if (!name && !phone) { rows.push({ rowNo, status: 'bad', reason: 'Empty row (no name, no phone)' }); badCount++; return; }
    if (!name) { rows.push({ rowNo, status: 'bad', reason: 'Missing name' }); badCount++; return; }
    if (!phone) { rows.push({ rowNo, status: 'bad', reason: phoneRaw ? `Invalid phone: ${phoneRaw}` : 'Missing phone' }); badCount++; return; }
    if (existing.has(phone) || seen.has(phone)) { rows.push({ rowNo, status: 'duplicate', reason: `Phone ${phone} already exists`, built: { name, phone: phoneRaw, norm: phone } }); dupCount++; return; }
    seen.add(phone);
    rows.push({ rowNo, status: 'new', built: { name, phone: phoneRaw, norm: phone, email: email || undefined, address: address || undefined, company: company || undefined, source: source || undefined, rawStatus: rawStatus || undefined, note: note || undefined, date: date || undefined, details: Object.keys(details).length ? details : undefined } });
    newCount++;
  });
  return { rows, newCount, dupCount, badCount };
}

const sigOf = (columns: string[]) => 'leadImportMap:' + columns.map(norm).join('|');
const loadSaved = (columns: string[]): Mapping | null => {
  try { const raw = localStorage.getItem(sigOf(columns)); return raw ? (JSON.parse(raw) as Mapping) : null; } catch { return null; }
};
const saveMapping = (columns: string[], m: Mapping) => {
  try { localStorage.setItem(sigOf(columns), JSON.stringify(m)); } catch { /* ignore */ }
};

export default function LeadImportModal({ open, onClose, existingLeads = [] }: { open: boolean; onClose: () => void; existingLeads?: { phone?: string }[] }) {
  const [sheet, setSheet] = useState<ParsedSheet | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [step, setStep] = useState<'upload' | 'map' | 'review' | 'done'>('upload');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<{ added: number; skipped: number; batchId: string } | null>(null);
  const [undone, setUndone] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const reset = () => { setSheet(null); setMapping({}); setResult(null); setDone(null); setUndone(false); setStep('upload'); setError(''); };
  // When anything was imported, reload on close so the new leads appear in the list.
  const finish = () => { if (done && !undone) { try { window.location.reload(); } catch { /* ignore */ } } onClose(); };

  const doImport = async () => {
    if (!result || !sheet) return;
    setError('');
    setImporting(true);
    const batchId = `imp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const payload = result.rows.filter((r) => r.status === 'new' && r.built).map((r) => {
      const b = r.built!;
      return { name: b.name, phone: b.phone, note: b.note, address: b.address, source: b.source, date: b.date, details: { ...(b.details || {}), ...(b.email ? { email: b.email } : {}), ...(b.company ? { Company: b.company } : {}) } };
    });
    try {
      const res = await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ importLeads: payload, batchId }) });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; added?: number; skipped?: number; error?: string };
      if (res.ok && j.ok) { setDone({ added: j.added ?? payload.length, skipped: j.skipped ?? 0, batchId }); setStep('done'); }
      else setError(j.error || 'Could not import. Please try again.');
    } catch { setError('Please check your internet and try again.'); }
    setImporting(false);
  };

  const undoImport = async () => {
    if (!done) return;
    setError('');
    setImporting(true);
    try {
      const res = await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ undoImport: done.batchId }) });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && j.ok) setUndone(true);
      else setError(j.error || 'Could not undo. Please try again.');
    } catch { setError('Please check your internet and try again.'); }
    setImporting(false);
  };

  const readFile = async (f: File) => {
    setError('');
    setBusy(true);
    try {
      const XLSX = await import('xlsx');
      const buf = await f.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstName = wb.SheetNames[0];
      if (!firstName) { setError('This file has no sheets.'); setBusy(false); return; }
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[firstName], { header: 1, blankrows: false, defval: '' }) as unknown[][];
      if (!aoa.length) { setError('This file looks empty — the first row should have your column names.'); setBusy(false); return; }
      // Find the real header row: files often start with a title row (e.g. a colony
      // or report name) above the actual "Name / Phone / ..." headers. Score the
      // first few rows and pick the one that most looks like column headings.
      const HKW = ['name', 'phone', 'mobile', 'email', 'source', 'date', 'city', 'location', 'status', 'service'];
      const scoreRow = (r: unknown[]) => {
        const cells = (r || []).map((c) => String(c ?? '').trim());
        const filled = cells.filter(Boolean).length;
        const hasKw = cells.some((c) => { const n = norm(c); return !!n && HKW.some((k) => n.includes(k)); });
        return filled + (hasKw ? 100 : 0);
      };
      let hIdx = 0, bestScore = -1;
      aoa.slice(0, 10).forEach((r, i) => { const s = scoreRow(r); if (s > bestScore) { bestScore = s; hIdx = i; } });
      const header = (aoa[hIdx] || []).map((c) => String(c ?? '').trim());
      let last = header.length; while (last > 0 && !header[last - 1]) last--;
      const columns = header.slice(0, last).map((h, i) => h || `Column ${i + 1}`);
      if (!columns.length) { setError('Could not find any column names. The sheet should have a row with headings like Name, Phone.'); setBusy(false); return; }
      const rows = (aoa.slice(hIdx + 1) as unknown[][])
        .map((r) => columns.map((_, i) => String(r[i] ?? '').trim()))
        .filter((r) => r.some((v) => v !== ''));
      // Build the initial mapping: a saved one for this sheet, else auto-match.
      const saved = loadSaved(columns);
      const init: Mapping = {};
      columns.forEach((c) => { init[c] = (saved && saved[c]) || autoMatch(c); });
      setSheet({ fileName: f.name, columns, rows });
      setMapping(init);
      setStep('map');
    } catch {
      setError('Could not read this file. Please upload a .xlsx, .xls or .csv exported from Excel or Google Sheets.');
    }
    setBusy(false);
  };

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) void readFile(f);
    if (e.target) e.target.value = '';
  };

  const setCol = (col: string, target: string) => {
    setMapping((m) => {
      const next = { ...m, [col]: target };
      if (sheet) saveMapping(sheet.columns, next); // remember for next time
      return next;
    });
  };

  // A field is "taken" once another column maps to it (name/phone/etc. should be 1:1;
  // __extra and __ignore can repeat).
  const usedSingles = new Set(Object.values(mapping).filter((t) => t !== '__extra' && t !== '__ignore'));
  const nameMapped = Object.values(mapping).includes('name');
  const phoneMapped = Object.values(mapping).includes('phone');
  const ready = nameMapped && phoneMapped;
  const sample = (ci: number) => sheet?.rows.find((r) => r[ci])?.[ci] || '';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={onClose}>
      <div className="w-full sm:max-w-2xl max-h-[90svh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-cardbg text-ink p-5 sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-1">
          <h3 className="text-lg font-black">Import leads from Excel / CSV</h3>
          <button type="button" onClick={finish} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold shrink-0">✕</button>
        </div>

        {step === 'upload' && (
          <>
            <p className="text-sm text-ink/55 mb-4">Upload your leads file. The first row should be your column names (Name, Phone, etc.).</p>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={onPick} className="hidden" />
            <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className="w-full rounded-2xl border-2 border-dashed border-ink/20 text-ink/70 font-bold py-6 hover:bg-brandDark/5 disabled:opacity-50">
              {busy ? 'Reading your file…' : '⬆️ Choose Excel / CSV file'}
            </button>
            {error && <p className="mt-3 rounded-xl bg-red-50 ring-1 ring-red-200 px-3 py-2 text-sm font-bold text-red-700">{error}</p>}
          </>
        )}

        {step === 'map' && sheet && (
          <>
            <p className="text-sm text-ink/55 mb-1">Found <b className="text-ink">{sheet.columns.length}</b> columns and <b className="text-ink">{sheet.rows.length}</b> rows in <b className="text-ink">{sheet.fileName}</b>.</p>
            <p className="text-sm text-ink/55 mb-4">Match each column to a lead field. We&rsquo;ve guessed the obvious ones — fix any that are wrong. Unknown columns are kept in <b>Extra details</b> so nothing is lost.</p>

            <div className="space-y-2">
              {sheet.columns.map((c, ci) => {
                const sv = sample(ci);
                return (
                  <div key={ci} className="flex items-center gap-3 rounded-xl ring-1 ring-ink/10 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-sm truncate">{c}</div>
                      {sv ? <div className="text-[11px] text-ink/45 truncate">e.g. {sv}</div> : <div className="text-[11px] text-ink/25">no sample</div>}
                    </div>
                    <span className="text-ink/30 shrink-0">→</span>
                    <select value={mapping[c] || '__extra'} onChange={(e) => setCol(c, e.target.value)} className="shrink-0 rounded-lg bg-brandDark/5 ring-1 ring-ink/10 px-2.5 py-2 text-sm font-semibold text-ink focus:ring-2 focus:ring-brandYellow outline-none">
                      {IMPORT_TARGETS.map((t) => {
                        // Stop two columns silently fighting over the same single field.
                        const taken = t.key !== '__extra' && t.key !== '__ignore' && usedSingles.has(t.key) && mapping[c] !== t.key;
                        return <option key={t.key} value={t.key} disabled={taken}>{t.label}{t.req ? ' *' : ''}{taken ? ' (used)' : ''}</option>;
                      })}
                    </select>
                  </div>
                );
              })}
            </div>

            {!ready && (
              <p className="mt-3 rounded-xl bg-amber-50 ring-1 ring-amber-200 px-3 py-2 text-sm font-semibold text-amber-800">
                {(!nameMapped && !phoneMapped) ? 'Please map a column to Name and a column to Phone.' : !nameMapped ? 'Please map a column to Name.' : 'Please map a column to Phone.'}
              </p>
            )}

            <div className="mt-5 flex items-center justify-between gap-2">
              <button type="button" onClick={reset} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-4 py-3">Choose another file</button>
              <button type="button" disabled={!ready} onClick={() => { setResult(buildImport(sheet, mapping, existingLeads)); setStep('review'); }} title={ready ? '' : 'Map Name and Phone first'} className="rounded-xl bg-brandYellow text-ink text-sm font-black px-5 py-3 shadow-glow disabled:opacity-40 disabled:shadow-none">Next: preview</button>
            </div>
            <p className="mt-2 text-[11px] text-ink/40">Your mapping is remembered for this sheet. Next: we&rsquo;ll clean phone numbers, skip duplicates, and show a preview before anything is saved.</p>
          </>
        )}

        {step === 'review' && result && (
          <>
            <p className="text-sm text-ink/55 mb-4">Here&rsquo;s what we found. <b className="text-ink">Nothing is saved yet.</b></p>
            <div className="grid grid-cols-3 gap-2 mb-4">
              <div className="rounded-xl ring-1 ring-ink/10 p-3 text-center"><div className="text-2xl font-black text-emerald-600">{result.newCount}</div><div className="text-[11px] font-bold text-ink/55">New leads</div></div>
              <div className="rounded-xl ring-1 ring-ink/10 p-3 text-center"><div className="text-2xl font-black text-ink/70">{result.dupCount}</div><div className="text-[11px] font-bold text-ink/55">Already exist</div></div>
              <div className="rounded-xl ring-1 ring-ink/10 p-3 text-center"><div className="text-2xl font-black text-red-600">{result.badCount}</div><div className="text-[11px] font-bold text-ink/55">Problem rows</div></div>
            </div>

            {result.dupCount > 0 && <p className="text-[12px] text-ink/55 mb-2">Duplicates (same phone already in your leads) will be <b>skipped</b>, not added twice.</p>}

            {result.badCount > 0 && (
              <div className="mb-3 rounded-xl bg-red-50 ring-1 ring-red-200 p-3">
                <p className="text-[12px] font-bold text-red-700 mb-1">Problem rows (will be skipped):</p>
                <ul className="text-[12px] text-red-700/90 space-y-0.5 max-h-32 overflow-y-auto">
                  {result.rows.filter((r) => r.status === 'bad').slice(0, 20).map((r, i) => <li key={i}>Row {r.rowNo}: {r.reason}</li>)}
                  {result.badCount > 20 && <li>…and {result.badCount - 20} more</li>}
                </ul>
              </div>
            )}

            {error && <p className="mb-3 rounded-xl bg-red-50 ring-1 ring-red-200 px-3 py-2 text-sm font-bold text-red-700">{error}</p>}

            <div className="mt-5 flex items-center justify-between gap-2">
              <button type="button" onClick={() => setStep('map')} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-4 py-3">Back to mapping</button>
              <button type="button" disabled={importing || result.newCount === 0} onClick={doImport} className="rounded-xl bg-brandYellow text-ink text-sm font-black px-5 py-3 shadow-glow disabled:opacity-40 disabled:shadow-none">{importing ? 'Importing…' : `Confirm & import ${result.newCount}`}</button>
            </div>
            <p className="mt-2 text-[11px] text-ink/40">Only the {result.newCount} new leads are added (Source = Import). Duplicates and problem rows are skipped. You can undo right after.</p>
          </>
        )}

        {step === 'done' && done && (
          <>
            {!undone ? (
              <>
                <div className="my-4 text-center">
                  <div className="text-4xl mb-1">✅</div>
                  <p className="text-lg font-black">{done.added} lead{done.added === 1 ? '' : 's'} imported</p>
                  {done.skipped > 0 && <p className="text-sm text-ink/55 mt-1">{done.skipped} skipped (duplicates or problem rows).</p>}
                  <p className="text-[12px] text-ink/45 mt-2">Added with Source = <b>Import</b>. Changed your mind?</p>
                </div>
                {error && <p className="mb-3 rounded-xl bg-red-50 ring-1 ring-red-200 px-3 py-2 text-sm font-bold text-red-700">{error}</p>}
                <div className="flex items-center justify-between gap-2">
                  <button type="button" disabled={importing} onClick={undoImport} className="rounded-xl bg-brandDark/5 text-ink/70 text-sm font-bold px-4 py-3 disabled:opacity-40">{importing ? 'Undoing…' : '↩ Undo this import'}</button>
                  <button type="button" onClick={finish} className="rounded-xl bg-brandYellow text-ink text-sm font-black px-5 py-3 shadow-glow">Done</button>
                </div>
              </>
            ) : (
              <div className="my-4 text-center">
                <div className="text-4xl mb-1">↩</div>
                <p className="text-lg font-black">Import undone</p>
                <p className="text-sm text-ink/55 mt-1">Those {done.added} leads were removed. Nothing else was changed.</p>
                <button type="button" onClick={finish} className="mt-4 rounded-xl bg-brandYellow text-ink text-sm font-black px-5 py-3 shadow-glow">Close</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
