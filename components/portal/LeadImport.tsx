'use client';

import React, { useRef, useState } from 'react';

/**
 * leadImportExcelV1 — client uploads their own leads from Excel / CSV.
 *
 * STAGE 1 (this file so far): upload a .xlsx / .xls / .csv, read the first row as
 * column headers, and show the detected columns + a small preview. No mapping and
 * NO saving yet — later stages add column mapping, de-dupe, preview counts and save.
 * The whole thing only renders when the leadImportExcelV1 flag is ON.
 */

export type ParsedSheet = { fileName: string; columns: string[]; rows: string[][] };

export default function LeadImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [sheet, setSheet] = useState<ParsedSheet | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const readFile = async (f: File) => {
    setError('');
    setSheet(null);
    setBusy(true);
    try {
      // Loaded on demand so it never weighs down the normal portal.
      const XLSX = await import('xlsx');
      const buf = await f.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const first = wb.SheetNames[0];
      if (!first) { setError('This file has no sheets.'); setBusy(false); return; }
      const ws = wb.Sheets[first];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' }) as unknown[][];
      if (!aoa.length) { setError('This file looks empty — the first row should have your column names.'); setBusy(false); return; }
      const header = (aoa[0] || []).map((c) => String(c ?? '').trim());
      // Trim trailing empty header cells so stray columns don't appear.
      let last = header.length;
      while (last > 0 && !header[last - 1]) last--;
      const columns = header.slice(0, last).map((h, i) => h || `Column ${i + 1}`);
      if (!columns.length) { setError('Could not find any column names in the first row.'); setBusy(false); return; }
      const rows = (aoa.slice(1) as unknown[][])
        .map((r) => columns.map((_, i) => String(r[i] ?? '').trim()))
        .filter((r) => r.some((v) => v !== '')); // drop fully-blank rows
      setSheet({ fileName: f.name, columns, rows });
    } catch {
      setError('Could not read this file. Please upload a .xlsx, .xls or .csv exported from Excel or Google Sheets.');
    }
    setBusy(false);
  };

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) void readFile(f);
  };

  const preview = sheet ? sheet.rows.slice(0, 5) : [];

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={onClose}>
      <div className="w-full sm:max-w-2xl max-h-[90svh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-cardbg text-ink p-5 sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-1">
          <h3 className="text-lg font-black">Import leads from Excel / CSV</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold shrink-0">✕</button>
        </div>
        <p className="text-sm text-ink/55 mb-4">Upload your leads file. The first row should be your column names (Name, Phone, etc.). We&rsquo;ll read it and show what we found — nothing is saved yet.</p>

        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={onPick} className="hidden" />
        <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className="w-full rounded-2xl border-2 border-dashed border-ink/20 text-ink/70 font-bold py-6 hover:bg-brandDark/5 disabled:opacity-50">
          {busy ? 'Reading your file…' : sheet ? `📄 ${sheet.fileName} — choose a different file` : '⬆️ Choose Excel / CSV file'}
        </button>

        {error && <p className="mt-3 rounded-xl bg-red-50 ring-1 ring-red-200 px-3 py-2 text-sm font-bold text-red-700">{error}</p>}

        {sheet && (
          <div className="mt-5">
            <p className="text-sm font-bold">Found <span className="text-ink">{sheet.columns.length}</span> columns and <span className="text-ink">{sheet.rows.length}</span> rows.</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {sheet.columns.map((c, i) => (
                <span key={i} className="px-2.5 py-1 rounded-lg bg-brandDark/5 text-[12px] font-semibold text-ink/80">{c}</span>
              ))}
            </div>

            {preview.length > 0 && (
              <div className="mt-4 overflow-x-auto rounded-xl ring-1 ring-ink/10">
                <table className="w-full text-[12px] min-w-[480px]">
                  <thead>
                    <tr className="bg-brandDark/5 text-ink/60 text-left">
                      {sheet.columns.map((c, i) => <th key={i} className="py-2 px-2 font-bold whitespace-nowrap">{c}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.map((r, ri) => (
                      <tr key={ri} className="border-t border-ink/5">
                        {r.map((v, ci) => <td key={ci} className="py-1.5 px-2 whitespace-nowrap text-ink/80">{v || <span className="text-ink/25">—</span>}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-[12px] text-ink/45">Next step: match these columns to your lead fields (Name, Phone, etc.). Coming up.</p>
          </div>
        )}

        <div className="mt-5 flex justify-end">
          <button type="button" onClick={onClose} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-5 py-3">Close</button>
        </div>
      </div>
    </div>
  );
}
