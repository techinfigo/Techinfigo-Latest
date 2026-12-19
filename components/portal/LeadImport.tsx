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
const autoMatch = (col: string): string => {
  const n = norm(col);
  if (!n) return '__ignore';
  for (const [target, kws] of AUTO) {
    if (kws.some((k) => n.includes(k) || k.includes(n))) return target;
  }
  return '__extra'; // unknown columns are kept, not dropped
};

const sigOf = (columns: string[]) => 'leadImportMap:' + columns.map(norm).join('|');
const loadSaved = (columns: string[]): Mapping | null => {
  try { const raw = localStorage.getItem(sigOf(columns)); return raw ? (JSON.parse(raw) as Mapping) : null; } catch { return null; }
};
const saveMapping = (columns: string[], m: Mapping) => {
  try { localStorage.setItem(sigOf(columns), JSON.stringify(m)); } catch { /* ignore */ }
};

export default function LeadImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [sheet, setSheet] = useState<ParsedSheet | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [step, setStep] = useState<'upload' | 'map'>('upload');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const reset = () => { setSheet(null); setMapping({}); setStep('upload'); setError(''); };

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
      const header = (aoa[0] || []).map((c) => String(c ?? '').trim());
      let last = header.length; while (last > 0 && !header[last - 1]) last--;
      const columns = header.slice(0, last).map((h, i) => h || `Column ${i + 1}`);
      if (!columns.length) { setError('Could not find any column names in the first row.'); setBusy(false); return; }
      const rows = (aoa.slice(1) as unknown[][])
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
          <button type="button" onClick={onClose} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold shrink-0">✕</button>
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
              <button type="button" disabled={!ready} title={ready ? '' : 'Map Name and Phone first'} className="rounded-xl bg-brandYellow text-ink text-sm font-black px-5 py-3 shadow-glow disabled:opacity-40 disabled:shadow-none">Next: preview</button>
            </div>
            <p className="mt-2 text-[11px] text-ink/40">Your mapping is remembered for this sheet. Next: we&rsquo;ll clean phone numbers, skip duplicates, and show a preview before anything is saved.</p>
          </>
        )}
      </div>
    </div>
  );
}
