'use client';

import React, { useMemo, useState } from 'react';
import type { PortalPlan, ContentStatus } from '../../lib/portal-types';
import ContentImport from './ContentImport';

/**
 * contentCalendarV1 — the client's content calendar (shared data with the agency CRM).
 *
 * STAGE 1 (this file): show the month's posts grouped by date with a COLOURED FORMAT
 * BADGE (Reel / Carousel / Story / Post), and a post card (Part B) that opens on click
 * showing Date, Format, Topic, Hook, Script, Caption, CTA and a status badge. Reading
 * only here — bulk upload, approve/change, edits and comments come in later stages.
 */

const pad = (n: number) => String(n).padStart(2, '0');

// Coloured badge per format so one glance shows what each post is.
// Pro design: subtle outline chips per format.
export const FORMAT_BADGE: Record<string, string> = {
  Reel: 'text-violet-700 border-violet-200 bg-violet-50',
  Carousel: 'text-sky-700 border-sky-200 bg-sky-50',
  Story: 'text-amber-700 border-amber-200 bg-amber-50',
  Post: 'text-emerald-700 border-emerald-200 bg-emerald-50',
  Ad: 'text-pink-700 border-pink-200 bg-pink-50',
};
export const formatOf = (p: PortalPlan): string => p.format || p.kind || 'Post';
const badgeCls = (fmt: string) => FORMAT_BADGE[fmt] || 'text-slate-600 border-slate-200 bg-slate-50';

// Content status for the badge (falls back from the old status field).
export const contentStatusOf = (p: PortalPlan): ContentStatus =>
  p.cstatus || (p.status === 'Approved' || p.status === 'Done' ? 'Approved' : p.changeRequested ? 'Change requested' : 'Draft');
const STATUS_CLS: Record<ContentStatus, string> = {
  Draft: 'bg-slate-100 text-slate-700',
  'Sent for approval': 'bg-amber-100 text-amber-900',
  Approved: 'bg-emerald-100 text-emerald-900',
  'Change requested': 'bg-rose-100 text-rose-900',
  Updated: 'bg-sky-100 text-sky-900',
};
// Pro design: a small status dot + muted label instead of a loud pill.
const STATUS_DOT: Record<ContentStatus, string> = {
  Draft: 'bg-slate-400',
  'Sent for approval': 'bg-amber-500',
  Approved: 'bg-emerald-500',
  'Change requested': 'bg-rose-500',
  Updated: 'bg-sky-500',
};
const STATUS_SHORT: Record<ContentStatus, string> = {
  Draft: 'Draft',
  'Sent for approval': 'Sent',
  Approved: 'Approved',
  'Change requested': 'Change req.',
  Updated: 'Updated',
};

// Part D — a line-by-line diff (LCS) between the old and new text.
type DiffLine = { t: 'same' | 'del' | 'add'; text: string };
function lineDiff(before: string, after: string): DiffLine[] {
  const a = (before || '').split('\n'), b = (after || '').split('\n');
  const n = a.length, m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: DiffLine[] = []; let i = 0, j = 0;
  while (i < n && j < m) { if (a[i] === b[j]) { out.push({ t: 'same', text: a[i] }); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ t: 'del', text: a[i] }); i++; } else { out.push({ t: 'add', text: b[j] }); j++; } }
  while (i < n) out.push({ t: 'del', text: a[i++] });
  while (j < m) out.push({ t: 'add', text: b[j++] });
  return out;
}
function DiffView({ before, after }: { before: string; after: string }) {
  const lines = lineDiff(before, after);
  return (
    <div className="rounded-xl ring-1 ring-ink/10 bg-brandDark/5 p-2 text-[12px] font-mono whitespace-pre-wrap leading-relaxed">
      {lines.map((l, i) => (
        <div key={i} className={l.t === 'del' ? 'text-red-600 line-through bg-red-50' : l.t === 'add' ? 'text-emerald-700 bg-emerald-50' : 'text-ink/60'}>
          <span className="select-none opacity-50">{l.t === 'del' ? '- ' : l.t === 'add' ? '+ ' : '  '}</span>{l.text || '\u00A0'}
        </div>
      ))}
    </div>
  );
}

const topicOf = (p: PortalPlan) => p.topic || p.title || 'Untitled post';
const prettyDate = (d: string) => { const x = new Date(d + 'T00:00:00'); return isNaN(x.getTime()) ? d : x.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }); };

export default function ContentCalendar({ plans, todayKey, isOwner = true, canApprove = false, canEdit = false, onApprove, onRequestChange, onUnlock, onApproveAll, onEdit, onRestore, onComment, onSuggest }: { plans: PortalPlan[]; todayKey: string; businessType?: string; isOwner?: boolean; canApprove?: boolean; canEdit?: boolean; onApprove?: (id: string) => void; onRequestChange?: (id: string, comment: string) => void; onUnlock?: (id: string) => void; onApproveAll?: (month: string) => void; onEdit?: (id: string, field: 'script' | 'caption', text: string) => void; onRestore?: (id: string, field: 'script' | 'caption') => void; onComment?: (id: string, text: string) => void; onSuggest?: (date: string, topic: string, script: string) => void }) {
  const [month, setMonth] = useState(() => todayKey.slice(0, 7));
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [openId, setOpenId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [uploadOpen, setUploadOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [sDate, setSDate] = useState(todayKey);
  const [sTopic, setSTopic] = useState('');
  const [sScript, setSScript] = useState('');
  const [y, m] = month.split('-').map(Number);
  const label = new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const shift = (n: number) => { const d = new Date(y, m - 1 + n, 1); setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`); };
  // Month-grid helpers (CRM-style calendar).
  const firstWeekday = new Date(y, m - 1, 1).getDay();
  const daysInMonth = new Date(y, m, 0).getDate();
  const cells: (number | null)[] = [...Array(firstWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  const dateKey = (day: number) => `${month}-${pad(day)}`;

  const monthPosts = useMemo(
    () => plans.filter((p) => (p.date || '').startsWith(month)).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''))),
    [plans, month],
  );
  // Group by date for a clean calendar list.
  const byDate = useMemo(() => {
    const g: Record<string, PortalPlan[]> = {};
    monthPosts.forEach((p) => { (g[p.date] = g[p.date] || []).push(p); });
    return Object.entries(g);
  }, [monthPosts]);
  const byDateMap = useMemo(() => Object.fromEntries(byDate) as Record<string, PortalPlan[]>, [byDate]);

  const open = openId ? monthPosts.find((p) => p.id === openId) || null : null;
  const counts = {
    total: monthPosts.length,
    approved: monthPosts.filter((p) => contentStatusOf(p) === 'Approved').length,
    changes: monthPosts.filter((p) => contentStatusOf(p) === 'Change requested').length,
  };
  const waiting = counts.total - counts.approved - counts.changes;
  const pendingToApprove = monthPosts.some((p) => !p.locked);
  const existingDates = useMemo(() => plans.map((p) => p.date), [plans]);

  // Posts to export: the picked ones if any are selected, else the whole month.
  const exportPosts = () => (picked.size ? monthPosts.filter((p) => picked.has(p.id)) : monthPosts);
  const togglePick = (id: string) => setPicked((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const rowsForExport = () => exportPosts().map((p) => [p.date, formatOf(p), topicOf(p), p.hook || '', p.script || '', p.caption || '', p.cta || '', contentStatusOf(p)]);
  const HEAD = ['Date', 'Format', 'Topic', 'Hook', 'Script', 'Caption', 'CTA', 'Status'];
  const downloadExcel = async () => {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet([HEAD, ...rowsForExport()]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Content');
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const url = URL.createObjectURL(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a'); a.href = url; a.download = `content-${month}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  };
  // One combined, readable PDF: each post as its own section (script/caption in full),
  // all in a single document — the whole month, or only the selected posts.
  const downloadPdf = () => {
    const esc = (s: string) => String(s || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
    const nl = (s: string) => esc(s).replace(/\n/g, '<br>');
    const list = exportPosts();
    const field = (lbl: string, val?: string) => (val && val.trim() ? `<div class="f"><span class="l">${lbl}</span><div class="v">${nl(val)}</div></div>` : '');
    const link = (lbl: string, url?: string) => (url ? `<div class="f"><span class="l">${lbl}</span><div class="v"><a href="${esc(url)}">${esc(url)}</a></div></div>` : '');
    const cards = list.map((p, i) => `
      <section class="post">
        <div class="head"><span class="tag">${esc(formatOf(p))}</span><span class="date">${esc(p.date)}${p.time ? ' · ' + esc(p.time) : ''}</span><span class="st">${esc(contentStatusOf(p))}</span></div>
        <h2>${i + 1}. ${esc(topicOf(p))}</h2>
        ${field('Hook', p.hook)}
        ${field('Script', p.script)}
        ${field('Caption', p.caption)}
        ${field('Call to action', p.cta)}
        ${link('Design / reel', p.previewUrl)}
        ${link('Live post', p.postUrl)}
      </section>`).join('');
    const title = picked.size ? `${list.length} selected posts` : `Content calendar — ${label}`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      *{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;padding:28px;color:#001d21;line-height:1.5}
      h1{font-size:20px;margin:0 0 4px}.sub{color:#667;font-size:12px;margin:0 0 20px}
      .post{border:1px solid #e3e3e3;border-radius:12px;padding:16px 18px;margin:0 0 14px;page-break-inside:avoid}
      .head{display:flex;gap:10px;align-items:center;font-size:11px;color:#667;margin-bottom:6px}
      .tag{background:#001d21;color:#fcb632;font-weight:800;padding:2px 8px;border-radius:6px;text-transform:uppercase;letter-spacing:.04em}
      .st{margin-left:auto;font-weight:700}
      h2{font-size:15px;margin:0 0 10px}
      .f{margin:7px 0}.l{display:block;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;color:#889;margin-bottom:2px}
      .v{font-size:12.5px;white-space:pre-wrap}a{color:#1155cc;word-break:break-all}
      @media print{.post{border:1px solid #ccc}}
    </style></head><body><h1>${esc(title)}</h1><p class="sub">Techinfigo${picked.size ? '' : ' · ' + esc(label)} · ${list.length} post${list.length === 1 ? '' : 's'}</p>${cards}</body></html>`;
    const ifr = document.createElement('iframe'); ifr.style.position = 'fixed'; ifr.style.right = '0'; ifr.style.bottom = '0'; ifr.style.width = '0'; ifr.style.height = '0'; ifr.style.border = '0';
    document.body.appendChild(ifr);
    const doc = ifr.contentWindow?.document; if (!doc) { ifr.remove(); return; }
    doc.open(); doc.write(html); doc.close();
    setTimeout(() => { try { ifr.contentWindow?.focus(); ifr.contentWindow?.print(); } catch { /* ignore */ } setTimeout(() => ifr.remove(), 1000); }, 250);
  };

  return (
    <div>
      <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/45 mb-1">Content</div>
      <div className="flex items-end justify-between gap-3 mb-5">
        <h1 className="text-2xl font-black tracking-tight text-ink">Content Calendar</h1>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg ring-1 ring-ink/10 bg-cardbg p-0.5">
            <button type="button" onClick={() => setView('grid')} className={`px-2.5 py-1 rounded-md text-xs font-bold transition ${view === 'grid' ? 'bg-brandYellow text-ink' : 'text-ink/50'}`}>Grid</button>
            <button type="button" onClick={() => setView('list')} className={`px-2.5 py-1 rounded-md text-xs font-bold transition ${view === 'list' ? 'bg-brandYellow text-ink' : 'text-ink/50'}`}>List</button>
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => shift(-1)} aria-label="Previous month" className="w-8 h-8 grid place-items-center rounded-lg bg-cardbg ring-1 ring-ink/10 text-ink/60 font-bold">‹</button>
            <span className="min-w-[120px] text-center font-bold text-sm text-ink">{label}</span>
            <button type="button" onClick={() => shift(1)} aria-label="Next month" className="w-8 h-8 grid place-items-center rounded-lg bg-cardbg ring-1 ring-ink/10 text-ink/60 font-bold">›</button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-px bg-ink/10 ring-1 ring-ink/10 rounded-2xl overflow-hidden mb-5">
        <div className="bg-cardbg px-4 py-3"><div className="text-xl font-black leading-none text-ink">{counts.total}</div><div className="text-[11px] text-ink/50 font-semibold mt-1">Total</div></div>
        <div className="bg-cardbg px-4 py-3"><div className="text-xl font-black leading-none text-emerald-600">{counts.approved}</div><div className="text-[11px] text-ink/50 font-semibold mt-1">Approved</div></div>
        <div className="bg-cardbg px-4 py-3"><div className="text-xl font-black leading-none text-amber-600">{waiting}</div><div className="text-[11px] text-ink/50 font-semibold mt-1">Waiting</div></div>
        <div className="bg-cardbg px-4 py-3"><div className="text-xl font-black leading-none text-rose-600">{counts.changes}</div><div className="text-[11px] text-ink/50 font-semibold mt-1">Changes</div></div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-6">
        {isOwner && <button type="button" onClick={() => setUploadOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-brandYellow text-ink font-bold px-4 py-2 text-sm shadow-glow">Upload calendar</button>}
        {canApprove && pendingToApprove && onApproveAll && <button type="button" onClick={() => { if (window.confirm(`Approve all ${waiting + counts.changes} remaining posts in ${label}?`)) onApproveAll(month); }} className="inline-flex items-center gap-1.5 rounded-xl bg-brandDark text-white font-bold px-4 py-2 text-sm">Approve all</button>}
        <div className="flex-1" />
        {onSuggest && <button type="button" onClick={() => { setSDate(todayKey); setSTopic(''); setSScript(''); setSuggestOpen(true); }} className="inline-flex items-center gap-1.5 rounded-xl bg-cardbg ring-1 ring-ink/15 text-ink/70 font-semibold px-3.5 py-2 text-sm">Suggest a post</button>}
        {monthPosts.length > 0 && <>
          <button type="button" onClick={() => { setSelecting((s) => { if (s) setPicked(new Set()); return !s; }); }} className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold ring-1 ${selecting ? 'bg-brandDark text-white ring-brandDark' : 'bg-cardbg ring-ink/15 text-ink/70'}`}>{selecting ? 'Done selecting' : 'Select'}</button>
          {selecting && picked.size > 0 && <button type="button" onClick={() => setPicked(new Set(monthPosts.map((p) => p.id)))} className="inline-flex items-center gap-1.5 rounded-xl bg-cardbg ring-1 ring-ink/15 text-ink/70 font-semibold px-3.5 py-2 text-sm">All {monthPosts.length}</button>}
          <button type="button" onClick={downloadExcel} className="inline-flex items-center gap-1.5 rounded-xl bg-cardbg ring-1 ring-ink/15 text-ink/70 font-semibold px-3.5 py-2 text-sm">Excel{picked.size ? ` (${picked.size})` : ''}</button>
          <button type="button" onClick={downloadPdf} className="inline-flex items-center gap-1.5 rounded-xl bg-brandYellow text-ink font-bold px-3.5 py-2 text-sm shadow-glow">{picked.size ? `Download ${picked.size} as PDF` : 'Download PDF'}</button>
        </>}
      </div>

      {view === 'grid' ? (
        <div className="rounded-2xl ring-1 ring-ink/10 overflow-hidden bg-cardbg">
          <div className="grid grid-cols-7 bg-brandDark/[0.03] border-b border-ink/10">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="px-2 py-2.5 text-[10px] font-black uppercase tracking-wide text-ink/40 text-center">{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {cells.map((day, i) => {
              const posts = day ? (byDateMap[dateKey(day)] || []) : [];
              const isToday = day != null && dateKey(day) === todayKey;
              return (
                <div key={i} className={`min-h-[96px] border-b border-r border-ink/[0.06] p-1.5 ${day == null ? 'bg-brandDark/[0.02]' : ''} ${(i + 1) % 7 === 0 ? 'border-r-0' : ''}`}>
                  {day != null && (
                    <>
                      <div className="mb-1">
                        {isToday
                          ? <span className="inline-grid place-items-center w-5 h-5 rounded-full bg-brandYellow text-ink text-[11px] font-black">{day}</span>
                          : <span className="text-[11px] font-bold text-ink/40 pl-0.5">{day}</span>}
                      </div>
                      <div className="space-y-1">
                        {posts.slice(0, 3).map((p) => {
                          const fmt = formatOf(p);
                          const on = picked.has(p.id);
                          return (
                            <button key={p.id} type="button" onClick={() => (selecting ? togglePick(p.id) : setOpenId(p.id))}
                              className={`block w-full text-left truncate rounded-md px-1.5 py-1 text-[10px] font-bold border leading-tight ${badgeCls(fmt)} ${selecting && on ? 'ring-2 ring-brandYellow' : ''}`}
                              title={`${fmt} · ${topicOf(p)}`}>
                              <span className="inline-block w-1.5 h-1.5 rounded-full align-middle mr-1" style={{ background: 'currentColor' }} />{topicOf(p)}
                            </button>
                          );
                        })}
                        {posts.length > 3 && <div className="text-[10px] text-ink/40 font-bold pl-1">+{posts.length - 3} more</div>}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : monthPosts.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-ink/15 p-8 text-center text-ink/50 text-sm">No posts for {label} yet.{isOwner ? ' Upload a month to fill the calendar.' : ''}</div>
      ) : (
        <div className="space-y-5">
          {byDate.map(([date, posts]) => (
            <div key={date}>
              <div className="flex items-center gap-2.5 mb-2.5">
                <span className={`text-xs font-black tracking-tight ${date === todayKey ? 'text-ink' : 'text-ink/70'}`}>{prettyDate(date)}</span>
                {date === todayKey && <span className="text-[9.5px] font-black uppercase tracking-[0.1em] text-brandDark bg-brandYellow px-2 py-0.5 rounded-full">Today</span>}
                <span className="flex-1 h-px bg-ink/10" />
              </div>
              <div className="space-y-2.5">
                {posts.map((p) => {
                  const fmt = formatOf(p);
                  const cs = contentStatusOf(p);
                  const on = picked.has(p.id);
                  return (
                    <button key={p.id} type="button" onClick={() => (selecting ? togglePick(p.id) : setOpenId(p.id))} className={`w-full text-left flex items-center gap-3.5 rounded-2xl bg-cardbg ring-1 px-4 py-3.5 hover:shadow-sm transition ${selecting && on ? 'ring-2 ring-brandYellow' : 'ring-ink/10 hover:ring-ink/25'}`}>
                      {selecting && <span className={`shrink-0 w-5 h-5 grid place-items-center rounded-md border text-[11px] font-black ${on ? 'bg-brandYellow border-brandYellow text-ink' : 'border-ink/25 text-transparent'}`}>✓</span>}
                      <span className={`shrink-0 px-2.5 py-1 rounded-lg border text-[10px] font-black uppercase tracking-[0.08em] ${badgeCls(fmt)}`}>{fmt}</span>
                      <span className="min-w-0 flex-1 truncate font-semibold text-[15px] text-ink">{topicOf(p)}{p.comments && p.comments.length > 0 ? <span className="ml-1.5 text-[11px] font-semibold text-ink/40">💬 {p.comments.length}</span> : null}</span>
                      {p.suggestion
                        ? <span className="shrink-0 px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wide bg-indigo-50 text-indigo-700 border border-indigo-200">Client suggestion</span>
                        : <span className="shrink-0 inline-flex items-center gap-1.5 text-xs font-bold text-ink/55"><span className={`w-[7px] h-[7px] rounded-full ${STATUS_DOT[cs]}`} />{STATUS_SHORT[cs]}</span>}
                      <span className="shrink-0 text-ink/25 font-bold">{selecting ? '' : '›'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {open && <PostCard post={open} onClose={() => setOpenId(null)} canApprove={canApprove} canEdit={canEdit} onApprove={onApprove} onRequestChange={onRequestChange} onUnlock={onUnlock} onEdit={onEdit} onRestore={onRestore} onComment={onComment} />}
      <ContentImport open={uploadOpen} onClose={() => setUploadOpen(false)} existingDates={existingDates} />

      {suggestOpen && onSuggest && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setSuggestOpen(false)}>
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-cardbg text-ink p-5 sm:p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 mb-1"><h3 className="text-lg font-black">Suggest a post</h3><button type="button" onClick={() => setSuggestOpen(false)} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold">✕</button></div>
            <p className="text-sm text-ink/55 mb-4">Pick a date and your idea. It goes to Techinfigo for review — it&rsquo;s not live until we accept it.</p>
            <label className="block text-[11px] font-bold uppercase tracking-wide text-ink/45 mb-1">Date</label>
            <input type="date" value={sDate} onChange={(e) => setSDate(e.target.value)} className="w-full rounded-xl bg-cardbg ring-1 ring-ink/15 px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-brandYellow mb-3" />
            <label className="block text-[11px] font-bold uppercase tracking-wide text-ink/45 mb-1">Topic / idea</label>
            <input value={sTopic} onChange={(e) => setSTopic(e.target.value)} placeholder="e.g. Diwali offer reel" className="w-full rounded-xl bg-cardbg ring-1 ring-ink/15 px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-brandYellow mb-3" />
            <label className="block text-[11px] font-bold uppercase tracking-wide text-ink/45 mb-1">Your script / notes (optional)</label>
            <textarea value={sScript} onChange={(e) => setSScript(e.target.value)} rows={4} className="w-full rounded-xl bg-cardbg ring-1 ring-ink/15 px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-brandYellow" />
            <div className="mt-4 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setSuggestOpen(false)} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-4 py-3">Cancel</button>
              <button type="button" disabled={!sDate || !sTopic.trim()} onClick={() => { onSuggest(sDate, sTopic.trim(), sScript.trim()); setSuggestOpen(false); }} className="rounded-xl bg-brandYellow text-ink text-sm font-black px-5 py-3 shadow-glow disabled:opacity-40">Send suggestion</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Part B — the post card. STAGE 3: Approve / Request change / Unlock (edit + comments later).
function PostCard({ post, onClose, canApprove = false, canEdit = false, onApprove, onRequestChange, onUnlock, onEdit, onRestore, onComment }: { post: PortalPlan; onClose: () => void; canApprove?: boolean; canEdit?: boolean; onApprove?: (id: string) => void; onRequestChange?: (id: string, comment: string) => void; onUnlock?: (id: string) => void; onEdit?: (id: string, field: 'script' | 'caption', text: string) => void; onRestore?: (id: string, field: 'script' | 'caption') => void; onComment?: (id: string, text: string) => void }) {
  const fmt = formatOf(post);
  const cs = contentStatusOf(post);
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeText, setChangeText] = useState('');
  const [commentText, setCommentText] = useState('');
  const Row = ({ label, value }: { label: string; value?: string }) => (
    value ? (
      <div className="mt-3">
        <div className="text-[11px] font-bold uppercase tracking-wide text-ink/45 mb-1">{label}</div>
        <div className="text-sm text-ink whitespace-pre-wrap">{value}</div>
      </div>
    ) : null
  );
  // Part D: an editable field (Script / Caption) with inline edit, diff of the last
  // change, and restore-ours. Editing is blocked while the post is locked.
  const EditableRow = ({ label, field }: { label: string; field: 'script' | 'caption' }) => {
    const value = String(post[field] || '');
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(value);
    const [showDiff, setShowDiff] = useState(false);
    const lastEdit = [...(post.editHistory || [])].reverse().find((e) => e.field === field);
    if (!value && !canEdit && !lastEdit) return null;
    return (
      <div className="mt-3">
        <div className="flex items-center justify-between">
          <div className="text-[11px] font-bold uppercase tracking-wide text-ink/45">{label}</div>
          {canEdit && !post.locked && !editing && <button type="button" onClick={() => { setDraft(value); setEditing(true); }} className="text-[11px] font-bold text-ink/50 hover:text-ink">✏️ Edit</button>}
        </div>
        {editing ? (
          <div className="mt-1">
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={5} className="w-full rounded-xl bg-cardbg ring-1 ring-ink/15 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brandYellow whitespace-pre-wrap" />
            <div className="mt-1.5 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setEditing(false)} className="rounded-lg bg-brandDark/5 text-ink/60 text-xs font-bold px-3 py-2">Cancel</button>
              <button type="button" disabled={draft === value} onClick={() => { onEdit?.(post.id, field, draft); setEditing(false); }} className="rounded-lg bg-brandYellow text-ink text-xs font-black px-3 py-2 disabled:opacity-40">Save change</button>
            </div>
          </div>
        ) : (
          <div className="mt-1 text-sm text-ink whitespace-pre-wrap">{value || <span className="text-ink/30">—</span>}</div>
        )}
        {lastEdit && !editing && (
          <div className="mt-1.5 text-[11px]">
            <span className="text-ink/45">Edited by {lastEdit.by || 'client'} · {new Date(lastEdit.at).toLocaleDateString('en-IN')}</span>
            <button type="button" onClick={() => setShowDiff((s) => !s)} className="ml-2 font-bold text-ink/60 hover:text-ink">{showDiff ? 'Hide change' : 'View change'}</button>
            {canEdit && onRestore && <button type="button" onClick={() => onRestore(post.id, field)} className="ml-2 font-bold text-sky-700 hover:underline">Restore ours</button>}
            {showDiff && <div className="mt-1.5"><DiffView before={lastEdit.before} after={lastEdit.after} /></div>}
          </div>
        )}
      </div>
    );
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={onClose}>
      <div className="w-full sm:max-w-lg max-h-[90svh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-cardbg text-ink p-5 sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`px-2 py-0.5 rounded-lg text-[11px] font-black ${badgeCls(fmt)}`}>{fmt}</span>
            <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${STATUS_CLS[cs]}`}>{cs}</span>
            {post.locked && <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-ink/10 text-ink/60">🔒 Locked</span>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold shrink-0">✕</button>
        </div>
        <div className="mt-2 text-[12px] font-semibold text-ink/50">{prettyDate(post.date)}{post.time ? ` · ${post.time}` : ''}</div>
        <h3 className="mt-1 text-lg font-black">{topicOf(post)}</h3>
        {post.previewUrl && (
          <a href={post.previewUrl} target="_blank" rel="noopener noreferrer" className="mt-3 flex items-center justify-center gap-2 rounded-xl bg-brandDark text-white text-sm font-bold px-4 py-3 hover:opacity-90">
            👁 See the design / reel
          </a>
        )}
        {post.postUrl && (
          <a href={post.postUrl} target="_blank" rel="noopener noreferrer" className="mt-2 flex items-center justify-center gap-2 rounded-xl ring-1 ring-emerald-300 text-emerald-700 text-sm font-bold px-4 py-2.5 hover:bg-emerald-50">
            ↗ View the live post
          </a>
        )}
        <Row label="Hook" value={post.hook} />
        <EditableRow label="Script" field="script" />
        <EditableRow label="Caption" field="caption" />
        <Row label="CTA" value={post.cta} />
        {post.clientComment && cs === 'Change requested' && <div className="mt-3 rounded-xl bg-rose-50 ring-1 ring-rose-200 px-3 py-2 text-sm text-rose-800"><b>Change requested:</b> {post.clientComment}</div>}
        {post.approvedBy && <p className="mt-4 text-[11px] text-ink/45">Approved by {post.approvedBy}{post.approvedAt ? ` · ${new Date(post.approvedAt).toLocaleDateString('en-IN')}` : ''}</p>}

        {/* Part F: comment thread */}
        {onComment && (
          <div className="mt-4 border-t border-ink/10 pt-3">
            <div className="text-[11px] font-bold uppercase tracking-wide text-ink/45 mb-2">Comments</div>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {(post.comments || []).length === 0 && <p className="text-[12px] text-ink/40">No comments yet. Ask a question or leave a note for the team.</p>}
              {(post.comments || []).map((c) => (
                <div key={c.id} className={`rounded-xl px-3 py-2 text-sm ${c.side === 'agency' ? 'bg-brandYellow/15' : 'bg-brandDark/5'}`}>
                  <div className="text-[11px] font-bold text-ink/55">{c.side === 'agency' ? 'Techinfigo' : (c.by || 'You')} · {new Date(c.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</div>
                  <div className="text-ink whitespace-pre-wrap">{c.text}</div>
                </div>
              ))}
            </div>
            <div className="mt-2 flex items-end gap-2">
              <textarea value={commentText} onChange={(e) => setCommentText(e.target.value)} rows={1} placeholder="Write a comment…" className="flex-1 rounded-xl bg-cardbg ring-1 ring-ink/15 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brandYellow" />
              <button type="button" disabled={!commentText.trim()} onClick={() => { onComment(post.id, commentText.trim()); setCommentText(''); }} className="rounded-xl bg-brandDark text-brandBg text-sm font-bold px-4 py-2 disabled:opacity-40">Send</button>
            </div>
          </div>
        )}

        {canApprove ? (
          post.locked ? (
            <div className="mt-5 flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-ink/50">🔒 Approved &amp; locked</span>
              {onUnlock && <button type="button" onClick={() => { onUnlock(post.id); onClose(); }} className="rounded-xl bg-brandDark/5 text-ink/70 text-sm font-bold px-4 py-2.5">Unlock to edit</button>}
            </div>
          ) : changeOpen ? (
            <div className="mt-5">
              <textarea value={changeText} onChange={(e) => setChangeText(e.target.value)} rows={2} placeholder="What should we change?" className="w-full rounded-xl bg-cardbg ring-1 ring-ink/15 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brandYellow" />
              <div className="mt-2 flex items-center justify-end gap-2">
                <button type="button" onClick={() => setChangeOpen(false)} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-4 py-2.5">Cancel</button>
                <button type="button" disabled={!changeText.trim()} onClick={() => { onRequestChange?.(post.id, changeText.trim()); onClose(); }} className="rounded-xl bg-brandYellow text-ink text-sm font-black px-4 py-2.5 disabled:opacity-40">Send change request</button>
              </div>
            </div>
          ) : (
            <div className="mt-5 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setChangeOpen(true)} className="rounded-xl bg-brandDark/5 text-ink/70 text-sm font-bold px-4 py-2.5">Request change</button>
              <button type="button" onClick={() => { onApprove?.(post.id); onClose(); }} className="rounded-xl bg-emerald-600 text-white text-sm font-black px-5 py-2.5">✓ Approve</button>
            </div>
          )
        ) : (
          <div className="mt-5 flex justify-end">
            <button type="button" onClick={onClose} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-5 py-3">Close</button>
          </div>
        )}
      </div>
    </div>
  );
}
