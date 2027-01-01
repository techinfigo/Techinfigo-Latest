'use client';

import React, { useMemo, useState, useEffect, useRef } from 'react';
import { Home, Target, Calendar, Receipt, FileText, Bell, Phone, MessageCircle, Mail, PenLine, Clock, ArrowRight, Plus, Search, Check, CreditCard, Download, ExternalLink, Upload, SlidersHorizontal, Blocks, MapPin, Lock, ChevronDown, Sun, Moon, Eye, BarChart3, RotateCcw, Trophy, RefreshCw, Users, FileBarChart, LogOut, Trash2, type LucideIcon } from 'lucide-react';
import { whatsappUrl } from '../../config/site';
import { packFor } from '../../lib/templateContent';
import LeadImportModal from './LeadImport';
import ContentCalendar from './ContentCalendar';
import ReportProblem from './ReportProblem';
import ConsentGate from './ConsentGate';

// The real WhatsApp glyph (lucide's MessageCircle is a generic chat bubble).
const WhatsAppIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M.057 24l1.687-6.163a11.867 11.867 0 01-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.817 11.817 0 018.413 3.488 11.824 11.824 0 013.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 01-5.688-1.448L.057 24zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884a9.82 9.82 0 001.516 5.26l-.999 3.648 3.971-1.067zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/>
  </svg>
);
import type { PortalPlan, PortalLead, PortalSnapshot, PortalStage, LeadField, PortalInvoice, MemberPerms, PortalCustomer, PortalReport, ClientAutomations, PortalTag } from '../../lib/portal-types';
import { stagesForType, deriveStageName, stageToStatus, leadTemplate, leadDetailSummary, LOST_REASONS, customerLabel, stage3DateKey, clientStageLabel } from '../../lib/portal-types';

/**
 * The client's dashboard: this month at a glance, the content calendar with
 * Approve / Request change, payments (UPI) and documents. Data is the
 * snapshot the CRM keeps up to date; nothing internal is ever in it.
 */

type Tab = 'home' | 'leads' | 'customers' | 'sources' | 'reports' | 'calendar' | 'payments' | 'docs' | 'apps' | 'access';
// Which tabs are unlocked is set per client in the CRM (Portal tab). Leads is
// always on; anything not in the client's list shows a "Coming soon" lock.
const DEFAULT_OPEN_TABS: Tab[] = ['leads'];

// Trim/limit the business-template field values before saving.
function cleanDetails(d: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(d || {})) {
    const key = String(k).slice(0, 40);
    const val = String(v ?? '').trim().slice(0, 200);
    if (key && val) out[key] = val;
  }
  return out;
}

const EMOJI: Record<string, string> = { Post: '🖼️', Reel: '🎬', Story: '📱', Ad: '📢', Shoot: '📸', Meeting: '🤝', Other: '📌' };
const CONTENT = ['Post', 'Reel', 'Story', 'Ad'];
const isContent = (k: string) => CONTENT.includes(k);
const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const niceDay = (k: string) => new Date(`${k}T00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
// Compact date like "9 Dec" from an ISO datetime (or date-only) string.
const shortDate = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};
const time12 = (t?: string) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`;
};
const timeAgo = (iso?: string) => {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  if (isNaN(diff) || diff < 0) return 'just now';
  const mins = Math.floor(diff / 60000), hrs = Math.floor(mins / 60), days = Math.floor(hrs / 24), mos = Math.floor(days / 30);
  if (mos >= 1) return `${mos} month${mos > 1 ? 's' : ''} ago`;
  if (days >= 1) return `${days} day${days > 1 ? 's' : ''} ago`;
  if (hrs >= 1) return `${hrs} hour${hrs > 1 ? 's' : ''} ago`;
  if (mins >= 1) return `${mins} min ago`;
  return 'just now';
};
// Auto lead temperature — how likely this lead is to convert, worked out from
// its stage, follow-up timing and recent activity. Used only as a suggestion
// (the client's own Hot/Warm/Cold always wins); it never changes saved data.
export function leadTemp(l: PortalLead): 'Hot' | 'Warm' | 'Cold' {
  const open = l.status !== 'Closed Won' && l.status !== 'Closed Lost';
  if (!open) return 'Cold';
  const now = Date.now();
  const sameDay = (ms: number) => { const d = new Date(ms), n = new Date(); return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate(); };
  const nf = l.nextFollowUp ? new Date(l.nextFollowUp).getTime() : 0;
  const overdueOrToday = nf > 0 && (nf < now || sameDay(nf));
  const lastAct = l.activity && l.activity[0]?.at ? new Date(l.activity[0].at).getTime() : 0;
  const recentAct = lastAct > 0 && now - lastAct < 2 * 86400000;
  const ageDays = l.at ? Math.floor((now - new Date(l.at).getTime()) / 86400000) : 0;
  const freshNew = l.status === 'New Lead' && (!l.activity || l.activity.length === 0) && ageDays <= 1;
  if (overdueOrToday || l.status === 'Negotiation' || l.status === 'Proposal Sent' || recentAct || freshNew) return 'Hot';
  const stale = ageDays >= 14 && (!l.activity || l.activity.length === 0) && !l.nextFollowUp;
  if (stale) return 'Cold';
  return 'Warm';
}
export const TEMP_STYLE: Record<'Hot' | 'Warm' | 'Cold', { emoji: string; chip: string }> = {
  Hot: { emoji: '🔥', chip: 'bg-rose-100 text-rose-700' },
  Warm: { emoji: '🌤️', chip: 'bg-amber-100 text-amber-800' },
  Cold: { emoji: '❄️', chip: 'bg-sky-100 text-sky-700' },
};

export const needsApproval = (p: PortalPlan) => isContent(p.kind) && (p.status === 'Making' || p.status === 'Idea') && !p.changeRequested && !!p.previewUrl;

function badge(p: PortalPlan): { text: string; cls: string } {
  if (p.changeRequested && p.status !== 'Done' && p.status !== 'Approved') return { text: '✏️ Change requested', cls: 'bg-amber-100 text-amber-900' };
  if (p.status === 'Done') return { text: isContent(p.kind) ? '✅ Posted' : '✅ Done', cls: 'bg-emerald-100 text-emerald-900' };
  if (p.status === 'Approved') return { text: '👍 Approved', cls: 'bg-sky-100 text-sky-900' };
  if (needsApproval(p)) return { text: '⏳ Waiting for your approval', cls: 'bg-brandYellow/30 text-ink' };
  if (p.status === 'Making') return { text: '🎨 Being made', cls: 'bg-violet-100 text-violet-900' };
  return { text: '🗓️ Planned', cls: 'bg-brandDark/5 text-ink/70' };
}

export default function PortalApp({ data, syncedAt, webhookToken, businessType = 'general', stages, team = [], openTabs, me, perms = null, autoStage = true, alert24 = true, isOwner = true, customers = [], memberRole = '', reports = [], automations, tagDefs = [], tagLabel = { one: 'Tag', many: 'Tags' } }: { data: PortalSnapshot; syncedAt: number; webhookToken?: string; businessType?: string; stages?: PortalStage[]; team?: string[]; openTabs?: string[]; me?: string; perms?: MemberPerms | null; autoStage?: boolean; alert24?: boolean; isOwner?: boolean; customers?: PortalCustomer[]; memberRole?: string; reports?: PortalReport[]; automations?: ClientAutomations; tagDefs?: PortalTag[]; tagLabel?: { one: string; many: string } }) {
  // Leads is always available; the rest come from the client's CRM settings.
  const unlocked: Tab[] = (openTabs && openTabs.length ? (openTabs as Tab[]) : DEFAULT_OPEN_TABS);
  const isLocked = (t: Tab) => t !== 'leads' && t !== 'access' && !(t === 'reports' && !!automations?.monthlyReport) && !unlocked.includes(t);
  const [tab, setTab] = useState<Tab>('leads');
  // Light / dark theme — remembered per device, defaults to the phone's setting.
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  // portalMatchCrmV1: when ON, the portal uses the CRM design system + a client
  // name bar on top. OFF (default) = the portal looks exactly as it does today.
  const [crm, setCrm] = useState(false);
  // rolePowersNotDesignV1: a role (e.g. Site Team) sees the SAME portal with its
  // powers limited, instead of a separate screen. OFF = today's SiteTeamView.
  const [rpnd, setRpnd] = useState(false);
  // templateAwareFieldsV1: form example text matches the client's template.
  const [taf, setTaf] = useState(false);
  // leadPowersV1 (#4 Stage 3): show a 10-second Undo after a plain stage move.
  const [leadPowers, setLeadPowers] = useState(false);
  // Lead import from Excel/CSV with column mapping + de-dupe. Now permanent (the
  // robust importer; the old CSV-only fallback is no longer used).
  const [leadImport, setLeadImport] = useState(true);
  // Content calendar (bulk upload, script card, approve/change, edits, comments) is now permanent.
  // errorLogV1: show the "Report a problem" button. OFF (default) = hidden.
  const [errLog, setErrLog] = useState(false);
  // consentRecordV1: show the DPDP consent gate. OFF (default) = hidden.
  const [consent, setConsent] = useState(false);
  // portalScreensV1: richer client Customers screen (WhatsApp/Call + tag + journey)
  // and a Team overview on Team & Access. Now permanent — the upgraded screen
  // is always on (access to the tab is still controlled separately).
  const pv1 = true;
  const pack = packFor(businessType);
  useEffect(() => {
    try {
      const saved = localStorage.getItem('portal-theme');
      if (saved === 'dark' || saved === 'light') setTheme(saved);
      else if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) setTheme('dark');
      setCrm(localStorage.getItem('portalMatchCrmV1') === 'on');
      setRpnd(localStorage.getItem('rolePowersNotDesignV1') === 'on');
      setTaf(localStorage.getItem('templateAwareFieldsV1') === 'on');
      setLeadPowers(localStorage.getItem('leadPowersV1') === 'on');
      setLeadImport(true);
      setErrLog(localStorage.getItem('errorLogV1') === 'on');
      setConsent(localStorage.getItem('consentRecordV1') === 'on');
    } catch { /* ignore */ }
  }, []);
  // #4 Stage 3: the 10-second Undo toast after a plain stage move.
  const [undoToast, setUndoToast] = useState<{ id: string; prevStage: string; label: string } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toggleTheme = () => setTheme((t) => { const n = t === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('portal-theme', n); } catch { /* ignore */ } return n; });
  // Pull the latest from the CRM (leads, calendar, payments) by reloading the portal.
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => { setRefreshing(true); try { window.location.reload(); } catch { setRefreshing(false); } };
  // Collapse the desktop sidebar to an icon-only rail (remembered per device).
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { try { if (localStorage.getItem('portal-nav') === 'mini') setCollapsed(true); } catch { /* ignore */ } }, []);
  const toggleCollapsed = () => setCollapsed((c) => { const n = !c; try { localStorage.setItem('portal-nav', n ? 'mini' : 'full'); } catch { /* ignore */ } return n; });
  // Hand this client's lead-webhook token to the Android app (when the portal
  // runs inside it), so the app can post captured WhatsApp/Google leads straight
  // into this client's CRM — even when the app is in the background.
  useEffect(() => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const w = window as any;
      if (webhookToken && w.AndroidLead && typeof w.AndroidLead.setToken === 'function') w.AndroidLead.setToken(webhookToken);
    } catch { /* ignore */ }
  }, [webhookToken]);
  const [plans, setPlans] = useState<PortalPlan[]>(data.plans);
  const [menu, setMenu] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const todayKey = keyOf(new Date());
  const monthKey = todayKey.slice(0, 7);

  const month = plans.filter((p) => p.date.startsWith(monthKey));
  const content = month.filter((p) => isContent(p.kind));
  const posted = content.filter((p) => p.status === 'Done').length;
  const waiting = plans.filter(needsApproval);
  const upcoming = plans.filter((p) => !isContent(p.kind) && p.date >= todayKey && p.status !== 'Done').sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''))).slice(0, 3);
  const dueInvoices = data.invoices.filter((i) => i.due > 0.5).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const totalDue = dueInvoices.reduce((a, i) => a + i.due, 0);
  const [leads, setLeads] = useState<PortalLead[]>(data.leads || []);
  // "Lost" reason prompt (new 5-stage model only).
  const [lostPrompt, setLostPrompt] = useState<{ id: string; stageName: string } | null>(null);
  const [lostReason, setLostReason] = useState<string>('');
  // Step 5: convert box (amount + date + item) when moving a lead to Converted.
  const [convertPrompt, setConvertPrompt] = useState<{ id: string; stageName: string } | null>(null);
  const [convAmount, setConvAmount] = useState('');
  const [convDate, setConvDate] = useState('');
  const [convItem, setConvItem] = useState('');
  // Site-visit booking box (date + time) when moving a lead to the Site Visit stage.
  const [visitPrompt, setVisitPrompt] = useState<{ id: string; stageName: string } | null>(null);
  const [visitDate, setVisitDate] = useState('');
  // Step 4: owner's auto-stage switch (Layer 2).
  const [autoStageOn, setAutoStageOn] = useState<boolean>(autoStage);
  const toggleAutoStage = async () => {
    const next = !autoStageOn;
    setAutoStageOn(next);
    setMenu(false);
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: { autoStage: next } }) }).catch(() => 0);
  };
  // Phase 7a: customers list kept in local state so a new sale shows at once.
  const [custList, setCustList] = useState<PortalCustomer[]>(customers);
  useEffect(() => { setCustList(customers); }, [customers]);
  const onAddSale = async (customerId: string, sale: { amount: number; date: string; item: string }) => {
    setCustList((cs) => cs.map((c) => {
      if (c.id !== customerId) return c;
      const purchases = [...(c.purchases || []), { amount: sale.amount, date: sale.date, item: sale.item, leadId: c.leadId || '', at: new Date().toISOString() }];
      return { ...c, purchases, total: purchases.reduce((t, p) => t + (p.amount || 0), 0), repeat: purchases.length > 1 };
    }));
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ addSale: { customerId, amount: sale.amount, date: sale.date, item: sale.item } }) }).catch(() => 0);
  };

  const stageList: PortalStage[] = stages && stages.length ? stages : stagesForType(businessType);
  const newLeads = leads.filter((l) => l.status === 'New Lead').length;
  const leadStats = {
    total: leads.length,
    newC: newLeads,
    contacted: leads.filter((l) => l.status === 'Contacted').length,
    converted: leads.filter((l) => l.status === 'Closed Won').length,
    thisMonth: leads.filter((l) => (l.at || '').startsWith(monthKey)).length,
  };
  const convRate = leadStats.total ? Math.round((leadStats.converted / leadStats.total) * 100) : 0;
  // Dashboard: who needs calling today = new leads + follow-ups due today or overdue.
  const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999);
  const followDue = leads.filter((l) => l.nextFollowUp && new Date(l.nextFollowUp).getTime() <= todayEnd.getTime() && l.status !== 'Closed Won' && l.status !== 'Closed Lost').length;
  const callToday = newLeads + followDue;
  // Worked leads with no next step = the leak. New leads already count in callToday.
  const noStep = leads.filter((l) => l.status !== 'New Lead' && l.status !== 'Closed Won' && l.status !== 'Closed Lost' && !l.nextFollowUp).length;
  const recentLeads = [...leads].sort((a, b) => {
    const pa = a.status === 'New Lead' ? 0 : 1, pb = b.status === 'New Lead' ? 0 : 1;
    return (pa - pb) || (b.at || '').localeCompare(a.at || '');
  }).slice(0, 4);

  const approvePlan = async (id: string) => {
    setPlans((ps) => ps.map((p) => (p.id === id ? { ...p, status: 'Approved', changeRequested: undefined } : p)));
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ planId: id, action: 'approve' }) }).catch(() => 0);
  };

  const onAddLead = async (name: string, phone: string, note: string, address = '', details: Record<string, string> = {}, spoke?: boolean) => {
    const tempId = `plead-${Date.now()}`;
    const clean = cleanDetails(details);
    // Step 4: "Already spoke?" Yes → start at Contacted, No → New.
    const startStatus: PortalLead['status'] = spoke ? 'Contacted' : 'New Lead';
    const startStage = isV2 ? labelOfId(spoke ? 'contacted' : 'new') : undefined;
    setLeads((ls) => [{ id: tempId, name: name || 'Lead', phone, source: clean.source || 'Added by you', email: clean.email, status: startStatus, ...(startStage ? { stage: startStage } : {}), note, ...(address ? { address } : {}), ...(Object.keys(clean).length ? { details: clean } : {}), at: new Date().toISOString() }, ...ls]);
    await fetch('/api/portal/act', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newLead: { name, phone, note, address, details: clean, ...(spoke !== undefined ? { spoke } : {}) } }),
    }).catch(() => 0);
  };

  const onEditLead = async (id: string, fields: { name?: string; phone?: string; company?: string; note?: string; address?: string; owner?: string; details?: Record<string, string> }) => {
    const clean = fields.details ? cleanDetails(fields.details) : undefined;
    setLeads((ls) => ls.map((l) => (l.id === id ? {
      ...l,
      ...(fields.name !== undefined ? { name: fields.name } : {}),
      ...(fields.phone !== undefined ? { phone: fields.phone } : {}),
      ...(fields.company !== undefined ? { company: fields.company } : {}),
      ...(fields.note !== undefined ? { note: fields.note } : {}),
      ...(fields.address !== undefined ? { address: fields.address } : {}),
      ...(fields.owner !== undefined ? { owner: fields.owner || undefined } : {}),
      ...(clean ? { details: clean, ...(clean.email ? { email: clean.email } : {}), ...(clean.source ? { source: clean.source } : {}) } : {}),
    } : l)));
    await fetch('/api/portal/act', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId: id, edit: { ...fields, details: clean } }),
    }).catch(() => 0);
    // Appointment / site-visit date set → Interested.
    if (clean && (clean.appointment || clean.sitevisit || clean.demo)) autoAdvance(leads.find((x) => x.id === id), 'interested');
  };

  // Soft-delete → Trash. The lead leaves the list and shows in Trash (restorable).
  const [trashed, setTrashed] = useState<PortalSnapshot['trashed']>(data.trashed || []);
  const toTrash = (ls: PortalLead[]) => ls.map((l) => ({ id: l.id, name: l.name, phone: l.phone, source: l.source, at: l.at, trashedAt: Date.now() }));

  const onDeleteLead = async (id: string) => {
    setLeads((ls) => { const g = ls.filter((l) => l.id === id); setTrashed((t) => [...toTrash(g), ...(t || [])]); return ls.filter((l) => l.id !== id); });
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leadId: id, deleteLead: true }) }).catch(() => 0);
  };

  const onBulkDeleteLeads = async (ids: string[]) => {
    if (!ids.length) return;
    const set = new Set(ids);
    setLeads((ls) => { setTrashed((t) => [...toTrash(ls.filter((l) => set.has(l.id))), ...(t || [])]); return ls.filter((l) => !set.has(l.id)); });
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deleteLeads: ids }) }).catch(() => 0);
  };

  const onRestoreLeads = async (ids: string[]) => {
    if (!ids.length) return;
    const set = new Set(ids);
    setTrashed((t) => { const back = (t || []).filter((x) => set.has(x.id)); setLeads((ls) => [...back.map((b) => ({ id: b.id, name: b.name, phone: b.phone || '', source: b.source || 'Lead', status: 'New Lead' as const, ...(b.at ? { at: b.at } : {}) })), ...ls]); return (t || []).filter((x) => !set.has(x.id)); });
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ restoreLeads: ids }) }).catch(() => 0);
  };

  const onSetPriority = async (id: string, priority: 'Hot' | 'Warm' | 'Cold' | '') => {
    setLeads((ls) => ls.map((l) => (l.id === id ? { ...l, priority: priority || undefined } : l)));
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leadId: id, priority }) }).catch(() => 0);
  };

  // Lead tags (which property / service / course a lead is for) — the client's own list.
  const [tags, setTags] = useState<PortalTag[]>(tagDefs);
  const onSetLeadTag = async (id: string, tagIds: string[]) => {
    setLeads((ls) => ls.map((l) => (l.id === id ? { ...l, interestTags: tagIds } : l)));
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leadId: id, setTag: tagIds }) }).catch(() => 0);
  };
  const onAddTag = async (name: string): Promise<PortalTag | null> => {
    const res = await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ addTag: name }) }).then((r) => r.json()).catch(() => null);
    const tag = res && res.ok ? (res.tag as PortalTag) : null;
    if (tag) setTags((t) => (t.some((x) => x.id === tag.id) ? t : [...t, tag]));
    return tag;
  };
  const onRemoveTag = async (id: string) => {
    setTags((t) => t.filter((x) => x.id !== id));
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ removeTag: id }) }).catch(() => 0);
  };

  // Tiny haptic tick on every tap — a real buzz inside the Android app (which has
  // vibrate permission), a quiet no-op on phones/browsers that don't support it.
  useEffect(() => {
    const onTap = (e: Event) => {
      const t = (e.target as HTMLElement | null)?.closest('button, a[href], [role="button"], select');
      if (!t) return;
      try { if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(7); } catch { /* ignore */ }
    };
    document.addEventListener('pointerdown', onTap, { passive: true });
    return () => document.removeEventListener('pointerdown', onTap);
  }, []);

  const onLeadFollowUp = async (id: string, fu: { next: string; type: string; note: string }) => {
    setLeads((ls) => ls.map((l) => {
      if (l.id !== id) return l;
      const next = { ...l };
      if (fu.next) next.nextFollowUp = fu.next;
      // Every save logs one entry (so the history/count is honest).
      next.activity = [{ type: fu.type || 'Other', note: fu.note, at: new Date().toISOString(), ...(me ? { by: me } : {}) }, ...(l.activity || [])].slice(0, 50);
      if (next.status === 'New Lead') next.status = 'Contacted';
      return next;
    }));
    await fetch('/api/portal/act', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId: id, followUp: fu }),
    }).catch(() => 0);
    autoAdvance(leads.find((x) => x.id === id), 'contacted'); // logged an activity → Contacted
  };

  const doStageMove = async (id: string, stageName: string, reason?: string, convert?: { amount: number; date: string; item?: string }, auto?: boolean) => {
    const prevStage = leads.find((l) => l.id === id)?.stage || '';
    const idx = stageList.findIndex((s) => s.name === stageName);
    const mapped = idx >= 0 ? stageToStatus(stageList[idx], idx) : undefined;
    setLeads((ls) => ls.map((l) => (l.id === id ? { ...l, stage: stageName, ...(mapped ? { status: mapped } : {}) } : l)));
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leadId: id, stage: stageName, ...(reason ? { reason } : {}), ...(convert ? { convert } : {}), ...(auto ? { auto: true } : {}) }) }).catch(() => 0);
    // #4 Stage 3: offer a 10-second Undo for a plain move (not auto, not convert/lost,
    // where money or a reason was recorded). Undo just moves the stage back.
    if (leadPowers && !auto && !reason && !convert && prevStage && prevStage !== stageName) {
      if (undoTimer.current) clearTimeout(undoTimer.current);
      setUndoToast({ id, prevStage, label: stageName });
      undoTimer.current = setTimeout(() => setUndoToast(null), 10000);
    }
  };
  const undoStageMove = () => {
    if (!undoToast) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    const { id, prevStage } = undoToast;
    setUndoToast(null);
    void doStageMove(id, prevStage, undefined, undefined, true); // auto:true so undo itself shows no toast
  };

  // Step 6: Site Team marks a visit outcome.
  const onVisit = async (leadId: string, outcome: 'visited' | 'noshow' | 'rescheduled', extra: { feedback?: string; note?: string; newDate?: string }) => {
    const dateKey = stage3DateKey(businessType);
    setLeads((ls) => ls.map((l) => (l.id === leadId ? {
      ...l,
      visit: { status: outcome, feedback: extra.feedback, note: extra.note, by: me, at: new Date().toISOString(), done: outcome === 'visited' },
      ...(outcome === 'rescheduled' && extra.newDate ? { details: { ...(l.details || {}), [dateKey]: extra.newDate } } : {}),
    } : l)));
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leadId, visit: { outcome, ...extra } }) }).catch(() => 0);
  };

  // --- Step 4: automatic stage moves (5-stage clients, when auto-stage is on) ---
  // Forward only; never moves a lead out of Converted / Lost.
  const isV2 = (stageList || []).some((s) => !!s.id);
  const STAGE_RANK: Record<string, number> = { new: 0, contacted: 1, interested: 2, converted: 3, lost: 3 };
  const curStageId = (l: PortalLead): string => (stageList.find((s) => s.name === l.stage)?.id as string) || 'new';
  const labelOfId = (id: string): string | undefined => stageList.find((s) => s.id === id)?.name;
  const autoAdvance = (lead: PortalLead | undefined, targetId: string) => {
    if (!isV2 || !autoStageOn || !lead) return;
    const cur = curStageId(lead);
    if (cur === 'converted' || cur === 'lost') return;
    if ((STAGE_RANK[targetId] ?? 0) <= (STAGE_RANK[cur] ?? 0)) return;
    const label = labelOfId(targetId);
    if (label) void doStageMove(lead.id, label, undefined, undefined, true);
  };

  const onLeadStage = async (id: string, stageName: string) => {
    // Layer 3: a team member without "change stage" can't move leads.
    if (perms && !perms.changeStage) return;
    const target = stageList.find((s) => s.name === stageName);
    // "Lost" asks for a reason; "Converted" asks for amount + date (Step 5).
    if (target?.id === 'lost') {
      if (perms && !perms.markLost) return;
      setLostPrompt({ id, stageName }); return;
    }
    if (target?.id === 'converted') { setConvertPrompt({ id, stageName }); setConvAmount(''); setConvDate(new Date().toISOString().slice(0, 10)); setConvItem(''); return; }
    // Moving to the Site Visit / Appointment / Demo stage → ask for the date & time.
    if (target?.id === 'interested') {
      const lead = leads.find((x) => x.id === id);
      setVisitDate(lead?.details?.[stage3DateKey(businessType)] || '');
      setVisitPrompt({ id, stageName }); return;
    }
    await doStageMove(id, stageName);
  };

  // Confirm the Site Visit stage move, optionally saving the chosen date & time.
  const confirmVisit = async (withDate: boolean) => {
    const p = visitPrompt; const dt = visitDate; setVisitPrompt(null);
    if (!p) return;
    await doStageMove(p.id, p.stageName);
    if (withDate && dt) {
      const bk = stage3DateKey(businessType);
      const lead = leads.find((x) => x.id === p.id);
      await onEditLead(p.id, { details: { ...(lead?.details || {}), [bk]: dt } });
    }
  };

  const logout = async () => {
    await fetch('/api/portal/logout', { method: 'POST' }).catch(() => 0);
    window.location.reload();
  };

  // Phase 11b: report a problem.
  const [bugOpen, setBugOpen] = useState(false);
  const [bugText, setBugText] = useState('');
  const [bugSent, setBugSent] = useState(false);
  const [bugBusy, setBugBusy] = useState(false);
  const sendBug = async () => {
    const t = bugText.trim();
    if (!t) return;
    setBugBusy(true);
    await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reportBug: t }) }).catch(() => 0);
    setBugBusy(false);
    setBugSent(true);
    setBugText('');
    setTimeout(() => { setBugOpen(false); setBugSent(false); }, 1800);
  };

  const [alertsOn, setAlertsOn] = useState(false);
  const [alertsBusy, setAlertsBusy] = useState(false);
  useEffect(() => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration('/portal-sw.js').then((r) => r?.pushManager.getSubscription()).then((sub) => setAlertsOn(!!sub)).catch(() => 0);
    }
  }, []);

  // The Techinfigo app opens /portal?newcall=<number> after a call ends.
  // Jump to Leads and open the Add-Lead form with that number pre-filled.
  const [prefillPhone, setPrefillPhone] = useState('');
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const num = params.get('newcall');
      if (num) {
        setTab('leads');
        setPrefillPhone(num.replace(/[^\d+]/g, '').slice(0, 20));
        params.delete('newcall');
        const clean = window.location.pathname + (params.toString() ? `?${params}` : '');
        window.history.replaceState(null, '', clean);
      }
    } catch { /* ignore */ }
  }, []);
  const enableAlerts = async () => {
    const isIOS = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent);
    const installed = typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
    if (isIOS && !installed) {
      alert('To turn on alerts on iPhone: tap the Share button (⬆️) below → "Add to Home Screen" → then open this app and turn alerts on.');
      return;
    }
    if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      alert('This browser does not support alerts. Please try Chrome, or Safari (add to Home Screen on iPhone).');
      return;
    }
    setAlertsBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setAlertsBusy(false); return; }
      const reg = await navigator.serviceWorker.register('/portal-sw.js');
      await navigator.serviceWorker.ready;
      const keyRes = await fetch('/api/portal/push').then((r) => r.json());
      if (!keyRes.ok) throw new Error('no key');
      const b64 = keyRes.publicKey.replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const raw = atob(padded);
      const appKey = new Uint8Array([...raw].map((c) => c.charCodeAt(0)));
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
      const r = await fetch('/api/portal/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sub }) }).then((x) => x.json());
      setAlertsOn(!!r.ok);
    } catch (e) {
      console.error(e);
      alert('Could not turn on alerts. Please try again.');
    } finally {
      setAlertsBusy(false);
    }
  };

  const onAct = (id: string, patch: Partial<PortalPlan>) => setPlans((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  // contentCalendarV1 Stage 3: approval actions (optimistic + server). me = member name.
  const post = (body: Record<string, unknown>) => { void fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => 0); };
  const onContentApprove = (id: string) => { onAct(id, { cstatus: 'Approved', locked: true, approvedBy: me || 'Owner', approvedAt: new Date().toISOString(), changeRequested: false }); post({ contentApprove: id }); };
  const onContentChange = (id: string, comment: string) => { onAct(id, { cstatus: 'Change requested', clientComment: comment, locked: false }); post({ contentChange: { planId: id, comment } }); };
  const onContentUnlock = (id: string) => { onAct(id, { locked: false, cstatus: 'Updated' }); post({ contentUnlock: id }); };
  const onContentApproveAll = (month: string) => { setPlans((ps) => ps.map((p) => (p.date.startsWith(month) && !p.locked ? { ...p, cstatus: 'Approved' as const, locked: true, approvedBy: me || 'Owner', approvedAt: new Date().toISOString() } : p))); post({ contentApproveAll: month }); };
  const onContentEdit = (id: string, field: 'script' | 'caption', text: string) => {
    setPlans((ps) => ps.map((p) => {
      if (p.id !== id) return p;
      const before = String(p[field] || ''); if (before === text) return p;
      const entry = { field, before, after: text, by: me || 'Owner', at: new Date().toISOString() };
      return { ...p, [field]: text, cstatus: 'Updated' as const, editHistory: [...(p.editHistory || []), entry].slice(-40) };
    }));
    post({ contentEdit: { planId: id, field, text } });
  };
  const onContentRestore = (id: string, field: 'script' | 'caption') => {
    setPlans((ps) => ps.map((p) => {
      if (p.id !== id) return p;
      const last = [...(p.editHistory || [])].reverse().find((e) => e.field === field);
      if (!last) return p;
      const entry = { field, before: String(p[field] || ''), after: last.before, by: me || 'Owner', at: new Date().toISOString() };
      return { ...p, [field]: last.before, cstatus: 'Draft' as const, editHistory: [...(p.editHistory || []), entry].slice(-40) };
    }));
    post({ contentRestore: { planId: id, field } });
  };
  const onContentComment = (id: string, text: string) => {
    const c = { id: `c-${Date.now()}`, side: 'client' as const, by: me || 'You', text, at: new Date().toISOString() };
    setPlans((ps) => ps.map((p) => (p.id === id ? { ...p, comments: [...(p.comments || []), c].slice(-100) } : p)));
    post({ contentComment: { planId: id, text } });
  };
  const onSuggestPost = (date: string, topic: string, script: string) => {
    const id = `plan-sug-${Date.now()}`;
    setPlans((ps) => [...ps, { id, date, kind: 'Post', title: topic, platforms: [], status: 'Idea' as const, topic, format: 'Post', cstatus: 'Draft' as const, suggestion: true, ...(script ? { script } : {}) }]);
    post({ suggestPost: { date, topic, script } });
  };

  const tabs: { t: Tab; Icon: LucideIcon; label: string; count?: number }[] = [
    { t: 'home', Icon: Home, label: 'Home' },
    { t: 'leads', Icon: Target, label: 'Leads', count: newLeads },
    { t: 'customers', Icon: Users, label: customerLabel(businessType) },
    { t: 'sources', Icon: BarChart3, label: 'Lead Sources' },
    ...(automations?.monthlyReport ? [{ t: 'reports' as Tab, Icon: FileBarChart, label: 'Reports' }] : []),
    { t: 'calendar', Icon: Calendar, label: 'Calendar', count: waiting.length },
    { t: 'payments', Icon: Receipt, label: 'Finances', count: dueInvoices.length },
    { t: 'docs', Icon: FileText, label: 'Documents' },
    { t: 'apps', Icon: Blocks, label: 'Connect' },
    { t: 'access', Icon: SlidersHorizontal, label: isOwner ? 'Team & Access' : 'My access' },
  ];

  // Step 6: Site Team members get a dedicated visits-only screen.
  // They see visits assigned to them AND any unassigned ones (so the owner
  // doesn't have to hand-assign every lead to the field person).
  if (memberRole === 'siteteam' && !rpnd) {
    return <SiteTeamView leads={leads.filter((l) => !l.owner || l.owner === me)} businessType={businessType} me={me} theme={theme} crm={crm} onVisit={onVisit} onLogout={logout} onAddLead={onAddLead} canAdd={!perms || perms.add} />;
  }

  return (
    <div className={`portal-root min-h-[100svh] ${crm ? 'bg-canvas text-ink' : 'bg-brandBg text-brandDark'}${theme === 'dark' ? ' portal-dark' : ''}${crm ? ' portal-crm' : ''}`} style={!crm && theme === 'dark' ? ({ '--color-brandDark': '#eaf1ef' } as React.CSSProperties) : undefined}>
      {errLog && <ReportProblem />}
      {consent && <ConsentGate onAllow={(version) => { void fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ consent: { action: 'consent given', version, permissions: ['account', 'leads'], device: typeof navigator !== 'undefined' ? navigator.userAgent : '' } }) }).catch(() => 0); }} />}
      {/* #4 Stage 3: 10-second Undo toast after a plain stage move. */}
      {undoToast && (
        <div className="fixed inset-x-0 bottom-5 z-[60] flex justify-center px-4 pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-3 rounded-2xl bg-brandDark text-brandBg px-4 py-3 shadow-big ring-1 ring-white/10">
            <span className="text-sm font-semibold">Moved to {undoToast.label}</span>
            <button type="button" onClick={undoStageMove} className="rounded-xl bg-brandYellow px-3 py-1.5 text-sm font-black text-brandDark hover:brightness-105">Undo</button>
            <button type="button" aria-label="Dismiss" onClick={() => { if (undoTimer.current) clearTimeout(undoTimer.current); setUndoToast(null); }} className="text-brandBg/60 hover:text-brandBg text-lg leading-none px-1">×</button>
          </div>
        </div>
      )}
      {/* portalMatchCrmV1: thin client-identity bar — the only thing that marks
          whose portal this is once the look matches the CRM. */}
      {crm && (
        <div className="sticky top-0 z-50 flex items-center gap-2.5 px-4 py-2 bg-brandDark text-brandBg border-b border-white/10">
          <span className="w-6 h-6 rounded-md bg-brandYellow text-ink grid place-items-center text-xs font-black shrink-0">{(data.business || 'C').charAt(0).toUpperCase()}</span>
          <span className="text-sm font-bold truncate">{data.business || 'Client portal'}</span>
          <span className="ml-auto text-[10px] font-semibold uppercase tracking-wide text-brandBg/50">Client portal</span>
        </div>
      )}
      {/* "Lost" reason prompt */}
      {lostPrompt && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4" onClick={() => { setLostPrompt(null); setLostReason(''); }}>
          <div className="w-full max-w-sm rounded-2xl bg-cardbg p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-black text-ink">Why is this lead lost?</h3>
            <p className="text-xs text-ink/50 mb-3">Pick a reason so your reports stay accurate.</p>
            <div className="grid gap-1.5">
              {LOST_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setLostReason(r)}
                  className={`text-left text-sm font-semibold rounded-xl px-3 py-2 border-2 transition ${lostReason === r ? 'border-brandYellow bg-brandYellow/15 text-ink' : 'border-ink/10 text-ink/70 hover:border-ink/25'}`}
                >{r}</button>
              ))}
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button type="button" onClick={() => { setLostPrompt(null); setLostReason(''); }} className="text-sm font-semibold text-ink/60 px-3 py-2">Cancel</button>
              <button
                type="button"
                disabled={!lostReason}
                onClick={() => { const p = lostPrompt; const r = lostReason; setLostPrompt(null); setLostReason(''); if (p) void doStageMove(p.id, p.stageName, r); }}
                className="text-sm font-bold rounded-xl bg-brandDark text-brandBg px-4 py-2 disabled:opacity-40"
              >Mark Lost</button>
            </div>
          </div>
        </div>
      )}
      {/* Step 5: convert box — amount + date + item */}
      {convertPrompt && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4" onClick={() => setConvertPrompt(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-cardbg p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-black text-ink">Converted — add the sale</h3>
            <p className="text-xs text-ink/50 mb-3">This adds them to your {customerLabel(businessType)} list.</p>
            <div className="grid gap-3">
              <label className="grid gap-1"><span className="text-xs font-bold text-ink/60">Amount (₹) <span className="text-rose-500">*</span></span>
                <input value={convAmount} onChange={(e) => setConvAmount(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" placeholder="e.g. 5000" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" /></label>
              <label className="grid gap-1"><span className="text-xs font-bold text-ink/60">Date <span className="text-rose-500">*</span></span>
                <input type="date" value={convDate} onChange={(e) => setConvDate(e.target.value)} className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" /></label>
              <label className="grid gap-1"><span className="text-xs font-bold text-ink/60">What they bought <span className="font-medium text-ink/35">(optional)</span></span>
                <input value={convItem} onChange={(e) => setConvItem(e.target.value)} placeholder={taf ? pack.itemPh : "e.g. Cataract surgery"} className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" /></label>
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setConvertPrompt(null)} className="text-sm font-semibold text-ink/60 px-3 py-2">Cancel</button>
              <button type="button" disabled={!(Number(convAmount) > 0) || !convDate}
                onClick={() => { const p = convertPrompt; const amt = Number(convAmount); const dt = convDate; const it = convItem.trim(); setConvertPrompt(null); if (p && amt > 0 && dt) void doStageMove(p.id, p.stageName, undefined, { amount: amt, date: dt, item: it }); }}
                className="text-sm font-bold rounded-xl bg-brandDark text-brandBg px-4 py-2 disabled:opacity-40">Save sale</button>
            </div>
          </div>
        </div>
      )}
      {/* Book the visit date & time when moving to the Site Visit stage */}
      {visitPrompt && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4" onClick={() => setVisitPrompt(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-cardbg p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-black text-ink">Book the {businessType === 'realestate' ? 'site visit' : businessType === 'coaching' ? 'demo class' : 'appointment'}</h3>
            <p className="text-xs text-ink/50 mb-3">Pick when they will come. You can skip and add it later.</p>
            <label className="grid gap-1"><span className="text-xs font-bold text-ink/60">Date &amp; time</span>
              <input type="datetime-local" value={visitDate} onChange={(e) => setVisitDate(e.target.value)} className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" /></label>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button type="button" onClick={() => void confirmVisit(false)} className="text-sm font-semibold text-ink/60 px-3 py-2">Skip</button>
              <button type="button" disabled={!visitDate} onClick={() => void confirmVisit(true)} className="text-sm font-bold rounded-xl bg-brandDark text-brandBg px-4 py-2 disabled:opacity-40">Save date</button>
            </div>
          </div>
        </div>
      )}
      <div className="flex">
        {/* Desktop sidebar */}
        <aside className={`hidden sm:flex sticky top-0 h-screen shrink-0 flex-col bg-brandDark text-brandBg transition-[width] ${collapsed ? 'w-[72px] px-2.5 py-5 items-center' : 'w-60 p-5'}`}>
          <div className={collapsed ? 'grid gap-2 justify-items-center' : 'flex items-center gap-2.5'}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/proposal-logo.png" alt="" width={36} height={36} className="w-9 h-9 rounded-xl bg-brandSurface ring-1 ring-brandBg/10 p-1.5 shrink-0" />
            {!collapsed && (
              <div className="min-w-0">
                <p className="font-black text-sm leading-tight truncate">{data.business || 'Your dashboard'}</p>
                <p className="text-[11px] font-semibold text-brandBg/40 leading-tight">by Techinfigo</p>
              </div>
            )}
            <button type="button" onClick={toggleCollapsed} aria-label={collapsed ? 'Expand menu' : 'Collapse menu'} className={`${collapsed ? '' : 'ml-auto'} w-7 h-7 rounded-lg bg-canvas/10 hover:bg-canvas/20 text-brandBg grid place-items-center shrink-0 text-sm font-black`}>{collapsed ? '»' : '«'}</button>
          </div>
          <nav className="mt-7 grid gap-1 w-full">
            {tabs.map((x) => { const lk = isLocked(x.t); return (
              <button key={x.t} type="button" onClick={() => setTab(x.t)} title={collapsed ? x.label : undefined} className={`relative flex items-center ${collapsed ? 'justify-center px-0' : 'gap-3 px-3'} py-2.5 rounded-xl text-sm font-bold transition ${tab === x.t ? 'bg-brandYellow text-ink' : lk ? 'text-brandBg/35 hover:bg-canvas/5' : 'text-brandBg/70 hover:bg-canvas/10'}`}>
                <x.Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={2.4} />
                {!collapsed && x.label}
                {!collapsed && (lk ? <Lock className="ml-auto w-3.5 h-3.5 opacity-70" strokeWidth={2.6} /> : x.count ? <span className={`ml-auto inline-grid place-items-center min-w-5 h-5 px-1 rounded-full text-[11px] ${tab === x.t ? 'bg-brandDark text-brandYellow' : 'bg-brandYellow text-ink'}`}>{x.count}</span> : null)}
                {collapsed && lk && <Lock className="absolute top-1 right-1 w-2.5 h-2.5 opacity-60" strokeWidth={2.8} />}
                {collapsed && !lk && x.count ? <span className="absolute top-1 right-1.5 w-2 h-2 rounded-full bg-brandYellow" /> : null}
              </button>
            ); })}
          </nav>
          <div className="mt-auto grid gap-3 w-full">
            {!alertsOn && !collapsed && (
              <div className="rounded-2xl bg-brandSurface/70 ring-1 ring-brandBg/10 p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-bold text-brandYellow"><Bell className="w-3.5 h-3.5" strokeWidth={2.4} /> Lead alerts</p>
                <p className="text-[11px] text-brandBg/50 mt-1 leading-snug">Get a phone buzz the second a new lead arrives.</p>
                <button type="button" disabled={alertsBusy} onClick={enableAlerts} className="mt-2.5 w-full rounded-lg bg-brandYellow text-ink text-xs font-black py-2 disabled:opacity-50">{alertsBusy ? 'Turning on…' : 'Turn on'}</button>
              </div>
            )}
            {!alertsOn && collapsed && (
              <button type="button" disabled={alertsBusy} onClick={enableAlerts} title="Turn on lead alerts" className="mx-auto w-9 h-9 rounded-xl bg-brandSurface/70 ring-1 ring-brandBg/10 text-brandYellow grid place-items-center"><Bell className="w-4 h-4" strokeWidth={2.4} /></button>
            )}
            {alertsOn && !collapsed && <p className="flex items-center gap-1.5 rounded-xl bg-brandSurface/70 px-3 py-2 text-xs font-bold text-emerald-400"><Bell className="w-3.5 h-3.5" strokeWidth={2.4} /> Lead alerts on</p>}
            <div className={`relative border-t border-brandBg/10 pt-3 ${collapsed ? 'grid gap-2 justify-items-center' : 'flex items-center gap-2'}`}>
              <div className="w-9 h-9 rounded-full bg-brandYellow text-ink grid place-items-center font-black shrink-0">{(data.person || data.business || 'C').charAt(0).toUpperCase()}</div>
              {!collapsed && <p className="min-w-0 flex-1 text-xs font-bold truncate">{data.person || data.business}</p>}
              <button type="button" onClick={refresh} aria-label="Refresh" title="Refresh — get the latest" className="w-7 h-7 rounded-full bg-canvas/10 text-brandBg grid place-items-center shrink-0"><RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} strokeWidth={2.4} /></button>
              <button type="button" onClick={toggleTheme} aria-label="Switch light / dark mode" className="w-7 h-7 rounded-full bg-canvas/10 text-brandBg grid place-items-center shrink-0">{theme === 'dark' ? <Sun className="w-3.5 h-3.5" strokeWidth={2.4} /> : <Moon className="w-3.5 h-3.5" strokeWidth={2.4} />}</button>
              <button type="button" onClick={() => setMenu((m) => !m)} className={`text-brandBg/50 hover:text-brandBg leading-none shrink-0 ${collapsed ? 'w-7 h-7 rounded-full bg-canvas/10 grid place-items-center text-sm' : 'px-1 text-lg'}`} aria-label="Account menu">⋯</button>
              {menu && (<>
                <div className="fixed inset-0 z-20" onClick={() => setMenu(false)} />
                <div className={`absolute z-30 w-64 rounded-2xl bg-brandSurface ring-1 ring-brandBg/10 shadow-3xl p-1.5 text-sm font-semibold grid gap-0.5 ${collapsed ? 'bottom-0 left-full ml-2' : 'bottom-12 left-0'}`}>
                  {isOwner && isV2 && (
                    <button type="button" onClick={toggleAutoStage} className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl hover:bg-canvas/10 transition">
                      <span className="grid place-items-center w-8 h-8 rounded-lg bg-canvas/10 text-brandBg/70 shrink-0"><RotateCcw className="w-4 h-4" strokeWidth={2.2} /></span>
                      <span className="flex-1 text-left whitespace-nowrap text-brandBg/90">Auto-move stages</span>
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 ${autoStageOn ? 'bg-emerald-500/20 text-emerald-300' : 'bg-canvas/10 text-brandBg/45'}`}>{autoStageOn ? 'ON' : 'OFF'}</span>
                    </button>
                  )}
                  <button type="button" onClick={() => { setPwOpen(true); setMenu(false); }} className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl hover:bg-canvas/10 transition">
                    <span className="grid place-items-center w-8 h-8 rounded-lg bg-canvas/10 text-brandBg/70 shrink-0"><Lock className="w-4 h-4" strokeWidth={2.2} /></span>
                    <span className="flex-1 text-left whitespace-nowrap text-brandBg/90">Change password</span>
                  </button>
                  <a href={whatsappUrl(`Hello, I'd like to talk about ${data.business}.`)} target="_blank" rel="noopener noreferrer" className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl hover:bg-canvas/10 transition">
                    <span className="grid place-items-center w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-400 shrink-0"><WhatsAppIcon className="w-4 h-4" /></span>
                    <span className="flex-1 text-left whitespace-nowrap text-brandBg/90">WhatsApp Techinfigo</span>
                  </a>
                  <div className="my-1 h-px bg-canvas/10" />
                  <button type="button" onClick={logout} className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl hover:bg-red-500/10 transition text-red-400">
                    <span className="grid place-items-center w-8 h-8 rounded-lg bg-red-500/10 text-red-400 shrink-0"><LogOut className="w-4 h-4" strokeWidth={2.2} /></span>
                    <span className="flex-1 text-left whitespace-nowrap">Log out</span>
                  </button>
                </div>
              </>)}
            </div>
          </div>
        </aside>

        {/* Main column */}
        <div className="flex-1 min-w-0 pb-32 sm:pb-8">
          {/* Mobile top bar */}
          <header className="sm:hidden sticky top-0 z-20 bg-brandDark text-brandBg shadow-lg" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
            <div className="px-4 py-3 flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/proposal-logo.png" alt="" width={34} height={34} className="w-8 h-8 rounded-xl bg-brandSurface ring-1 ring-brandBg/10 p-1.5" />
              <div className="min-w-0">
                <p className="font-black text-sm leading-tight truncate">{data.business || 'Your dashboard'}</p>
                <p className="text-[11px] font-semibold text-brandBg/45 leading-tight">by Techinfigo</p>
              </div>
              <button type="button" onClick={refresh} aria-label="Refresh" title="Refresh — get the latest" className="ml-auto w-9 h-9 rounded-full bg-canvas/10 text-brandBg grid place-items-center"><RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} strokeWidth={2.4} /></button>
              <button type="button" onClick={toggleTheme} aria-label="Switch light / dark mode" className="w-9 h-9 rounded-full bg-canvas/10 text-brandBg grid place-items-center">{theme === 'dark' ? <Sun className="w-4 h-4" strokeWidth={2.4} /> : <Moon className="w-4 h-4" strokeWidth={2.4} />}</button>
              <div className="relative">
                <button type="button" onClick={() => setMenu((m) => !m)} className="w-9 h-9 rounded-full bg-brandYellow text-ink font-black" aria-label="Account menu">{(data.person || data.business || 'C').charAt(0).toUpperCase()}</button>
                {menu && (<>
                  <div className="fixed inset-0 z-20" onClick={() => setMenu(false)} />
                  <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-cardbg border border-ink/10 shadow-3xl p-1.5 text-sm font-semibold z-30 grid gap-0.5">
                    {!alertsOn && (
                      <button type="button" disabled={alertsBusy} onClick={() => { enableAlerts(); setMenu(false); }} className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl hover:bg-brandDark/5 transition disabled:opacity-50">
                        <span className="grid place-items-center w-8 h-8 rounded-lg bg-brandYellow/20 text-ink shrink-0"><Bell className="w-4 h-4" strokeWidth={2.2} /></span>
                        <span className="flex-1 text-left whitespace-nowrap">Turn on lead alerts</span>
                      </button>
                    )}
                    {alertsOn && (
                      <div className="w-full flex items-center gap-3 px-2.5 py-2.5">
                        <span className="grid place-items-center w-8 h-8 rounded-lg bg-emerald-100 text-emerald-600 shrink-0"><Bell className="w-4 h-4" strokeWidth={2.2} /></span>
                        <span className="flex-1 text-left whitespace-nowrap text-emerald-600">Lead alerts on</span>
                      </div>
                    )}
                    {isOwner && isV2 && (
                      <button type="button" onClick={toggleAutoStage} className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl hover:bg-brandDark/5 transition">
                        <span className="grid place-items-center w-8 h-8 rounded-lg bg-brandDark/5 text-ink/60 shrink-0"><RotateCcw className="w-4 h-4" strokeWidth={2.2} /></span>
                        <span className="flex-1 text-left whitespace-nowrap">Auto-move stages</span>
                        <span className={`text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 ${autoStageOn ? 'bg-emerald-100 text-emerald-700' : 'bg-brandDark/5 text-ink/40'}`}>{autoStageOn ? 'ON' : 'OFF'}</span>
                      </button>
                    )}
                    <button type="button" onClick={() => { setPwOpen(true); setMenu(false); }} className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl hover:bg-brandDark/5 transition">
                      <span className="grid place-items-center w-8 h-8 rounded-lg bg-brandDark/5 text-ink/60 shrink-0"><Lock className="w-4 h-4" strokeWidth={2.2} /></span>
                      <span className="flex-1 text-left whitespace-nowrap">Change password</span>
                    </button>
                    <a href={whatsappUrl(`Hello, I'd like to talk about ${data.business}.`)} target="_blank" rel="noopener noreferrer" className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl hover:bg-brandDark/5 transition">
                      <span className="grid place-items-center w-8 h-8 rounded-lg bg-emerald-100 text-emerald-600 shrink-0"><WhatsAppIcon className="w-4 h-4" /></span>
                      <span className="flex-1 text-left whitespace-nowrap">WhatsApp Techinfigo</span>
                    </a>
                    <div className="my-1 h-px bg-brandDark/10" />
                    <button type="button" onClick={logout} className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl hover:bg-red-50 transition text-red-600">
                      <span className="grid place-items-center w-8 h-8 rounded-lg bg-red-50 text-red-600 shrink-0"><LogOut className="w-4 h-4" strokeWidth={2.2} /></span>
                      <span className="flex-1 text-left whitespace-nowrap">Log out</span>
                    </button>
                  </div>
                </>)}
              </div>
            </div>
          </header>

      <main className="w-full px-4 sm:px-8 pt-5 sm:pt-7">
        {tab === 'home' && !isLocked('home') && (
          <div className="grid grid-cols-1 gap-4">
            {/* Hero */}
            <div className="relative overflow-hidden rounded-[28px] bg-brandDark text-brandBg p-6 sm:p-8 shadow-xl">
              <div aria-hidden className="pointer-events-none absolute -top-16 -right-10 h-56 w-56 rounded-full bg-brandYellow/15 blur-[90px]" />
              <p className="text-xs font-bold uppercase tracking-widest text-brandYellow">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
              <h1 className="mt-2 text-3xl sm:text-4xl font-black tracking-tight">Namaste{data.person ? ` ${data.person.split(' ')[0]}` : ''} 👋</h1>
              <p className="mt-1.5 font-medium text-brandBg/60">Here&apos;s everything happening with your growth, at a glance.</p>
            </div>

            {/* Call Today band */}
            {callToday > 0 && (
              <button type="button" onClick={() => setTab('leads')} className="rounded-[24px] bg-brandYellow text-ink p-5 sm:p-6 text-left flex items-center gap-4 shadow-glow">
                <span className="grid place-items-center h-12 w-12 rounded-2xl bg-brandDark/10 shrink-0"><Phone className="w-6 h-6" strokeWidth={2.4} /></span>
                <div className="flex-1 min-w-0">
                  <p className="text-xl font-black leading-tight">{callToday} {callToday === 1 ? 'lead needs' : 'leads need'} you today</p>
                  <p className="text-sm font-semibold text-ink/70">{newLeads} new to call{followDue > 0 ? ` + ${followDue} follow-up${followDue === 1 ? '' : 's'} due` : ''} — fastest reply wins the customer.</p>
                </div>
                <span className="hidden sm:inline-flex items-center gap-1.5 rounded-xl bg-brandDark text-white font-black px-5 py-3 shrink-0">Open leads <ArrowRight className="w-4 h-4" strokeWidth={2.6} /></span>
              </button>
            )}

            {/* No-next-step nudge: never leave a worked lead open */}
            {noStep > 0 && (
              <button type="button" onClick={() => setTab('leads')} className="rounded-[24px] bg-rose-50 border-2 border-rose-200 text-rose-900 p-5 text-left flex items-center gap-4">
                <span className="grid place-items-center h-11 w-11 rounded-2xl bg-rose-100 text-rose-600 shrink-0"><Clock className="w-5 h-5" strokeWidth={2.4} /></span>
                <div className="flex-1 min-w-0">
                  <p className="text-lg font-black leading-tight">{noStep} lead{noStep === 1 ? '' : 's'} with no next step</p>
                  <p className="text-sm font-semibold text-rose-800/80">Set a follow-up date so they don&apos;t slip away. Every lead needs a next step.</p>
                </div>
                <ArrowRight className="w-5 h-5 shrink-0 text-rose-400" strokeWidth={2.6} />
              </button>
            )}

            {/* KPI row */}
            <div className="flex gap-2.5 overflow-x-auto pb-1 snap-x lg:grid lg:grid-cols-6 lg:gap-3 lg:overflow-visible">
              <KpiCard n={leadStats.total} label="Total leads" />
              <KpiCard n={leadStats.newC} label="New to call" tone="yellow" />
              <KpiCard n={leadStats.converted} label="Won" tone="emerald" />
              <KpiCard n={`${convRate}%`} label="Conversion" />
              <KpiCard n={followDue} label="Follow-ups today" tone={followDue > 0 ? 'yellow' : undefined} />
              <KpiCard n={inr(totalDue)} label="Payment due" />
            </div>

            {leadStats.total === 0 && content.length === 0 && (
              <div className="rounded-[24px] bg-cardbg border-2 border-dashed border-ink/15 p-8 text-center">
                <div className="mx-auto w-16 h-16 rounded-2xl bg-brandDark/5 grid place-items-center text-ink/40"><Target className="w-8 h-8" strokeWidth={2} /></div>
                <p className="mt-4 text-lg font-black">Your dashboard is ready</p>
                <p className="mt-1 font-medium text-ink/55 max-w-md mx-auto">As soon as leads come from your ads, website or walk-ins, they&apos;ll show here — ready to call. Your first lead is on its way!</p>
              </div>
            )}

            <div className="columns-1 lg:columns-2 gap-5 [&>*]:mb-5 [&>*]:break-inside-avoid">
                {recentLeads.length > 0 && (
                  <div className="rounded-3xl bg-cardbg border-2 border-ink/10 p-5 shadow-card">
                    <div className="flex items-center justify-between">
                      <p className="font-black">Recent leads</p>
                      <button type="button" onClick={() => setTab('leads')} className="text-sm font-bold text-ink/50 hover:text-ink inline-flex items-center gap-1">View all <ArrowRight className="w-3.5 h-3.5" strokeWidth={2.6} /></button>
                    </div>
                    <div className="mt-2">
                      {recentLeads.map((l) => {
                        const bdg = stageBadge(stageList, l.stage || deriveStageName(l.status, stageList));
                        const digits = (l.phone || '').replace(/[^0-9]/g, '');
                        const wa = digits.length === 10 ? '91' + digits : digits;
                        return (
                          <div key={l.id} className="flex items-center gap-3 py-2.5 border-b border-ink/[0.06] last:border-none">
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-sm truncate">{l.name}</p>
                              <p className="text-xs text-ink/45">{l.source || 'Enquiry'}{l.at ? ` · ${new Date(l.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}</p>
                            </div>
                            <span className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${bdg.cls}`}><span className={`h-1.5 w-1.5 rounded-full ${bdg.dot}`} />{bdg.text}</span>
                            {l.phone && <a href={`tel:${l.phone}`} title="Call" className="grid place-items-center h-8 w-8 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition shrink-0"><Phone className="w-4 h-4 text-ink/80" strokeWidth={2.4} /></a>}
                            {digits && <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" title="WhatsApp" className="grid place-items-center h-8 w-8 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition shrink-0"><WhatsAppIcon className="w-4 h-4 text-emerald-600" /></a>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {waiting.length > 0 && (
                  <div className="rounded-3xl bg-cardbg border-2 border-ink/10 p-5 shadow-card">
                    <div className="flex items-center justify-between">
                      <p className="font-black">Designs need your approval</p>
                      <span className="inline-flex items-center gap-1 rounded-full bg-brandYellow/30 px-2.5 py-1 text-[11px] font-bold"><Clock className="w-3 h-3" strokeWidth={2.4} /> {waiting.length} waiting</span>
                    </div>
                    <div className="mt-2">
                      {waiting.slice(0, 4).map((p) => (
                        <div key={p.id} className="flex items-center gap-3 py-2.5 border-b border-ink/[0.06] last:border-none">
                          <span className="grid place-items-center h-11 w-11 rounded-xl bg-gradient-to-br from-brandSurface to-brandDark text-lg shrink-0">{EMOJI[p.kind] || '📌'}</span>
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-sm truncate">{p.title}</p>
                            <p className="text-xs text-ink/45">{p.kind}{p.platforms.length ? ` · ${p.platforms.join(', ')}` : ''}</p>
                          </div>
                          <button type="button" onClick={() => approvePlan(p.id)} className="inline-flex items-center gap-1 rounded-xl bg-brandYellow text-ink text-sm font-bold px-3 py-1.5 shrink-0"><Check className="w-4 h-4" strokeWidth={2.6} /> Approve</button>
                          <button type="button" onClick={() => setTab('calendar')} className="inline-flex items-center gap-1 rounded-xl bg-cardbg border-2 border-ink/15 text-ink text-sm font-bold px-3 py-1.5 shrink-0"><PenLine className="w-4 h-4" strokeWidth={2.4} /> Change</button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {totalDue > 0.5 && (
                  <button type="button" onClick={() => setTab('payments')} className="text-left relative overflow-hidden rounded-3xl bg-brandDark text-brandBg p-5 shadow-xl">
                    <div aria-hidden className="pointer-events-none absolute -top-12 -right-8 h-40 w-40 rounded-full bg-brandYellow/15 blur-[70px]" />
                    <p className="relative text-xs font-bold uppercase tracking-wider text-brandYellow/90">Payment due</p>
                    <p className="relative mt-1 text-3xl font-black">{inr(totalDue)}</p>
                    {dueInvoices[0] && <p className="relative text-sm text-brandBg/50">Invoice {dueInvoices[0].number} · due {niceDay(dueInvoices[0].dueDate)}</p>}
                    <span className="relative mt-3 inline-flex items-center gap-1.5 rounded-xl bg-brandYellow text-ink font-black px-4 py-2 text-sm"><CreditCard className="w-4 h-4" strokeWidth={2.4} /> Pay with UPI</span>
                  </button>
                )}
                {content.length > 0 && (
                  <div className="rounded-3xl bg-cardbg border-2 border-ink/10 p-5 shadow-card">
                    <p className="font-black">Content progress</p>
                    <div className="flex justify-between text-sm font-bold mt-2 text-ink/60">
                      <span>{posted} of {content.length} posted this month</span>
                      <span>{Math.round((posted / content.length) * 100)}%</span>
                    </div>
                    <div className="mt-2 h-3 rounded-full bg-brandDark/10 overflow-hidden">
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${(posted / content.length) * 100}%` }} />
                    </div>
                  </div>
                )}
                {upcoming.length > 0 && (
                  <div className="rounded-3xl bg-cardbg border-2 border-ink/10 p-5 shadow-card">
                    <p className="font-black">Coming up</p>
                    <ul className="mt-2 grid gap-2">
                      {upcoming.map((p) => (
                        <li key={p.id} className="flex items-center gap-3">
                          <span className="grid place-items-center h-9 w-9 rounded-xl bg-brandYellow/20 text-base">{EMOJI[p.kind] || '📌'}</span>
                          <div>
                            <p className="font-bold text-sm">{p.title}</p>
                            <p className="text-xs text-ink/50">{niceDay(p.date)}{p.time ? ` · ${time12(p.time)}` : ''}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {data.services.length > 0 && (
                  <div className="rounded-3xl bg-cardbg border-2 border-ink/10 p-5 shadow-card">
                    <p className="font-black">Your plan</p>
                    <ul className="mt-2 grid gap-1.5">
                      {data.services.map((s, i) => (
                        <li key={i} className="flex justify-between gap-3 text-sm py-1 border-b border-ink/[0.05] last:border-none">
                          <span className="font-semibold text-ink/70">{s.name}</span>
                          <span className="font-bold whitespace-nowrap">{inr(s.cost)}<span className="text-ink/45 font-semibold">{/month/i.test(s.billingType) ? '/mo' : ''}</span></span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!alertsOn && leadStats.total > 0 && (
                  <button type="button" disabled={alertsBusy} onClick={enableAlerts} className="text-left rounded-3xl bg-brandYellow/20 border-2 border-brandYellow p-5">
                    <p className="flex items-center gap-2 font-black"><Bell className="w-5 h-5" strokeWidth={2.4} /> Lead alerts on your phone</p>
                    <p className="mt-1 text-sm font-semibold text-ink/70">Get an instant notification the moment a new lead arrives — call them right away.</p>
                    <p className="mt-3 inline-block rounded-xl bg-brandDark text-white text-sm font-bold px-4 py-2">{alertsBusy ? 'Turning on…' : 'Turn on alerts'}</p>
                  </button>
                )}
            </div>
          </div>
        )}

        {tab === 'leads' && <LeadsTab leads={perms?.leadScope === 'assigned' && me ? leads.filter((l) => (l.owner || '') === me) : leads} invoices={data.invoices} business={data.business} stages={stageList} businessType={businessType} taf={taf} leadImport={leadImport} team={team} onStage={onLeadStage} onAddLead={onAddLead} onFollowUp={onLeadFollowUp} onEdit={onEditLead} onDelete={onDeleteLead} onBulkDelete={onBulkDeleteLeads} trashed={trashed || []} onRestore={onRestoreLeads} onPriority={onSetPriority} prefillPhone={prefillPhone} canAdd={!perms || perms.add} canEdit={!perms || perms.edit} canDelete={!perms || perms.del} canSeePhone={!perms || perms.seeFullPhone} canChangeStage={!perms || perms.changeStage} canCall={!perms || perms.canCall !== false} canWhatsapp={!perms || perms.canWhatsapp !== false} canCopyNumber={!perms || perms.copyNumber !== false} canSeeEmail={!perms || perms.seeEmail !== false} canSeeSource={!perms || perms.seeSource !== false} alert24={alert24} tags={tags} tagLabel={tagLabel} canManageTags={!perms || perms.settings === true} onSetLeadTag={onSetLeadTag} onAddTag={onAddTag} onRemoveTag={onRemoveTag} />}
        {tab === 'customers' && !isLocked('customers') && <CustomersTab customers={custList} businessType={businessType} taf={taf} canSeePhone={!perms || perms.seeFullPhone} canAddSale={!perms || perms.changeStage} onAddSale={onAddSale} pv1={pv1} leads={leads} business={data.business} />}
        {tab === 'sources' && !isLocked('sources') && <LeadSourcesTab leads={leads} webhookToken={webhookToken} business={data.business} isOwner={isOwner} />}
        {tab === 'reports' && !isLocked('reports') && <ReportsTab reports={reports} businessType={businessType} />}
        {tab === 'calendar' && !isLocked('calendar') && <ContentCalendar plans={plans} todayKey={todayKey} businessType={businessType} isOwner={isOwner} canApprove={!perms || perms.changeStage} canEdit={!perms || perms.edit} onApprove={onContentApprove} onRequestChange={onContentChange} onUnlock={onContentUnlock} onApproveAll={onContentApproveAll} onEdit={onContentEdit} onRestore={onContentRestore} onComment={onContentComment} onSuggest={onSuggestPost} />}
        {tab === 'payments' && !isLocked('payments') && <PaymentsTab data={data} />}
        {tab === 'docs' && !isLocked('docs') && <DocsTab data={data} />}
        {tab === 'apps' && !isLocked('apps') && <IntegrationsTab data={data} webhookToken={webhookToken} />}
        {tab === 'access' && <AccessTab perms={perms} isOwner={isOwner} me={me} team={team} tabs={tabs} isLocked={isLocked} businessName={data.business} pv1={pv1} leads={leads} onWithdrawConsent={consent ? () => {
          if (typeof window !== 'undefined' && !window.confirm('Withdraw consent? New data capture from the app stops until you allow again, and you will see the consent screen again. Your earlier record is kept.')) return;
          void fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ consent: { action: 'consent withdrawn', version: 'v1-draft-2026-12', permissions: ['account', 'leads'], device: typeof navigator !== 'undefined' ? navigator.userAgent : '' } }) }).catch(() => 0);
          try { localStorage.removeItem('consentAcceptedVersion'); } catch { /* ignore */ }
          try { window.location.reload(); } catch { /* ignore */ }
        } : undefined} />}
        {isLocked(tab) && <LockedScreen label={tabs.find((t) => t.t === tab)?.label || 'This feature'} onLeads={() => setTab('leads')} waUrl={whatsappUrl(`Hello, I'd like to activate more features for ${data.business}.`)} />}

        <p className="mt-8 text-center text-xs text-ink/40">
          Updated {syncedAt ? new Date(syncedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'soon'} · Questions?{' '}
          <a className="underline font-bold" href={whatsappUrl(`Hello, I'd like to talk about ${data.business}.`)} target="_blank" rel="noopener noreferrer">
            WhatsApp us
          </a>
          {' '}· <button type="button" onClick={() => { setBugOpen(true); setBugSent(false); }} className="underline font-bold">Report a problem</button>
        </p>
      </main>
        </div>
      </div>

      {/* Report a problem modal */}
      {bugOpen && (
        <div className="fixed inset-0 z-[80] grid place-items-center bg-black/50 p-4" onClick={() => setBugOpen(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-cardbg p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            {bugSent ? (
              <div className="text-center py-4">
                <p className="text-3xl mb-2">✅</p>
                <p className="font-black text-ink">Thank you!</p>
                <p className="text-sm text-ink/50">We&rsquo;ve received your report and will look into it.</p>
              </div>
            ) : (
              <>
                <h3 className="text-base font-black text-ink">Report a problem</h3>
                <p className="text-xs text-ink/50 mb-3">Tell us what went wrong or what&rsquo;s not working. It goes straight to the Techinfigo team.</p>
                <textarea value={bugText} onChange={(e) => setBugText(e.target.value)} rows={4} maxLength={1000} placeholder="e.g. The leads list is not loading on my phone…" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm resize-none" autoFocus />
                <div className="mt-4 flex items-center justify-end gap-2">
                  <button type="button" onClick={() => setBugOpen(false)} className="text-sm font-semibold text-ink/60 px-3 py-2">Cancel</button>
                  <button type="button" disabled={!bugText.trim() || bugBusy} onClick={() => void sendBug()} className="text-sm font-bold rounded-xl bg-brandDark text-brandBg px-4 py-2 disabled:opacity-40">{bugBusy ? 'Sending…' : 'Send'}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Phone tab bar */}
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-20 bg-cardbg border-t border-ink/10 grid grid-cols-6" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        {tabs.map((x) => { const lk = isLocked(x.t); return (
          <button key={x.t} type="button" onClick={() => setTab(x.t)} className={`relative py-2.5 text-[11px] font-bold flex flex-col items-center gap-0.5 ${tab === x.t ? 'text-ink' : lk ? 'text-ink/30' : 'text-ink/45'}`}>
            <x.Icon className="w-5 h-5" strokeWidth={2.4} />
            {x.label}
            {lk ? <span className="absolute top-1 right-[24%] w-4 h-4 grid place-items-center rounded-full bg-brandDark/10"><Lock className="w-2.5 h-2.5 text-ink/50" strokeWidth={2.8} /></span> : x.count ? <span className="absolute top-1.5 right-[22%] min-w-5 h-5 px-1 grid place-items-center rounded-full bg-brandYellow text-ink text-[11px]">{x.count}</span> : null}
            {tab === x.t && <span className="absolute top-0 inset-x-6 h-1 rounded-b bg-brandYellow" />}
          </button>
        ); })}
      </nav>

      {pwOpen && <PasswordDialog onClose={() => setPwOpen(false)} />}
    </div>
  );
}

// A branded (non-native) dropdown for a form field's options.
function FieldPicker({ value, placeholder, options, onChange }: { value: string; placeholder: string; options: string[]; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const estH = Math.min(options.length * 42 + 12, 232);
    let top = r.bottom + 4;
    if (top + estH > window.innerHeight - 8) top = Math.max(8, r.top - 4 - estH);
    setPos({ top, left: r.left, width: r.width });
  };
  useEffect(() => {
    if (!open) return;
    place();
    const close = () => setOpen(false);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <>
      <button ref={btnRef} type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm font-semibold text-left">
        <span className={value ? 'text-ink' : 'text-ink/35'}>{value || placeholder}</span>
        <ChevronDown className={`w-4 h-4 shrink-0 text-ink/40 transition-transform ${open ? 'rotate-180' : ''}`} strokeWidth={2.4} />
      </button>
      {open && pos && (
        <>
          <div className="fixed inset-0 z-[60]" onClick={() => setOpen(false)} />
          <div className="fixed z-[61] max-h-60 overflow-y-auto nice-scroll rounded-xl bg-cardbg border-2 border-ink/10 shadow-3xl p-1.5 grid gap-0.5" style={{ top: pos.top, left: pos.left, width: pos.width }}>
            {options.map((o) => (
              <button key={o} type="button" onClick={() => { onChange(value === o ? '' : o); setOpen(false); }} className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm font-bold text-left transition ${value === o ? 'bg-brandDark text-white' : 'text-ink/75 hover:bg-brandDark/[0.06]'}`}>
                <span className="truncate">{o}</span>{value === o && <Check className="w-4 h-4 shrink-0" strokeWidth={2.8} />}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

// The expandable "More details" section whose fields come from the client's
// business template (clinic / real estate / general).
function DetailsSection({ fields, values, setValues, startOpen }: { fields: LeadField[]; values: Record<string, string>; setValues: (v: Record<string, string>) => void; startOpen?: boolean }) {
  const [open, setOpen] = useState(!!startOpen);
  const set = (k: string, v: string) => setValues({ ...values, [k]: v });
  if (!fields.length) return null;
  const filled = fields.filter((f) => (values[f.key] || '').trim()).length;
  return (
    <div className="rounded-xl border-2 border-ink/10 overflow-hidden">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between px-3 py-2.5 text-sm font-bold text-ink/70 bg-brandDark/[0.02]">
        <span className="inline-flex items-center gap-1.5"><SlidersHorizontal className="w-4 h-4" strokeWidth={2.4} /> More details{filled ? <span className="ml-1 rounded-full bg-brandYellow/30 text-ink text-[11px] px-1.5">{filled}</span> : <span className="font-medium text-ink/35">(optional)</span>}</span>
        <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} strokeWidth={2.4} />
      </button>
      {open && (
        <div className="px-3 pt-2.5 pb-3 grid gap-x-4 gap-2.5 sm:grid-cols-2 border-t-2 border-ink/[0.06]">
          {fields.map((f) => (
            <label key={f.key} className="grid gap-1 content-start">
              <span className="text-xs font-bold text-ink/50">{f.label}</span>
              {f.kind === 'chips' ? (
                <div className="flex flex-wrap gap-1.5">
                  {(f.options || []).map((o) => (
                    <button key={o} type="button" onClick={() => set(f.key, values[f.key] === o ? '' : o)} className={`rounded-full border-2 px-3 py-1.5 text-sm font-bold ${values[f.key] === o ? 'bg-brandDark text-white border-ink' : 'bg-cardbg text-ink/60 border-ink/10'}`}>{o}</button>
                  ))}
                </div>
              ) : f.kind === 'select' ? (
                <FieldPicker value={values[f.key] || ''} placeholder={`Select ${f.label.toLowerCase()}`} options={f.options || []} onChange={(v) => set(f.key, v)} />
              ) : (
                <input value={values[f.key] || ''} onChange={(e) => set(f.key, e.target.value)} type={f.kind === 'date' ? 'datetime-local' : f.kind === 'number' ? 'number' : 'text'} inputMode={f.kind === 'number' ? 'numeric' : undefined} placeholder={f.placeholder} className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm font-semibold" />
              )}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function LockedScreen({ label, onLeads, waUrl }: { label: string; onLeads: () => void; waUrl: string }) {
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="rounded-3xl bg-cardbg border-2 border-ink/10 p-8 sm:p-12 text-center shadow-card">
        <div className="mx-auto w-16 h-16 rounded-2xl bg-brandDark text-brandYellow grid place-items-center"><Lock className="w-8 h-8" strokeWidth={2.2} /></div>
        <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-brandYellow/20 text-ink px-3 py-1 text-xs font-black uppercase tracking-wide">Coming soon</span>
        <h2 className="mt-3 text-2xl font-black text-ink">{label}</h2>
        <p className="mt-2 font-medium text-ink/55 max-w-sm mx-auto">We&apos;re setting this up for you. It will unlock here soon — for now, everything you need to handle your leads is ready.</p>
        <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-2.5">
          <button type="button" onClick={onLeads} className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-2xl bg-brandYellow text-ink font-black px-6 py-3 shadow-glow"><Target className="w-4 h-4" strokeWidth={2.6} /> Go to my leads</button>
          <a href={waUrl} target="_blank" rel="noopener noreferrer" className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-2xl bg-cardbg border-2 border-ink/15 text-ink/75 font-bold px-6 py-3"><WhatsAppIcon className="w-4 h-4" /> Ask Techinfigo</a>
        </div>
      </div>
    </div>
  );
}

function Stat({ n, label, good, warn }: { n: number; label: string; good?: boolean; warn?: boolean }) {
  return (
    <div className={`rounded-2xl p-3 text-center border-2 ${warn ? 'bg-brandYellow/25 border-brandYellow' : 'bg-cardbg border-ink/10'}`}>
      <p className={`text-3xl font-black ${good ? 'text-emerald-600' : ''}`}>{n}</p>
      <p className="text-[11px] font-bold text-ink/60 leading-tight">{label}</p>
    </div>
  );
}

function KpiCard({ n, label, tone, sub }: { n: number | string; label: string; tone?: 'yellow' | 'emerald'; sub?: string }) {
  const color = tone === 'yellow' ? 'text-brandYellow' : tone === 'emerald' ? 'text-emerald-600' : 'text-ink';
  const dot = tone === 'yellow' ? 'bg-brandYellow' : tone === 'emerald' ? 'bg-emerald-500' : 'bg-brandDark/20';
  return (
    <div className="shrink-0 min-w-[112px] lg:min-w-0 snap-start rounded-2xl bg-cardbg border border-ink/[0.08] p-3.5 shadow-card flex flex-col gap-1.5">
      <span className={`h-1.5 w-5 rounded-full ${dot}`} />
      <p className={`text-2xl font-black leading-none tracking-tight ${color}`}>{n}</p>
      <p className="text-[10px] font-bold uppercase tracking-wide text-ink/40 whitespace-nowrap">{label}</p>
      {sub && <p className="text-[10px] font-semibold text-ink/35 whitespace-nowrap -mt-0.5">{sub}</p>}
    </div>
  );
}

/* ------------------------------------------------------------ leads */

// Colour a stage by its position (open stages cycle a palette; won/lost fixed).
const STAGE_PALETTE: { cls: string; dot: string }[] = [
  { cls: 'bg-blue-100 text-blue-800', dot: 'bg-blue-500' },
  { cls: 'bg-amber-100 text-amber-800', dot: 'bg-amber-500' },
  { cls: 'bg-violet-100 text-violet-800', dot: 'bg-violet-500' },
  { cls: 'bg-orange-100 text-orange-800', dot: 'bg-orange-500' },
  { cls: 'bg-sky-100 text-sky-800', dot: 'bg-sky-500' },
  { cls: 'bg-teal-100 text-teal-800', dot: 'bg-teal-500' },
];
const WON_C = { cls: 'bg-emerald-100 text-emerald-800', dot: 'bg-emerald-500' };
const LOST_C = { cls: 'bg-rose-100 text-rose-700', dot: 'bg-rose-400' };
function stageBadge(stages: PortalStage[], name: string): { text: string; cls: string; dot: string } {
  const i = stages.findIndex((s) => s.name === name);
  const st = i >= 0 ? stages[i] : undefined;
  if (st?.kind === 'won') return { text: name, ...WON_C };
  if (st?.kind === 'lost') return { text: name, ...LOST_C };
  const oi = stages.filter((s) => s.kind === 'open').findIndex((s) => s.name === name);
  const pal = STAGE_PALETTE[(oi >= 0 ? oi : i >= 0 ? i : 0) % STAGE_PALETTE.length];
  return { text: name || 'New', ...pal };
}

const PRIORITIES: { key: 'Hot' | 'Warm' | 'Cold'; emoji: string; chip: string; dot: string }[] = [
  { key: 'Hot', emoji: '🔥', chip: 'bg-rose-100 text-rose-700', dot: 'bg-rose-500' },
  { key: 'Warm', emoji: '🌤️', chip: 'bg-amber-100 text-amber-800', dot: 'bg-amber-500' },
  { key: 'Cold', emoji: '❄️', chip: 'bg-sky-100 text-sky-700', dot: 'bg-sky-500' },
];
const WA_TEMPLATES = [
  { label: 'Thanks for enquiry', text: 'Hello! 🙏 Thank you for your enquiry. We will call you shortly to help you.' },
  { label: 'Share details', text: 'Hello! Here are the details you asked for:' },
  { label: 'Follow up', text: 'Hello! Just following up on your enquiry — is now a good time to talk?' },
  { label: 'Still interested?', text: 'Hello! Are you still interested? We would love to help you. Let us know. 🙂' },
];

function LeadsTab({ leads, invoices = [], business = '', stages, businessType, taf = false, leadImport = false, team = [], onStage, onAddLead, onFollowUp, onEdit, onDelete, onBulkDelete, trashed = [], onRestore, onPriority, prefillPhone, canAdd = true, canEdit = true, canDelete = false, canSeePhone = true, canChangeStage = true, canCall = true, canWhatsapp = true, canCopyNumber = true, canSeeEmail = true, canSeeSource = true, alert24 = true, tags = [], tagLabel = { one: 'Tag', many: 'Tags' }, canManageTags = false, onSetLeadTag, onAddTag, onRemoveTag }: { leads: PortalLead[]; invoices?: PortalInvoice[]; business?: string; stages: PortalStage[]; businessType?: string; taf?: boolean; leadImport?: boolean; team?: string[]; onStage: (id: string, stageName: string) => void; onAddLead: (name: string, phone: string, note: string, address?: string, details?: Record<string, string>, spoke?: boolean) => void; onFollowUp: (id: string, fu: { next: string; type: string; note: string }) => void; onEdit: (id: string, fields: { name?: string; phone?: string; company?: string; note?: string; address?: string; owner?: string; details?: Record<string, string> }) => void; onDelete?: (id: string) => void; onBulkDelete?: (ids: string[]) => void; trashed?: NonNullable<PortalSnapshot['trashed']>; onRestore?: (ids: string[]) => void; onPriority: (id: string, p: 'Hot' | 'Warm' | 'Cold' | '') => void; prefillPhone?: string; canAdd?: boolean; canEdit?: boolean; canDelete?: boolean; canSeePhone?: boolean; canChangeStage?: boolean; canCall?: boolean; canWhatsapp?: boolean; canCopyNumber?: boolean; canSeeEmail?: boolean; canSeeSource?: boolean; alert24?: boolean; tags?: PortalTag[]; tagLabel?: { one: string; many: string }; canManageTags?: boolean; onSetLeadTag?: (id: string, tagIds: string[]) => void; onAddTag?: (name: string) => Promise<PortalTag | null>; onRemoveTag?: (id: string) => void }) {
  // Mask the DISPLAYED phone for staff without "see full phone" (call/WhatsApp still work).
  const showPhone = (p?: string) => { const d = (p || '').replace(/\D/g, ''); return canSeePhone ? (p || '') : (d ? `••••••${d.slice(-2)}` : ''); };
  const isV2 = (stages || []).some((s) => !!s.id); // 5-stage model has stage ids
  // Step 4: leads stuck in "New" for more than 24h (5-stage clients, alert on).
  const newLabel = stages.find((s) => s.id === 'new')?.name;
  const stuckNew = (isV2 && alert24 && newLabel)
    ? leads.filter((l) => l.stage === newLabel && l.at && (Date.now() - Date.parse(l.at)) > 24 * 3600 * 1000)
    : [];
  const stageName = (l: PortalLead): string => l.stage || deriveStageName(l.status, stages);
  const tmpl = leadTemplate(businessType);
  const lpack = packFor(businessType);
  const [adding, setAdding] = useState(false);
  const [importOpen, setImportOpen] = useState(false); // leadImportExcelV1 mapping flow
  const [trashOpen, setTrashOpen] = useState(false); // leadTrashV1: Trash view
  const [fromCall, setFromCall] = useState(false);
  const [nm, setNm] = useState('');
  const [ph, setPh] = useState('');
  const [nt, setNt] = useState('');
  const [addr, setAddr] = useState('');
  const [addDetails, setAddDetails] = useState<Record<string, string>>({});
  const [spoke, setSpoke] = useState<boolean | null>(null); // Step 4: "Already spoke to them?"
  // When the phone app passes a call number, open the Add-Lead popup pre-filled.
  useEffect(() => {
    if (prefillPhone) { setAdding(true); setPh(prefillPhone); setFromCall(true); }
  }, [prefillPhone]);
  const closeAdd = () => { setAdding(false); setFromCall(false); setSpoke(null); };
  const submitAdd = () => {
    if (!nm.trim() && !ph.trim()) return;
    if (isV2 && spoke === null) return; // must answer "already spoke?" on the 5-stage model
    onAddLead(nm.trim(), ph.trim(), nt.trim(), addr.trim(), addDetails, spoke ?? undefined);
    setNm(''); setPh(''); setNt(''); setAddr(''); setAddDetails({}); setSpoke(null); setAdding(false); setFromCall(false);
  };
  // Edit an existing lead's details.
  const [editId, setEditId] = useState<string | null>(null);
  const [eNm, setENm] = useState('');
  const [ePh, setEPh] = useState('');
  const [eCo, setECo] = useState('');
  const [eNt, setENt] = useState('');
  const [eAddr, setEAddr] = useState('');
  const [eOwner, setEOwner] = useState('');
  const [ePr, setEPr] = useState<'Hot' | 'Warm' | 'Cold' | ''>('');
  const [eDetails, setEDetails] = useState<Record<string, string>>({});
  const openEdit = (l: PortalLead) => {
    setEditId(l.id); setENm(l.name || ''); setEPh(l.phone || ''); setECo(l.company || ''); setENt(l.note || ''); setEAddr(l.address || ''); setEOwner(l.owner || ''); setEPr(l.priority || '');
    setEDetails({ ...(l.details || {}), ...(l.email && !l.details?.email ? { email: l.email } : {}), ...(l.source && !l.details?.source && tmpl.some((f) => f.key === 'source') ? { source: l.source } : {}) });
  };

  // WhatsApp quick-reply templates.
  const [waFor, setWaFor] = useState<PortalLead | null>(null);
  const sendWa = (text: string) => {
    const d = (waFor?.phone || '').replace(/[^0-9]/g, '');
    const num = d.length === 10 ? '91' + d : d;
    window.open(`https://wa.me/${num}${text ? `?text=${encodeURIComponent(text)}` : ''}`, '_blank', 'noopener');
    setWaFor(null);
  };
  const waSheet = waFor ? (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setWaFor(null)}>
      <div className="w-full sm:max-w-md max-h-[90svh] overflow-y-auto bg-cardbg rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl" onClick={(e) => e.stopPropagation()} style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-lg font-black text-ink truncate">WhatsApp {waFor.name}</h3>
          <button type="button" onClick={() => setWaFor(null)} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold shrink-0">✕</button>
        </div>
        <div className="grid gap-2">
          {WA_TEMPLATES.map((t) => (
            <button key={t.label} type="button" onClick={() => sendWa(t.text)} className="text-left rounded-xl border-2 border-ink/10 px-3 py-2.5 hover:border-emerald-400">
              <p className="text-sm font-bold text-ink">{t.label}</p>
              <p className="text-xs text-ink/55 truncate">{t.text}</p>
            </button>
          ))}
          <button type="button" onClick={() => sendWa('')} className="mt-1 rounded-xl bg-emerald-500 text-white text-sm font-black px-4 py-3 inline-flex items-center justify-center gap-2"><WhatsAppIcon className="w-4 h-4" /> Open blank chat</button>
        </div>
      </div>
    </div>
  ) : null;

  // Read-only "see everything" view for a lead (opened by the eye icon).
  const [viewLead, setViewLead] = useState<PortalLead | null>(null);
  const detailsModal = viewLead ? (() => {
    const l = viewLead;
    const digits = (l.phone || '').replace(/[^0-9]/g, '');
    const pr = l.priority ? PRIORITIES.find((p) => p.key === l.priority) : null;
    const det = cleanDetails(l.details || {});
    const rows: [string, string][] = [];
    if (l.phone) rows.push(['Phone', showPhone(l.phone)]);
    if (l.email) rows.push(['Email', l.email]);
    if (l.address) rows.push(['Area / Address', l.address]);
    if (l.company) rows.push(['Brand / Business', l.company]);
    if (l.nextFollowUp) { const d = new Date(l.nextFollowUp); rows.push(['Next follow-up', d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + (d.getHours() ? ', ' + d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '')]); }
    // Phase 3c: show only fields that belong to the client's CURRENT business type.
    // Fields saved under a previous type stay in the data (nothing deleted) but are
    // hidden, so the lead never shows a mix of two templates; switching the type back
    // makes them appear again.
    Object.entries(det).forEach(([k, v]) => { const f = tmpl.find((ff) => ff.key === k); if (f && k !== 'source' && k !== 'email' && v) rows.push([f.label, v]); });
    return (
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setViewLead(null)}>
        <div className="w-full sm:max-w-lg max-h-[92svh] flex flex-col bg-cardbg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-ink/10 shrink-0">
            <div className="min-w-0">
              <h3 className="text-lg font-black text-ink truncate">{pr ? `${pr.emoji} ` : ''}{l.name}</h3>
              <p className="text-xs font-semibold text-ink/50 truncate">{l.source || 'Enquiry'}{l.at ? ` · ${new Date(l.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}</p>
            </div>
            <button type="button" onClick={() => setViewLead(null)} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold shrink-0">✕</button>
          </div>
          <div className="nice-scroll overflow-y-auto px-5 py-4 grid gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-brandDark/5 px-3 py-1 text-xs font-black text-ink/70">{l.status}</span>
              {(() => { const t = (l.priority || leadTemp(l)) as 'Hot' | 'Warm' | 'Cold'; const st = TEMP_STYLE[t]; return <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-black ${st.chip}`} title={l.priority ? 'You set this' : 'Suggested by Techinfigo'}>{st.emoji} {t}{l.priority ? '' : ' · likely'}</span>; })()}
              {l.owner && <span className="inline-flex items-center gap-1.5 rounded-full bg-brandDark/5 px-3 py-1 text-xs font-bold text-ink/70"><span className="grid place-items-center w-4 h-4 rounded-full bg-brandDark/10 text-[8px] font-black">{l.owner.charAt(0).toUpperCase()}</span>{l.owner}</span>}
            </div>
            <dl className="grid gap-2">
              {rows.map(([k, v]) => (
                <div key={k} className="flex gap-3">
                  <dt className="w-28 shrink-0 text-xs font-bold text-ink/40 pt-0.5">{k}</dt>
                  <dd className="text-sm font-semibold text-ink/80 break-words min-w-0">{v}</dd>
                </div>
              ))}
            </dl>
            {l.note && (<div><p className="text-[11px] font-black uppercase tracking-wide text-ink/40 mb-1">Note</p><p className="text-sm text-ink/75 rounded-xl bg-brandDark/[0.03] border border-ink/[0.06] px-3 py-2">{l.note}</p></div>)}
            {l.activity && l.activity.length > 0 && (
              <div>
                <p className="text-[11px] font-black uppercase tracking-wide text-ink/40 mb-1.5">Activity history</p>
                <ul className="grid gap-1.5">
                  {l.activity.map((a, i) => (
                    <li key={i} className="rounded-xl bg-brandDark/[0.03] border border-ink/[0.06] px-3 py-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-ink/70"><span>{a.type}</span>{a.at && <span className="rounded bg-brandDark/5 px-1.5 py-0.5 text-[10px] font-semibold text-ink/45">{timeAgo(a.at)}</span>}</div>
                      {a.note && <p className="mt-0.5 text-xs text-ink/70">{a.note}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {l.stageHistory && l.stageHistory.length > 0 && (
              <div>
                <p className="text-[11px] font-black uppercase tracking-wide text-ink/40 mb-1.5">Stage history</p>
                <ul className="grid gap-1.5">
                  {[...l.stageHistory].reverse().map((h, i) => (
                    <li key={i} className="rounded-xl bg-brandDark/[0.03] border border-ink/[0.06] px-3 py-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-ink/70">
                        <span>{h.from} → <span className="text-ink">{h.to}</span></span>
                        {h.at && <span className="rounded bg-brandDark/5 px-1.5 py-0.5 text-[10px] font-semibold text-ink/45">{timeAgo(h.at)}</span>}
                      </div>
                      <p className="mt-0.5 text-[11px] text-ink/55">by {h.by}</p>
                    </li>
                  ))}
                </ul>
                {canChangeStage && (() => {
                  const last = l.stageHistory![l.stageHistory!.length - 1];
                  const curId = stages.find((s) => s.name === l.stage)?.id;
                  if (!last || last.from === last.to || last.fromId === curId) return null;
                  return (
                    <button
                      type="button"
                      onClick={() => { const lead = l; setViewLead(null); void onStage(lead.id, last.from); }}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-cardbg border-2 border-ink/15 text-ink/70 text-xs font-bold px-3 h-9"
                    >
                      <RotateCcw className="w-3.5 h-3.5" strokeWidth={2.4} /> Restore previous stage ({last.from})
                    </button>
                  );
                })()}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1.5 px-5 py-3 border-t border-ink/10 shrink-0">
            {canCall && l.phone && <a href={`tel:${l.phone}`} onClick={() => markReached(l, 'call')} title="Call" className="grid place-items-center h-10 w-10 rounded-xl border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition"><Phone className="w-4 h-4 text-ink/80" strokeWidth={2.4} /></a>}
            {canWhatsapp && digits && <button type="button" onClick={() => { markReached(l, 'wa'); setViewLead(null); setWaFor(l); }} title="WhatsApp" className="grid place-items-center h-10 w-10 rounded-xl border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition"><WhatsAppIcon className="w-4 h-4 text-emerald-600" /></button>}
            {canSeeEmail && l.email && <a href={`mailto:${l.email}`} title="Email" className="grid place-items-center h-10 w-10 rounded-xl border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition"><Mail className="w-4 h-4 text-sky-600" strokeWidth={2.4} /></a>}
            <button type="button" onClick={() => { setViewLead(null); openFu(l); }} className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-cardbg border-2 border-ink/15 text-ink/70 text-sm font-bold px-3 h-10"><Clock className="w-4 h-4" strokeWidth={2.4} /> Follow-up{(l.activity?.length || 0) > 0 ? <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-brandDark text-white text-[10px] font-black">{l.activity!.length}</span> : null}</button>
            <button type="button" onClick={() => { setViewLead(null); openEdit(l); }} className="inline-flex items-center gap-1.5 rounded-xl bg-brandDark text-white text-sm font-bold px-3 h-10"><PenLine className="w-4 h-4" strokeWidth={2.4} /> Edit</button>
          </div>
        </div>
      </div>
    );
  })() : null;

  const submitEdit = () => {
    if (!editId) return;
    if (!canEdit) { setEditId(null); return; } // Layer 3: no edit permission.
    onEdit(editId, { name: eNm.trim(), phone: ePh.trim(), company: eCo.trim(), note: eNt.trim(), address: eAddr.trim(), owner: eOwner.trim(), details: eDetails });
    setEditId(null);
  };
  const editModal = editId ? (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setEditId(null)}>
      <div className="w-full sm:max-w-2xl max-h-[92svh] flex flex-col bg-cardbg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-ink/10 shrink-0">
          <h3 className="text-lg font-black text-ink">Edit lead</h3>
          <button type="button" onClick={() => setEditId(null)} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold">✕</button>
        </div>
        <div className="nice-scroll overflow-y-auto px-5 py-4">
          <div className="grid gap-x-4 gap-2.5 sm:grid-cols-2">
            <label className="grid gap-1 content-start"><span className="text-xs font-bold text-ink/50">Name</span>
              <input value={eNm} onChange={(e) => setENm(e.target.value)} placeholder="Name" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm font-semibold" /></label>
            <label className="grid gap-1 content-start"><span className="text-xs font-bold text-ink/50">Phone number</span>
              <input value={ePh} onChange={(e) => setEPh(e.target.value)} inputMode="tel" placeholder="Mobile number" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm font-semibold" /></label>
            <label className="grid gap-1 content-start"><span className="text-xs font-bold text-ink/50">Area / City / Address <span className="font-medium text-ink/35">(optional)</span></span>
              <input value={eAddr} onChange={(e) => setEAddr(e.target.value)} placeholder="e.g. Sanjay Place, Agra" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm font-semibold" /></label>
            <label className="grid gap-1 content-start"><span className="text-xs font-bold text-ink/50">Brand / Business <span className="font-medium text-ink/35">(optional)</span></span>
              <input value={eCo} onChange={(e) => setECo(e.target.value)} placeholder="Company or brand" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm font-semibold" /></label>
            <div className="grid gap-1 content-start">
              <span className="text-xs font-bold text-ink/50">Owner / Assigned to <span className="font-medium text-ink/35">(optional)</span></span>
              {team.length > 0
                ? <FieldPicker value={eOwner} placeholder="Unassigned" options={team} onChange={setEOwner} />
                : <input value={eOwner} onChange={(e) => setEOwner(e.target.value)} placeholder="Who is handling this lead?" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm font-semibold" />}
            </div>
            <label className="grid gap-1 content-start"><span className="text-xs font-bold text-ink/50">Note <span className="font-medium text-ink/35">(optional)</span></span>
              <input value={eNt} onChange={(e) => setENt(e.target.value)} placeholder="Any note" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" /></label>
            <div className="sm:col-span-2"><DetailsSection fields={tmpl} values={eDetails} setValues={setEDetails} startOpen={Object.values(eDetails).some((v) => (v || '').trim())} /></div>
            <div className="grid gap-1 sm:col-span-2">
              <span className="text-xs font-bold text-ink/50">Priority</span>
              <div className="flex gap-2">
                {PRIORITIES.map((p) => (
                  <button key={p.key} type="button" onClick={() => { const nv = ePr === p.key ? '' : p.key; setEPr(nv); if (editId) onPriority(editId, nv); }} className={`flex-1 rounded-xl border-2 px-2 py-2 text-sm font-bold ${ePr === p.key ? `${p.chip} border-transparent ring-2 ring-offset-1 ring-brandDark/20` : 'bg-cardbg border-ink/10 text-ink/50'}`}>{p.emoji} {p.key}</button>
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="flex gap-2 px-5 py-4 border-t border-ink/10 shrink-0" style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}>
          {canDelete && onDelete && (
            <button type="button" onClick={() => { const id = editId; if (id && window.confirm('Delete this lead permanently? This cannot be undone.')) { onDelete(id); setEditId(null); } }} title="Delete this lead" className="rounded-xl bg-rose-50 text-rose-600 ring-1 ring-rose-200 text-sm font-bold px-4 py-3">Delete</button>
          )}
          <button type="button" onClick={submitEdit} disabled={!canEdit} title={canEdit ? '' : 'You do not have permission to edit leads'} className="flex-1 rounded-xl bg-brandYellow text-ink text-sm font-black px-4 py-3 disabled:opacity-40">{canEdit ? 'Save changes' : 'View only'}</button>
          <button type="button" onClick={() => setEditId(null)} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-5 py-3">Cancel</button>
        </div>
      </div>
    </div>
  ) : null;

  // I9: "voice fill" (speech → Gemini → lead) is turned off for now. Clients type
  // the details in by hand. The code was removed here and the server route disabled.

  const addModal = adding ? (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={closeAdd}>
      <div className="w-full sm:max-w-2xl max-h-[92svh] flex flex-col bg-cardbg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-ink/10 shrink-0">
          <h3 className="text-lg font-black text-ink">{fromCall ? '📞 New lead from call' : 'Add new lead'}</h3>
          <button type="button" onClick={closeAdd} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold">✕</button>
        </div>
        <div className="nice-scroll overflow-y-auto px-5 py-4">
          <div className="grid gap-x-4 gap-2.5 sm:grid-cols-2">
            <label className="grid gap-1 content-start"><span className="text-xs font-bold text-ink/50">Name</span>
              <input value={nm} onChange={(e) => setNm(e.target.value)} placeholder="Caller's name" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm font-semibold" /></label>
            <label className="grid gap-1 content-start"><span className="text-xs font-bold text-ink/50">Phone number</span>
              <input value={ph} onChange={(e) => setPh(e.target.value)} inputMode="tel" placeholder="Mobile number" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm font-semibold" /></label>
            <label className="grid gap-1 content-start"><span className="text-xs font-bold text-ink/50">Area / City / Address <span className="font-medium text-ink/35">(optional)</span></span>
              <input value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="e.g. Kamla Nagar, Agra" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm font-semibold" /></label>
            <label className="grid gap-1 content-start"><span className="text-xs font-bold text-ink/50">Note <span className="font-medium text-ink/35">(optional)</span></span>
              <input value={nt} onChange={(e) => setNt(e.target.value)} placeholder={taf ? lpack.notePh : "e.g. wants 2BHK, budget 50L"} className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" /></label>
            <div className="sm:col-span-2"><DetailsSection fields={tmpl} values={addDetails} setValues={setAddDetails} /></div>
            {isV2 && (
              <div className="sm:col-span-2">
                <span className="text-xs font-bold text-ink/50">Already spoke to them? <span className="text-rose-500">*</span></span>
                <div className="mt-1 flex gap-2">
                  <button type="button" onClick={() => setSpoke(true)} className={`flex-1 rounded-xl border-2 px-3 py-2 text-sm font-bold transition ${spoke === true ? 'border-brandYellow bg-brandYellow/15 text-ink' : 'border-ink/10 text-ink/60'}`}>Yes — already talked</button>
                  <button type="button" onClick={() => setSpoke(false)} className={`flex-1 rounded-xl border-2 px-3 py-2 text-sm font-bold transition ${spoke === false ? 'border-brandYellow bg-brandYellow/15 text-ink' : 'border-ink/10 text-ink/60'}`}>No — not yet</button>
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="flex gap-2 px-5 py-4 border-t border-ink/10 shrink-0" style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}>
          <button type="button" onClick={submitAdd} disabled={isV2 && spoke === null} className="flex-1 rounded-xl bg-brandYellow text-ink text-sm font-black px-4 py-3 disabled:opacity-40">Save lead</button>
          <button type="button" onClick={closeAdd} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-5 py-3">Cancel</button>
        </div>
      </div>
    </div>
  ) : null;
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [view, setView] = useState<'list' | 'pipeline'>('list');
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [stageF, setStageF] = useState<Set<string>>(new Set());
  const [sourceF, setSourceF] = useState<Set<string>>(new Set());
  const [priF, setPriF] = useState<Set<string>>(new Set());
  const [tagF, setTagF] = useState<string>(''); // '' = all, '__none' = untagged, else a tag id
  const [manageTagsOpen, setManageTagsOpen] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const tagById = (id: string) => tags.find((t) => t.id === id);
  const [fromD, setFromD] = useState('');
  const [toD, setToD] = useState('');
  const [menu, setMenu] = useState<'none' | 'dates' | 'filters'>('none');
  const fileRef = useRef<HTMLInputElement>(null);
  // Follow-up / activity editor
  const [fuFor, setFuFor] = useState<string | null>(null);
  const [fuType, setFuType] = useState('Call');
  const [fuNote, setFuNote] = useState('');
  const [fuNext, setFuNext] = useState('');
  const stageIdx = (name: string) => { const i = stages.findIndex((s) => s.name === name); return i < 0 ? 99 : i; };
  // Leads with a pending follow-up float to the top, soonest first — like the CRM.
  const sorted = [...leads].sort((a, b) => {
    const ap = !!a.nextFollowUp, bp = !!b.nextFollowUp;
    if (ap && bp) return new Date(a.nextFollowUp!).getTime() - new Date(b.nextFollowUp!).getTime();
    if (ap) return -1;
    if (bp) return 1;
    return (stageIdx(stageName(a)) - stageIdx(stageName(b))) || (b.at || '').localeCompare(a.at || '');
  });
  const ql = q.trim().toLowerCase();
  const base = sorted.filter((l) => {
    const okQ = !ql || (l.name || '').toLowerCase().includes(ql) || (l.company || '').toLowerCase().includes(ql) || (l.phone || '').toLowerCase().includes(ql) || (l.source || '').toLowerCase().includes(ql) || (l.email || '').toLowerCase().includes(ql) || (l.address || '').toLowerCase().includes(ql);
    const okSrc = sourceF.size === 0 || (l.source ? sourceF.has(l.source) : false);
    const okPri = priF.size === 0 || (l.priority ? priF.has(l.priority) : false);
    const day = (l.at || '').slice(0, 10);
    const okDate = (!fromD || day >= fromD) && (!toD || day <= toD);
    const okTag = !tagF || (tagF === '__none' ? (l.interestTags || []).length === 0 : (l.interestTags || []).includes(tagF));
    return okQ && okSrc && okPri && okDate && okTag;
  });
  const searched = base; // pipeline shows all stages (filtered by search/source/date)
  const shown = stageF.size === 0 ? base : base.filter((l) => stageF.has(stageName(l)));
  // Show 20 leads per page.
  const PAGE_SIZE = 20;
  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const curPage = Math.min(Math.max(1, page), pageCount);
  const paged = shown.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE);
  const stageFKey = Array.from(stageF).sort().join(',');
  useEffect(() => { setPage(1); }, [q, stageFKey]);
  const newCount = leads.filter((l) => l.status === 'New Lead').length;
  const wonCount = leads.filter((l) => l.status === 'Closed Won').length;
  // Phase 4 / Part E §5: six lead cards (big total + small "today").
  const tKey6 = new Date().toISOString().slice(0, 10);
  const bookKey = stage3DateKey(businessType);
  const bookDateOf = (l: PortalLead) => (l.details?.[bookKey] || '').slice(0, 10);
  const visitStageLabel6 = clientStageLabel(businessType || 'general', 'interested');
  // A lead counts as a "site visit / appointment" if it is sitting in that stage
  // OR has a visit date set. This way moving a lead to the stage fills the counter.
  const inVisitStage6 = (l: PortalLead) => l.stage === visitStageLabel6 || !!bookDateOf(l);
  const newToday6 = leads.filter((l) => (l.at || '').slice(0, 10) === tKey6).length;
  const followPending6 = leads.filter((l) => !!l.nextFollowUp && l.status !== 'Closed Won' && l.status !== 'Closed Lost').length;
  const followToday6 = leads.filter((l) => (l.nextFollowUp || '').slice(0, 10) === tKey6).length;
  const apptUpcoming6 = leads.filter((l) => inVisitStage6(l) && l.status !== 'Closed Won' && l.status !== 'Closed Lost').length;
  const apptToday6 = leads.filter((l) => bookDateOf(l) === tKey6).length;
  const visitedDone6 = leads.filter((l) => l.visit?.done).length;
  const notVisited6 = leads.filter((l) => { const d = bookDateOf(l); return d && d < tKey6 && !l.visit?.done && l.status !== 'Closed Won'; }).length;
  const convRate6 = leads.length ? Math.round((wonCount / leads.length) * 100) : 0;
  const apptWord6 = businessType === 'realestate' ? 'Site Visits' : businessType === 'coaching' ? 'Demos' : 'Appointments';
  // Phase 8a: conversion funnel (cumulative, reached-or-beyond by current stage).
  const funRankById: Record<string, number> = { new: 0, contacted: 1, interested: 2, converted: 3, lost: -1 };
  const funRankOf = (l: PortalLead) => funRankById[(stages.find((s) => s.name === l.stage)?.id as string) || 'new'] ?? 0;
  const funHasIds = stages.some((s) => !!s.id);
  const funnel6 = { total: leads.length, contacted: leads.filter((l) => funRankOf(l) >= 1).length, visit: leads.filter((l) => funRankOf(l) >= 2).length, booked: leads.filter((l) => funRankOf(l) >= 3).length, lost: leads.filter((l) => (stages.find((s) => s.name === l.stage)?.id) === 'lost').length };
  const bookedLabel6 = stages.find((s) => s.id === 'converted')?.name || customerLabel(businessType, false);
  const daysAgo = (at?: string) => (at ? Math.floor((Date.now() - new Date(at).getTime()) / 86400000) : 0);
  const isSameDay = (s?: string) => {
    if (!s) return false;
    const d = new Date(s), n = new Date();
    return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  };
  const fuState = (l: PortalLead): 'today' | 'overdue' | 'upcoming' | null => {
    if (!l.nextFollowUp) return null;
    if (isSameDay(l.nextFollowUp)) return 'today';
    return new Date(l.nextFollowUp).getTime() < Date.now() ? 'overdue' : 'upcoming';
  };
  // One place for the urgency colours: overdue = red (missed!), today = amber, later = calm.
  type FuTone = { pill: string; accent: string; row: string; card: string };
  const fuTone = (fs: ReturnType<typeof fuState>): FuTone =>
    fs === 'overdue'
      ? { pill: 'bg-rose-100 text-rose-700', accent: 'border-l-rose-500', row: 'bg-rose-50/60 hover:bg-rose-50', card: 'border-rose-300' }
      : fs === 'today'
        ? { pill: 'bg-amber-100 text-amber-800', accent: 'border-l-amber-400', row: 'bg-amber-50/50 hover:bg-amber-50', card: 'border-amber-300' }
        : { pill: 'bg-brandDark/[0.06] text-ink/60', accent: 'border-l-transparent', row: 'hover:bg-brandYellow/[0.05]', card: 'border-ink/10' };
  const isOpenLead = (l: PortalLead) => l.status !== 'Closed Won' && l.status !== 'Closed Lost';
  const needsStep = (l: PortalLead) => isOpenLead(l) && !l.nextFollowUp;
  // Phase 8b: how long a lead has sat in its current stage, and whether it's going cold.
  const stageAgeDays = (l: PortalLead) => daysAgo(l.stageAt || l.at);
  const lastTouchAt = (l: PortalLead) => (l.activity && l.activity[0]?.at) ? l.activity[0].at : l.at;
  const isStale = (l: PortalLead) => isOpenLead(l) && !l.nextFollowUp && daysAgo(lastTouchAt(l)) >= 4;

  // A live "Today" badge on leads that came in today — so fresh leads stand out.
  const TodayTag = ({ at }: { at?: string }) => (!isSameDay(at) ? null : (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-black px-2 py-0.5 shrink-0 animate-pulse" title="Came in today">
      <span className="relative flex h-1.5 w-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" /></span>
      Today
    </span>
  ));

  // Convert More — "Call first": who needs contacting right now, most urgent on top.
  const callReason = (l: PortalLead): { score: number; label: string; tone: string } | null => {
    if (!isOpenLead(l)) return null;
    // Already contacted today → rest it for the day so it doesn't keep sitting on top.
    if (l.activity && l.activity[0]?.at && isSameDay(l.activity[0].at)) return null;
    const fs = fuState(l);
    if (fs === 'overdue') return { score: 1000 + daysAgo(l.nextFollowUp), label: 'Follow-up overdue', tone: 'bg-rose-100 text-rose-700' };
    if (fs === 'today') return { score: 900, label: 'Follow-up today', tone: 'bg-amber-100 text-amber-800' };
    const noAct = !l.activity || l.activity.length === 0;
    if (l.status === 'New Lead' && noAct) {
      const hrs = l.at ? Math.floor((Date.now() - new Date(l.at).getTime()) / 3600000) : 999;
      if (hrs <= 1) return { score: 950, label: 'New — call now', tone: 'bg-rose-100 text-rose-700' };
      return { score: 820 - Math.min(daysAgo(l.at) * 5, 200), label: 'New — not called yet', tone: 'bg-amber-100 text-amber-800' };
    }
    return null;
  };
  const callQueue = shown.map((l) => ({ l, r: callReason(l) })).filter((x): x is { l: PortalLead; r: NonNullable<ReturnType<typeof callReason>> } => !!x.r).sort((a, b) => b.r.score - a.r.score).slice(0, 6);
  // Hidden for now — we'll revisit how "Call these first" should work. Flip to true to restore.
  const SHOW_CALL_FIRST = false;
  // Tapping Call/WhatsApp in the "Call these first" list records the contact,
  // which moves a New lead to Contacted so it drops off the list (what the
  // client expects: "I called them, so it's handled now").
  const markReached = (l: PortalLead, kind: 'call' | 'wa') => {
    onFollowUp(l.id, { next: '', type: kind === 'call' ? 'Call' : 'WhatsApp', note: kind === 'call' ? 'Called (from call list)' : 'Messaged on WhatsApp (from call list)' });
  };

  // Convert More — weekly owner report (last 7 days), built from existing data.
  const [reportOpen, setReportOpen] = useState(false);
  const wkFrom = Date.now() - 7 * 86400000;
  const inWk = (iso?: string) => !!iso && new Date(iso).getTime() >= wkFrom;
  const wkNew = leads.filter((l) => inWk(l.at));
  const wkActs = leads.reduce((n, l) => n + (l.activity || []).filter((a) => inWk(a.at)).length, 0);
  const wkWorked = leads.filter((l) => (l.activity || []).some((a) => inWk(a.at))).length;
  const wkWon = leads.filter((l) => l.status === 'Closed Won').length;
  const wkConvRate = leads.length ? Math.round((wkWon / leads.length) * 100) : 0;
  const wkAttention = leads.filter((l) => callReason(l)).length;
  const wkMoney = invoices.filter((i) => i.paidDate && inWk(i.paidDate)).reduce((s, i) => s + (i.paid || 0), 0);
  const wkPending = invoices.reduce((s, i) => s + Math.max(0, i.due), 0);
  const wkTopSource = (() => { const m: Record<string, number> = {}; wkNew.forEach((l) => { const s = l.source || 'Other'; m[s] = (m[s] || 0) + 1; }); const e = Object.entries(m).sort((a, b) => b[1] - a[1])[0]; return e ? `${e[0]} (${e[1]})` : '—'; })();
  const wkRange = `${new Date(wkFrom).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
  const reportText = `📊 Weekly report — ${business || 'Your business'}\n${wkRange}\n\n🆕 New leads: ${wkNew.length}\n📞 Follow-ups done: ${wkActs}\n👥 Leads worked: ${wkWorked}\n⏰ Need attention now: ${wkAttention}\n✅ Converted (total): ${wkWon} (${wkConvRate}%)\n💰 Collected this week: ${inr(wkMoney)}\n🧾 Payment pending: ${inr(wkPending)}\n📍 Top source: ${wkTopSource}\n\n— powered by Techinfigo`;
  const RTile = ({ n, label, tone }: { n: React.ReactNode; label: string; tone?: 'yellow' | 'emerald' | 'rose' }) => (
    <div className={`rounded-2xl border-2 p-3 ${tone === 'yellow' ? 'bg-brandYellow/10 border-brandYellow/40' : tone === 'emerald' ? 'bg-emerald-50 border-emerald-200' : tone === 'rose' ? 'bg-rose-50 border-rose-200' : 'bg-cardbg border-ink/10'}`}>
      <p className="text-2xl font-black text-ink leading-none">{n}</p>
      <p className="mt-1 text-[11px] font-bold uppercase tracking-wide text-ink/45">{label}</p>
    </div>
  );
  const reportModal = reportOpen ? (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setReportOpen(false)}>
      <div className="w-full sm:max-w-lg max-h-[92svh] flex flex-col bg-cardbg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-ink/10 shrink-0">
          <div>
            <h3 className="text-lg font-black text-ink">📊 This week</h3>
            <p className="text-xs font-semibold text-ink/50">{wkRange}</p>
          </div>
          <button type="button" onClick={() => setReportOpen(false)} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold">✕</button>
        </div>
        <div className="nice-scroll overflow-y-auto px-5 py-4 grid gap-3">
          <div className="grid grid-cols-2 gap-2.5">
            <RTile n={wkNew.length} label="New leads" tone="yellow" />
            <RTile n={wkActs} label="Follow-ups done" />
            <RTile n={wkWorked} label="Leads worked" />
            <RTile n={wkAttention} label="Need attention now" tone={wkAttention > 0 ? 'rose' : undefined} />
            <RTile n={wkWon} label={`Converted · ${wkConvRate}%`} tone="emerald" />
            <RTile n={inr(wkMoney)} label="Collected this week" />
          </div>
          <div className="rounded-xl bg-brandDark/[0.03] border border-ink/[0.06] px-3 py-2.5 text-sm font-semibold text-ink/70">
            <span className="text-ink/45">Top source:</span> {wkTopSource}<span className="mx-1.5 text-ink/20">·</span><span className="text-ink/45">Pending payment:</span> {inr(wkPending)}
          </div>
          <p className="text-[11px] font-semibold text-ink/40">New leads, follow-ups and converted are counted from your own activity. Send this to the owner in one tap.</p>
        </div>
        <div className="flex items-center gap-2 px-5 py-3 border-t border-ink/10 shrink-0">
          <button type="button" onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(reportText)}`, '_blank', 'noopener')} className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 text-white text-sm font-black px-4 py-3"><WhatsAppIcon className="w-4 h-4" /> Send on WhatsApp</button>
        </div>
      </div>
    </div>
  ) : null;

  // Convert More — Lost-lead revival: leads gone quiet 30+ days, worth re-contacting.
  const [reviveOpen, setReviveOpen] = useState(false);
  const lastTouch = (l: PortalLead) => { const t = [l.at, ...(l.activity || []).map((a) => a.at)].filter(Boolean).map((s) => new Date(s as string).getTime()); return t.length ? Math.max(...t) : 0; };
  const reviveList = leads
    .filter((l) => {
      if (l.status === 'Closed Won') return false;
      const t = lastTouch(l); if (!t) return false;
      if (Math.floor((Date.now() - t) / 86400000) < 30) return false;
      if (l.nextFollowUp && new Date(l.nextFollowUp).getTime() > Date.now()) return false;
      return true;
    })
    .map((l) => ({ l, days: Math.floor((Date.now() - lastTouch(l)) / 86400000) }))
    .sort((a, b) => b.days - a.days);
  const reviveModal = reviveOpen ? (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setReviveOpen(false)}>
      <div className="w-full sm:max-w-lg max-h-[92svh] flex flex-col bg-cardbg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-ink/10 shrink-0">
          <div>
            <h3 className="text-lg font-black text-ink">♻️ Revive — {reviveList.length}</h3>
            <p className="text-xs font-semibold text-ink/50">Gone quiet 30+ days. One message can bring them back.</p>
          </div>
          <button type="button" onClick={() => setReviveOpen(false)} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold">✕</button>
        </div>
        <div className="nice-scroll overflow-y-auto px-5 py-4">
          {reviveList.length === 0 ? (
            <p className="text-sm font-semibold text-ink/50 text-center py-6">Nothing to revive — every lead is fresh. 🎉</p>
          ) : (
            <ul className="grid gap-1.5">
              {reviveList.map(({ l, days }) => {
                const digits = (l.phone || '').replace(/[^0-9]/g, '');
                const lost = l.status === 'Closed Lost';
                return (
                  <li key={l.id} className="flex items-center gap-2 rounded-xl bg-cardbg border border-ink/10 px-3 py-2">
                    <button type="button" onClick={() => { setReviveOpen(false); setViewLead(l); }} className="min-w-0 flex-1 text-left">
                      <p className="text-sm font-black text-ink truncate">{l.name}</p>
                      <p className="text-[11px] font-semibold text-ink/45 truncate">{l.source || 'Enquiry'}{l.phone ? ` · ${showPhone(l.phone)}` : ''}</p>
                    </button>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black ${lost ? 'bg-brandDark/5 text-ink/60' : days >= 60 ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'}`}>{lost ? 'Lost — retry' : `${days}d quiet`}</span>
                    {canCall && l.phone && <a href={`tel:${l.phone}`} title="Call" className="grid place-items-center h-8 w-8 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition shrink-0"><Phone className="w-4 h-4 text-ink/80" strokeWidth={2.4} /></a>}
                    {canWhatsapp && digits && <button type="button" onClick={() => { setReviveOpen(false); setWaFor(l); }} title="WhatsApp" className="grid place-items-center h-8 w-8 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition shrink-0"><WhatsAppIcon className="w-4 h-4 text-emerald-600" /></button>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  ) : null;

  // Convert More — Performance: team leaderboard (2+ members) or a solo scorecard.
  const [perfOpen, setPerfOpen] = useState(false);
  const isTeam = team.length >= 2;
  const memberStats = team
    .map((name) => {
      const mine = leads.filter((l) => (l.owner || '') === name);
      const won = mine.filter((l) => l.status === 'Closed Won').length;
      const acts = mine.reduce((n, l) => n + (l.activity || []).filter((a) => inWk(a.at)).length, 0);
      return { name, count: mine.length, won, acts, rate: mine.length ? Math.round((won / mine.length) * 100) : 0 };
    })
    .sort((a, b) => b.won - a.won || b.acts - a.acts || b.count - a.count);
  const wk2From = Date.now() - 14 * 86400000;
  const inPrev = (iso?: string) => { if (!iso) return false; const t = new Date(iso).getTime(); return t >= wk2From && t < wkFrom; };
  const pNewPrev = leads.filter((l) => inPrev(l.at)).length;
  const pActsPrev = leads.reduce((n, l) => n + (l.activity || []).filter((a) => inPrev(a.at)).length, 0);
  const pWorkedPrev = leads.filter((l) => (l.activity || []).some((a) => inPrev(a.at))).length;
  const PerfTile = ({ now, prev, label }: { now: number; prev: number; label: string }) => {
    const d = now - prev;
    return (
      <div className="rounded-2xl border-2 border-ink/10 bg-cardbg p-3">
        <p className="text-2xl font-black text-ink leading-none">{now}</p>
        <p className="mt-1 text-[11px] font-bold uppercase tracking-wide text-ink/45">{label}</p>
        <p className={`mt-1 text-[11px] font-black ${d > 0 ? 'text-emerald-600' : d < 0 ? 'text-rose-500' : 'text-ink/35'}`}>{d > 0 ? `▲ ${d}` : d < 0 ? `▼ ${Math.abs(d)}` : '— same'} <span className="font-semibold text-ink/35">vs last wk</span></p>
      </div>
    );
  };
  const perfModal = perfOpen ? (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setPerfOpen(false)}>
      <div className="w-full sm:max-w-lg max-h-[92svh] flex flex-col bg-cardbg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-ink/10 shrink-0">
          <div>
            <h3 className="text-lg font-black text-ink">🏆 {isTeam ? 'Team scoreboard' : 'My performance'}</h3>
            <p className="text-xs font-semibold text-ink/50">{isTeam ? "This week's activity + overall conversions" : `This week vs last week (${wkRange})`}</p>
          </div>
          <button type="button" onClick={() => setPerfOpen(false)} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold">✕</button>
        </div>
        <div className="nice-scroll overflow-y-auto px-5 py-4 grid gap-3">
          {isTeam ? (
            <ul className="grid gap-1.5">
              {memberStats.map((m, i) => (
                <li key={m.name} className="flex items-center gap-3 rounded-xl bg-cardbg border border-ink/10 px-3 py-2.5">
                  <span className="grid place-items-center h-8 w-8 rounded-full bg-brandDark/5 text-sm font-black text-ink/70 shrink-0">{i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-black text-ink truncate">{m.name}</p>
                    <p className="text-[11px] font-semibold text-ink/45">{m.count} leads · {m.rate}% won</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-black text-emerald-600">{m.won} won</p>
                    <p className="text-[11px] font-semibold text-ink/45">{m.acts} this week</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2.5">
                <PerfTile now={wkNew.length} prev={pNewPrev} label="New leads" />
                <PerfTile now={wkActs} prev={pActsPrev} label="Follow-ups" />
                <PerfTile now={wkWorked} prev={pWorkedPrev} label="Leads worked" />
              </div>
              <div className="rounded-xl bg-brandDark/[0.03] border border-ink/[0.06] px-3 py-2.5 text-sm font-semibold text-ink/70">
                <span className="text-ink/45">Converted so far:</span> {wkWon} <span className="text-ink/35">({wkConvRate}%)</span>
              </div>
              <p className="text-[11px] font-semibold text-ink/40">Beat last week. Small steps every week add up to more sales.</p>
            </>
          )}
        </div>
      </div>
    </div>
  ) : null;

  const fuLabel = (s?: string) => (s ? new Date(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + (new Date(s).getHours() ? ', ' + new Date(s).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '') : '');
  const toLocalInput = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const openFu = (l: PortalLead) => {
    setFuFor(l.id); setFuType('Call'); setFuNote(''); setFuNext(toLocalInput(l.nextFollowUp));
  };
  const saveFu = (id: string) => {
    if (!fuNote.trim() && !fuNext) { setFuFor(null); return; }
    onFollowUp(id, { next: fuNext ? new Date(fuNext).toISOString() : '', type: fuType, note: fuNote.trim() });
    setFuFor(null);
  };
  const actTypes = ['Call', 'WhatsApp', 'Other'];
  const fuOutcomes = ['Interested', 'Not now', 'No answer', 'Wrong number'];
  const sourceList = Array.from(new Set(leads.map((l) => l.source).filter(Boolean))) as string[];
  const activeFilters = stageF.size + sourceF.size + priF.size + (fromD || toD ? 1 : 0);
  const toggleStage = (s: string) => setStageF((prev) => { const n = new Set(prev); if (n.has(s)) n.delete(s); else n.add(s); return n; });
  const toggleSource = (s: string) => setSourceF((prev) => { const n = new Set(prev); if (n.has(s)) n.delete(s); else n.add(s); return n; });
  const togglePri = (s: string) => setPriF((prev) => { const n = new Set(prev); if (n.has(s)) n.delete(s); else n.add(s); return n; });
  const clearFilters = () => { setStageF(new Set()); setSourceF(new Set()); setPriF(new Set()); setFromD(''); setToD(''); };
  const exportCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Name', 'Brand', 'Phone', 'Email', 'Area / Address', 'Source', 'Owner', 'Stage', 'Next follow-up', 'Added', 'Latest note'];
    const rows = shown.map((l) => [l.name, l.company || '', l.phone || '', l.email || '', l.address || '', l.source || '', l.owner || '', stageName(l), l.nextFollowUp || '', l.at || '', (l.activity && l.activity[0]?.note) || l.note || ''].map(esc).join(','));
    const csv = [head.map(esc).join(','), ...rows].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = `leads-${new Date().toISOString().slice(0, 10)}.csv`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  };
  const importCsv = (file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const lines = String(e.target?.result || '').split(/\r?\n/).filter((x) => x.trim());
      if (!lines.length) return;
      const split = (line: string) => { const out: string[] = []; let cur = '', inq = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"') { if (inq && line[i + 1] === '"') { cur += '"'; i++; } else inq = !inq; } else if (c === ',' && !inq) { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; };
      const start = /name|phone|mobile/i.test(lines[0]) ? 1 : 0;
      let count = 0;
      for (let i = start; i < lines.length && count < 200; i++) {
        const c = split(lines[i]).map((x) => x.trim());
        const name = c[0] || '', phone = c[1] || '', note = c[2] || '';
        if (!name && !phone) continue;
        onAddLead(name, phone, note); count++;
      }
      alert(`${count} lead${count === 1 ? '' : 's'} added.\n(CSV format: Name, Phone, Note)`);
    };
    reader.readAsText(file);
  };
  // Compact stage dropdown used in the list + mobile cards.
  // Custom (not native) stage dropdown: branded trigger + a rounded menu with a
  // colour dot per stage and the current one highlighted. Fixed-positioned so it
  // is never clipped inside the table/card, and flips up near the screen bottom.
  const StageSelect = ({ l, size }: { l: PortalLead; size?: 'sm' }) => {
    const cur = stageName(l);
    const b = stageBadge(stages, cur);
    const [open, setOpen] = useState(false);
    const btnRef = useRef<HTMLButtonElement>(null);
    const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
    const place = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (!r) return;
      const w = Math.max(r.width, 196);
      // The trigger is right-aligned in the card, so align the menu's right edge to
      // the trigger's right edge (open leftward) and keep it inside the screen.
      const left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
      const estH = stages.length * 42 + 14;
      let top = r.bottom + 6;
      if (top + estH > window.innerHeight - 8) top = Math.max(8, r.top - 6 - estH);
      setPos({ top, left, width: w });
    };
    useEffect(() => {
      if (!open) return;
      place();
      const close = () => setOpen(false);
      window.addEventListener('scroll', close, true);
      window.addEventListener('resize', close);
      return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);
    return (
      <>
        <button
          ref={btnRef}
          type="button"
          onClick={() => setOpen((o) => !o)}
          className={`inline-flex items-center gap-1 cursor-pointer rounded-full border-2 border-transparent font-bold ${b.cls} ${size === 'sm' ? 'text-[11px] px-2.5 py-1' : 'text-xs px-3 py-1.5'}`}
        >
          <span className="truncate max-w-[130px]">{cur}</span>
          <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} strokeWidth={2.6} />
        </button>
        {open && pos && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <div className="fixed z-50 rounded-2xl bg-cardbg border-2 border-ink/10 shadow-3xl p-1.5 grid gap-0.5" style={{ top: pos.top, left: pos.left, width: pos.width }}>
              {stages.map((s) => {
                const sb = stageBadge(stages, s.name);
                const active = s.name === cur;
                return (
                  <button
                    key={s.name}
                    type="button"
                    onClick={() => { onStage(l.id, s.name); setOpen(false); }}
                    className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-bold text-left transition ${active ? 'bg-brandDark text-white' : 'text-ink/75 hover:bg-brandDark/[0.06]'}`}
                  >
                    <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${sb.dot}`} />
                    <span className="flex-1 truncate">{s.name}</span>
                    {active && <Check className="w-4 h-4 shrink-0" strokeWidth={2.8} />}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </>
    );
  };

  // Follow-up popup: log what happened + set a custom reminder, and see the history.
  const fuModal = (() => {
    if (!fuFor) return null;
    const l = leads.find((x) => x.id === fuFor);
    if (!l) return null;
    const digits = (l.phone || '').replace(/[^0-9]/g, '');
    const history = l.activity || [];
    const lastAt = history[0]?.at;
    return (
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setFuFor(null)}>
        <div className="w-full sm:max-w-lg max-h-[92svh] flex flex-col bg-cardbg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
          {/* Header: who + quick contact */}
          <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-ink/10 shrink-0">
            <div className="min-w-0">
              <h3 className="text-lg font-black text-ink truncate">{l.name}</h3>
              <p className="text-xs font-semibold text-ink/50 truncate">{l.phone || 'No phone'}{history.length ? ` · ${history.length} follow-up${history.length > 1 ? 's' : ''} done` : ''}</p>
              {lastAt && <p className="text-[11px] font-bold text-ink/40 truncate">Last: {new Date(lastAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</p>}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {canCall && l.phone && <a href={`tel:${l.phone}`} title="Call" className="grid place-items-center h-9 w-9 rounded-xl border border-ink/10 bg-brandDark/[0.05]"><Phone className="w-4 h-4 text-ink/80" strokeWidth={2.4} /></a>}
              {canWhatsapp && digits && <button type="button" onClick={() => setWaFor(l)} title="WhatsApp" className="grid place-items-center h-9 w-9 rounded-xl border border-ink/10 bg-brandDark/[0.05]"><WhatsAppIcon className="w-4 h-4 text-emerald-600" /></button>}
              <button type="button" onClick={() => setFuFor(null)} aria-label="Close" className="w-9 h-9 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold">✕</button>
            </div>
          </div>
          {/* Body */}
          <div className="nice-scroll overflow-y-auto px-5 py-4 grid gap-4">
            <div>
              <p className="text-[11px] font-black uppercase tracking-wide text-ink/40 mb-1.5">What did you do?</p>
              <div className="flex flex-wrap gap-1.5">
                {actTypes.map((t) => (
                  <button key={t} type="button" onClick={() => setFuType(t)} className={`rounded-full px-4 py-1.5 text-sm font-bold border-2 transition ${fuType === t ? 'bg-brandDark text-white border-ink' : 'bg-cardbg text-ink/60 border-ink/10'}`}>{t}</button>
                ))}
              </div>
            </div>
            <div>
              <p className="text-[11px] font-black uppercase tracking-wide text-ink/40 mb-1.5">What was discussed? (conversation)</p>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {fuOutcomes.map((o) => (
                  <button key={o} type="button" onClick={() => setFuNote((n) => n.trim() ? `${n} · ${o}` : o)} className="rounded-full px-3 py-1 text-xs font-bold border-2 transition bg-brandYellow/10 border-brandYellow/40 text-ink/70 hover:bg-brandYellow/25">{o}</button>
                ))}
              </div>
              <textarea value={fuNote} onChange={(e) => setFuNote(e.target.value)} rows={3} placeholder="Write what the customer said and what you talked about, e.g. 'Called — wants price for 2 units, will decide by Monday, asked for GST bill'" className="w-full rounded-lg border-2 border-ink/10 px-3 py-2.5 text-sm resize-y" />
            </div>
            <div>
              <p className="text-[11px] font-black uppercase tracking-wide text-ink/40 mb-1.5">Remind me on (pick date &amp; time)</p>
              <input type="datetime-local" value={fuNext} onChange={(e) => setFuNext(e.target.value)} className="w-full rounded-lg border-2 border-ink/10 px-3 py-2.5 text-sm font-semibold" />
              {fuNext && <button type="button" onClick={() => setFuNext('')} className="mt-1 text-xs font-bold text-ink/40">Clear reminder</button>}
            </div>
            {history.length > 0 && (
              <div>
                <p className="text-[11px] font-black uppercase tracking-wide text-ink/40 mb-1.5">Follow-up history ({history.length})</p>
                <ul className="grid gap-1.5">
                  {history.map((a, i) => (
                    <li key={i} className="rounded-xl bg-brandDark/[0.03] border border-ink/[0.06] px-3 py-2">
                      <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-bold text-ink/70">
                        <span className="rounded-full bg-brandDark/10 px-2 py-0.5">{a.type}</span>
                        {a.at && <span className="text-ink/80">{new Date(a.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>}
                        {a.by ? <span className="rounded bg-emerald-50 text-emerald-700 px-1.5 py-0.5 text-[10px] font-bold">by {a.by}</span> : null}
                      </div>
                      {a.note && <p className="mt-1 text-xs text-ink/70">{a.note}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {/* Footer */}
          <div className="flex items-center gap-2 px-5 py-3 border-t border-ink/10 shrink-0">
            <button type="button" onClick={() => setFuFor(null)} className="rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold px-4 h-11">Cancel</button>
            <button type="button" onClick={() => saveFu(l.id)} className="ml-auto flex-1 rounded-xl bg-brandYellow text-ink text-sm font-black px-4 h-11">Save follow-up</button>
          </div>
        </div>
      </div>
    );
  })();

  if (leads.length === 0) {
    return (
      <div className="grid grid-cols-1 gap-4">
        <div className="rounded-3xl bg-cardbg border-2 border-ink/10 p-8 text-center">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-brandDark/5 grid place-items-center text-ink/40"><Target className="w-8 h-8" strokeWidth={2} /></div>
          <p className="mt-3 text-lg font-black">No leads yet</p>
          <p className="mt-1 font-semibold text-ink/60">As soon as an enquiry comes from your ads or website, it shows here. Or add one yourself:</p>
        </div>
        {canAdd && <button type="button" onClick={() => setAdding(true)} className="w-full inline-flex items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-ink/20 text-ink/70 font-bold py-3 hover:bg-brandDark/5"><Plus className="w-4 h-4" strokeWidth={2.6} /> Add a lead (walk-in / phone call)</button>}
        {addModal}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4">
      {/* Toolbar: search · date range · filters · view toggle · import · export · add — like the CRM */}
      <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importCsv(f); if (e.target) e.target.value = ''; }} />
      {/* leadImportExcelV1: Excel/CSV importer with column mapping (opens when flag ON). */}
      <LeadImportModal open={importOpen} onClose={() => setImportOpen(false)} existingLeads={leads} />
      {trashOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setTrashOpen(false)}>
          <div className="w-full sm:max-w-lg max-h-[85svh] flex flex-col bg-cardbg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-ink/10 shrink-0">
              <div>
                <h3 className="text-lg font-black text-ink flex items-center gap-2"><Trash2 className="w-5 h-5" /> Trash</h3>
                <p className="text-[11px] font-semibold text-ink/50">Deleted leads stay here, recoverable. Only Techinfigo can remove them for good.</p>
              </div>
              <button type="button" onClick={() => setTrashOpen(false)} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold">✕</button>
            </div>
            <div className="nice-scroll overflow-y-auto px-4 py-3">
              {trashed.length === 0 ? (
                <p className="text-sm text-ink/50 py-8 text-center">Trash is empty.</p>
              ) : (
                <ul className="grid gap-2">
                  {trashed.map((t) => (
                    <li key={t.id} className="flex items-center gap-3 rounded-xl bg-brandDark/[0.03] border border-ink/10 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-black text-ink truncate">{t.name || 'Lead'}</p>
                        <p className="text-[11px] font-semibold text-ink/45 truncate">{t.source || 'Lead'}{t.phone ? ` · ${showPhone(t.phone)}` : ''}</p>
                      </div>
                      <button type="button" onClick={() => onRestore && onRestore([t.id])} className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-brandYellow text-ink text-xs font-black px-3 py-1.5"><RotateCcw className="w-3.5 h-3.5" strokeWidth={2.6} /> Restore</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Manage tags — add your own properties / services / courses (admin only). */}
      {manageTagsOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setManageTagsOpen(false)}>
          <div className="w-full sm:max-w-md max-h-[85svh] flex flex-col bg-cardbg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-ink/10 shrink-0">
              <div>
                <h3 className="text-lg font-black text-ink">{tagLabel.many}</h3>
                <p className="text-[11px] font-semibold text-ink/50">Add your own {tagLabel.many.toLowerCase()} so you can tag and filter leads by them.</p>
              </div>
              <button type="button" onClick={() => setManageTagsOpen(false)} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold">✕</button>
            </div>
            <div className="px-4 py-3 border-b border-ink/10 flex gap-2">
              <input value={newTagName} onChange={(e) => setNewTagName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const n = newTagName.trim(); if (n && onAddTag) { onAddTag(n); setNewTagName(''); } } }} placeholder={`Add a ${tagLabel.one.toLowerCase()}…`} className="flex-1 rounded-xl bg-brandDark/[0.04] border border-ink/15 px-3 py-2 text-sm font-semibold outline-none focus:border-brandYellow" />
              <button type="button" onClick={() => { const n = newTagName.trim(); if (n && onAddTag) { onAddTag(n); setNewTagName(''); } }} className="shrink-0 rounded-xl bg-brandYellow text-ink text-sm font-black px-4">Add</button>
            </div>
            <div className="nice-scroll overflow-y-auto px-4 py-3">
              {tags.length === 0 ? (
                <p className="text-sm text-ink/50 py-6 text-center">No {tagLabel.many.toLowerCase()} yet. Add your first above.</p>
              ) : (
                <ul className="grid gap-2">
                  {tags.map((t) => (
                    <li key={t.id} className="flex items-center gap-3 rounded-xl bg-brandDark/[0.03] border border-ink/10 px-3 py-2">
                      <span className="w-3 h-3 rounded-full shrink-0" style={{ background: t.color || '#fcb632' }} />
                      <span className="text-sm font-bold text-ink flex-1 truncate">{t.name}</span>
                      <button type="button" onClick={() => onRemoveTag && onRemoveTag(t.id)} className="shrink-0 text-xs font-bold text-rose-600 px-2 py-1 rounded-lg hover:bg-rose-50">Remove</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ink/40" strokeWidth={2.4} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, brand, phone, email…" className="w-full rounded-2xl bg-cardbg border-2 border-ink/10 pl-10 pr-4 py-2.5 text-sm font-semibold outline-none focus:border-brandYellow transition" />
        </div>
        {/* Filters (date range + stage + source), one well-structured panel */}
        <div className="relative">
          <button type="button" onClick={() => setMenu((m) => (m === 'filters' ? 'none' : 'filters'))} className={`inline-flex items-center gap-1.5 rounded-2xl bg-cardbg border-2 px-3.5 py-2.5 text-sm font-bold transition ${activeFilters > 0 ? 'border-brandYellow text-ink' : 'border-ink/10 text-ink/70'}`}><SlidersHorizontal className="w-4 h-4" strokeWidth={2.2} /> Filters{activeFilters > 0 ? ` (${activeFilters})` : ''}</button>
          {menu === 'filters' && (
            <>
              <div className="fixed inset-0 z-30 bg-black/30 sm:hidden" onClick={() => setMenu('none')} />
              <div className="fixed inset-x-0 bottom-0 z-40 sm:absolute sm:inset-x-auto sm:right-0 sm:bottom-auto sm:mt-2 w-full sm:w-80 rounded-t-3xl sm:rounded-2xl bg-cardbg border-2 border-ink/10 shadow-3xl p-4 grid gap-4 max-h-[80vh] overflow-y-auto" style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}>
                <div className="flex items-center justify-between">
                  <p className="text-base font-black text-ink">Filters</p>
                  <button type="button" onClick={() => setMenu('none')} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold sm:hidden">✕</button>
                </div>
                <div>
                  <p className="text-[11px] font-black uppercase tracking-wider text-ink/45 mb-1.5">Date range</p>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-xs font-bold text-ink/55">From<input type="date" value={fromD} onChange={(e) => setFromD(e.target.value)} className="mt-1 w-full rounded-lg border-2 border-ink/10 px-2 py-2 text-sm font-semibold" /></label>
                    <label className="text-xs font-bold text-ink/55">To<input type="date" value={toD} onChange={(e) => setToD(e.target.value)} className="mt-1 w-full rounded-lg border-2 border-ink/10 px-2 py-2 text-sm font-semibold" /></label>
                  </div>
                </div>
                <div>
                  <p className="text-[11px] font-black uppercase tracking-wider text-ink/45 mb-1.5">Priority</p>
                  <div className="flex gap-2">
                    {PRIORITIES.map((p) => (
                      <button key={p.key} type="button" onClick={() => togglePri(p.key)} className={`flex-1 rounded-xl border-2 px-2 py-2 text-sm font-bold ${priF.has(p.key) ? `${p.chip} border-transparent` : 'bg-cardbg border-ink/10 text-ink/50'}`}>{p.emoji} {p.key}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-[11px] font-black uppercase tracking-wider text-ink/45 mb-1.5">Stage</p>
                  <div className="grid gap-1.5">
                    {stages.map((s) => (
                      <label key={s.name} className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                        <input type="checkbox" checked={stageF.has(s.name)} onChange={() => toggleStage(s.name)} className="accent-brandDark w-4 h-4" /> {s.name}
                        <span className="ml-auto text-ink/40">{leads.filter((l) => stageName(l) === s.name).length}</span>
                      </label>
                    ))}
                  </div>
                </div>
                {sourceList.length > 0 && (
                  <div>
                    <p className="text-[11px] font-black uppercase tracking-wider text-ink/45 mb-1.5">Source</p>
                    <div className="grid gap-1.5 max-h-40 overflow-y-auto">
                      {sourceList.map((s) => (
                        <label key={s} className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                          <input type="checkbox" checked={sourceF.has(s)} onChange={() => toggleSource(s)} className="accent-brandDark w-4 h-4" /> <span className="truncate">{s}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex gap-2 pt-1">
                  <button type="button" onClick={clearFilters} className="flex-1 rounded-xl bg-brandDark/5 text-ink/60 text-sm font-bold py-2.5">Clear all</button>
                  <button type="button" onClick={() => setMenu('none')} className="flex-1 rounded-xl bg-brandDark text-white text-sm font-bold py-2.5">Show results</button>
                </div>
              </div>
            </>
          )}
        </div>
        {/* List / Pipeline */}
        <div className="flex items-center rounded-2xl bg-cardbg border-2 border-ink/10 p-1">
          <button type="button" onClick={() => setView('list')} className={`rounded-xl px-3 py-1.5 text-sm font-bold transition ${view === 'list' ? 'bg-brandDark text-white' : 'text-ink/55'}`}>List</button>
          <button type="button" onClick={() => setView('pipeline')} className={`rounded-xl px-3 py-1.5 text-sm font-bold transition ${view === 'pipeline' ? 'bg-brandDark text-white' : 'text-ink/55'}`}>Pipeline</button>
        </div>
        {/* Revive quiet leads */}
        {reviveList.length > 0 && (
          <button type="button" onClick={() => setReviveOpen(true)} title="Revive quiet leads" className="inline-flex items-center gap-1.5 rounded-2xl bg-cardbg border-2 border-ink/10 text-ink/70 font-bold px-3 sm:px-3.5 py-2.5 text-sm"><RotateCcw className="w-4 h-4" strokeWidth={2.2} /><span className="hidden sm:inline">Revive</span><span className="grid place-items-center min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-black">{reviveList.length}</span></button>
        )}
        {/* Performance: team scoreboard or solo scorecard */}
        <button type="button" onClick={() => setPerfOpen(true)} title={isTeam ? 'Team scoreboard' : 'My performance'} className="inline-flex items-center gap-1.5 rounded-2xl bg-cardbg border-2 border-ink/10 text-ink/70 font-bold px-3 sm:px-3.5 py-2.5 text-sm"><Trophy className="w-4 h-4" strokeWidth={2.2} /><span className="hidden sm:inline">{isTeam ? 'Team' : 'My score'}</span></button>
        {/* This week report */}
        <button type="button" onClick={() => setReportOpen(true)} title="This week's report" className="inline-flex items-center gap-1.5 rounded-2xl bg-cardbg border-2 border-ink/10 text-ink/70 font-bold px-3 sm:px-3.5 py-2.5 text-sm"><BarChart3 className="w-4 h-4" strokeWidth={2.2} /><span className="hidden sm:inline">This week</span></button>
        {/* Import / Export */}
        <button type="button" onClick={() => { if (leadImport) setImportOpen(true); else fileRef.current?.click(); }} title="Import leads from Excel / CSV" className="hidden sm:inline-flex items-center gap-1.5 rounded-2xl bg-cardbg border-2 border-ink/10 text-ink/70 font-bold px-3.5 py-2.5 text-sm"><Upload className="w-4 h-4" strokeWidth={2.2} /> Import</button>
        <button type="button" onClick={exportCsv} title="Export leads to CSV" className="hidden sm:inline-flex items-center gap-1.5 rounded-2xl bg-cardbg border-2 border-ink/10 text-ink/70 font-bold px-3.5 py-2.5 text-sm"><Download className="w-4 h-4" strokeWidth={2.2} /> Export</button>
        {/* Bulk delete → Trash (all shown, after filters/search). */}
        {canDelete && onBulkDelete && shown.length > 0 && (
          <button type="button" onClick={() => { const ids = shown.map((l) => l.id); if (window.confirm(`Move ${ids.length} shown lead${ids.length > 1 ? 's' : ''} to Trash?\n\nTip: filter/search first to pick only the ones you want. They stay recoverable in Trash.`)) onBulkDelete(ids); }} title="Move all shown leads to Trash" className="inline-flex items-center gap-1.5 rounded-2xl bg-rose-50 text-rose-600 ring-2 ring-rose-200 font-bold px-3 sm:px-3.5 py-2.5 text-sm"><Trash2 className="w-4 h-4" strokeWidth={2.2} /><span className="hidden sm:inline">Delete {shown.length}</span></button>
        )}
        {/* Trash view */}
        {canDelete && onRestore && trashed.length > 0 && (
          <button type="button" onClick={() => setTrashOpen(true)} title="Trash" className="inline-flex items-center gap-1.5 rounded-2xl bg-cardbg border-2 border-ink/10 text-ink/70 font-bold px-3 sm:px-3.5 py-2.5 text-sm"><Trash2 className="w-4 h-4" strokeWidth={2.2} /><span className="hidden sm:inline">Trash</span> <span className="grid place-items-center min-w-[18px] h-[18px] px-1 rounded-full bg-ink/60 text-white text-[10px] font-black">{trashed.length}</span></button>
        )}
        {/* Add */}
        {canAdd && <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 rounded-2xl bg-brandYellow text-ink font-black px-4 py-2.5 text-sm shadow-glow"><Plus className="w-4 h-4" strokeWidth={2.6} /> Add New Lead</button>}
      </div>
      {/* Step 4: 24-hour not-contacted alert */}
      {stuckNew.length > 0 && (
        <div className="mb-3 flex items-center gap-2 rounded-2xl border-2 border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-bold text-amber-800">
          <Clock className="w-4 h-4 shrink-0" strokeWidth={2.4} />
          {stuckNew.length} lead{stuckNew.length > 1 ? 's' : ''} not contacted yet (over 24 hours).
        </div>
      )}
      {addModal}
      {editModal}
      {waSheet}
      {detailsModal}
      {fuModal}
      {reportModal}
      {reviveModal}
      {perfModal}
      {/* KPI strip */}
      <div className="flex gap-2.5 overflow-x-auto pb-1 snap-x lg:grid lg:grid-cols-6 lg:gap-3 lg:overflow-visible">
        <KpiCard n={leads.length} label="Total leads" sub={newToday6 > 0 ? `+${newToday6} today` : undefined} />
        <KpiCard n={newCount} label="Call pending" tone="yellow" sub="not contacted" />
        <KpiCard n={followPending6} label="Follow-ups" sub={followToday6 > 0 ? `${followToday6} today` : undefined} />
        <KpiCard n={apptUpcoming6} label={apptWord6} sub={visitedDone6 > 0 ? `${visitedDone6} visited` : notVisited6 > 0 ? `${notVisited6} not visited` : (apptToday6 > 0 ? `${apptToday6} today` : undefined)} />
        <KpiCard n={wonCount} label={customerLabel(businessType)} tone="emerald" sub="converted" />
        <KpiCard n={`${convRate6}%`} label="Conversion rate" />
      </div>
      {activeFilters > 0 && (
        <div className="flex items-center gap-2 text-xs font-bold text-ink/50">
          <span>Showing {shown.length} of {leads.length}</span>
          <button type="button" onClick={clearFilters} className="rounded-full bg-brandDark/5 px-2.5 py-1 hover:bg-brandDark/10">Clear filters ✕</button>
        </div>
      )}

      {/* Tag filter bar — filter leads by property / service / course. */}
      {(tags.length > 0 || canManageTags) && (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-extrabold uppercase tracking-wide text-ink/40 mr-0.5">{tagLabel.many}</span>
          <button type="button" onClick={() => setTagF('')} className={`rounded-full px-3 py-1 text-xs font-bold ${tagF === '' ? 'bg-brandDark text-white' : 'bg-brandDark/5 text-ink/60'}`}>All</button>
          {tags.map((t) => (
            <button key={t.id} type="button" onClick={() => setTagF((c) => (c === t.id ? '' : t.id))} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${tagF === t.id ? 'text-white' : 'text-ink/70'}`} style={tagF === t.id ? { background: t.color || '#fcb632' } : { background: (t.color || '#fcb632') + '22' }}>
              <span className="w-2 h-2 rounded-full" style={{ background: t.color || '#fcb632' }} />{t.name}
            </button>
          ))}
          {tags.some((t) => true) && <button type="button" onClick={() => setTagF((c) => (c === '__none' ? '' : '__none'))} className={`rounded-full px-3 py-1 text-xs font-bold ${tagF === '__none' ? 'bg-brandDark text-white' : 'bg-brandDark/5 text-ink/50'}`}>Untagged</button>}
          {canManageTags && <button type="button" onClick={() => setManageTagsOpen(true)} className="rounded-full px-3 py-1 text-xs font-bold bg-brandYellow/15 text-ink/70 ring-1 ring-brandYellow/40">＋ Manage</button>}
        </div>
      )}

      {view === 'list' && (
      <>
      {SHOW_CALL_FIRST && callQueue.length > 0 && (
        <div className="rounded-2xl border-2 border-brandYellow/40 bg-brandYellow/[0.07] p-3 sm:p-4">
          <div className="flex items-center gap-2.5 mb-2.5">
            <span className="grid place-items-center h-8 w-8 rounded-xl bg-brandYellow text-ink shrink-0"><Phone className="w-4 h-4" strokeWidth={2.6} /></span>
            <div className="min-w-0">
              <p className="text-sm font-black text-ink leading-tight">Call these first — {callQueue.length}</p>
              <p className="text-[11px] font-semibold text-ink/55">Most urgent on top. Tap Call or WhatsApp — once you contact them, they leave this list.</p>
            </div>
          </div>
          <ul className="grid gap-1.5">
            {callQueue.map(({ l, r }) => {
              const digits = (l.phone || '').replace(/[^0-9]/g, '');
              return (
                <li key={l.id} className="flex items-center gap-2 rounded-xl bg-cardbg border border-ink/10 px-3 py-2">
                  <button type="button" onClick={() => setViewLead(l)} className="min-w-0 flex-1 text-left">
                    <p className="text-sm font-black text-ink truncate">{l.name}</p>
                    <p className="text-[11px] font-semibold text-ink/45 truncate">{l.source || 'Enquiry'}{l.phone ? ` · ${showPhone(l.phone)}` : ''}</p>
                  </button>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black ${r.tone}`}>{r.label}</span>
                  {canCall && l.phone && <a href={`tel:${l.phone}`} onClick={() => markReached(l, 'call')} title="Call" className="grid place-items-center h-8 w-8 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition shrink-0"><Phone className="w-4 h-4 text-ink/80" strokeWidth={2.4} /></a>}
                  {canWhatsapp && digits && <button type="button" onClick={() => { markReached(l, 'wa'); setWaFor(l); }} title="WhatsApp" className="grid place-items-center h-8 w-8 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition shrink-0"><WhatsAppIcon className="w-4 h-4 text-emerald-600" /></button>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <ul className="md:hidden grid gap-3">
        {paged.map((l) => {
          const digits = (l.phone || '').replace(/[^0-9]/g, '');
          const fs = fuState(l);
          const last = l.activity && l.activity[0];
          return (
            <li key={l.id} className={`rounded-2xl bg-cardbg border-2 p-3 ${fuTone(fs).card}`}>
              <div className="flex items-start gap-2.5">
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => openEdit(l)} className="font-black text-[15px] leading-tight truncate text-left max-w-full">{l.priority ? `${PRIORITIES.find((p) => p.key === l.priority)?.emoji} ` : ''}{l.name}</button>
                  <p className="text-[11px] font-semibold text-ink/45 truncate">{l.company ? `${l.company} · ` : ''}{l.source || 'Enquiry'}{l.at ? ` · ${new Date(l.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}</p>
                  <div className="mt-1 empty:hidden"><TodayTag at={l.at} /></div>
                  {l.address && <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-ink/55 truncate max-w-full"><MapPin className="w-3 h-3 shrink-0 text-ink/40" strokeWidth={2.4} /> <span className="truncate">{l.address}</span></p>}
                  {leadDetailSummary(l.details, businessType) && <p className="mt-0.5 text-[11px] font-bold text-ink/70 truncate">{leadDetailSummary(l.details, businessType)}</p>}
                  {l.owner && <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-ink/55"><span className="grid place-items-center w-4 h-4 rounded-full bg-brandDark/10 text-[8px] font-black text-ink/60">{l.owner.charAt(0).toUpperCase()}</span> {l.owner}</p>}
                  {tags.length > 0 && (
                    <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                      {(l.interestTags || []).map((id) => { const t = tagById(id); return t ? <span key={id} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black text-ink/80" style={{ background: (t.color || '#fcb632') + '26' }}><span className="w-1.5 h-1.5 rounded-full" style={{ background: t.color || '#fcb632' }} />{t.name}</span> : null; })}
                      {canEdit && onSetLeadTag && (
                        <select value={(l.interestTags || [])[0] || ''} onChange={(e) => onSetLeadTag(l.id, e.target.value ? [e.target.value] : [])} className="text-[10px] font-bold rounded-md border border-ink/15 bg-cardbg text-ink/55 px-1.5 py-0.5">
                          <option value="">{(l.interestTags || []).length ? '— remove —' : `+ ${tagLabel.one}`}</option>
                          {tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1">
                  <StageSelect l={l} size="sm" />
                  {isOpenLead(l) && stageAgeDays(l) >= 1 && <span className="text-[10px] font-semibold text-ink/35">{stageAgeDays(l)}d in stage</span>}
                  {l.visit?.done && <span className="flex w-fit items-center gap-1 rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 text-[10px] font-black">✓ Visited</span>}
                  {l.visit?.status === 'noshow' && <span className="flex w-fit items-center gap-1 rounded-full bg-rose-100 text-rose-700 px-2 py-0.5 text-[10px] font-black">✗ No show</span>}
                </div>
              </div>

              {fs ? (
                <button type="button" onClick={() => openFu(l)} className={`mt-1.5 inline-flex items-center gap-1 rounded-md text-[11px] font-bold px-2 py-0.5 ${fuTone(fs).pill}`}><Clock className="w-3 h-3" strokeWidth={2.4} /> {fs === 'today' ? 'Follow-up today' : fs === 'overdue' ? 'Follow-up overdue' : `Next: ${fuLabel(l.nextFollowUp)}`}</button>
              ) : l.status === 'New Lead' && daysAgo(l.at) >= 1 ? (
                <span className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-rose-100 text-rose-800 text-[11px] font-bold px-2 py-0.5"><Clock className="w-3 h-3" strokeWidth={2.4} /> Call today</span>
              ) : isStale(l) ? (
                <button type="button" onClick={() => openFu(l)} className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-rose-100 text-rose-800 ring-1 ring-rose-300 text-[11px] font-bold px-2 py-0.5"><Clock className="w-3 h-3" strokeWidth={2.4} /> Quiet {daysAgo(lastTouchAt(l))}d — follow up</button>
              ) : needsStep(l) ? (
                <button type="button" onClick={() => openFu(l)} className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-amber-100 text-amber-800 ring-1 ring-amber-300 text-[11px] font-bold px-2 py-0.5"><Clock className="w-3 h-3" strokeWidth={2.4} /> Set next step</button>
              ) : null}

              {(last || l.note) && <p className="mt-1.5 text-xs text-ink/65 truncate">{last ? <><span className="font-bold">{last.type}:</span> {last.note}</> : l.note}</p>}

              <div className="mt-2.5 flex items-center gap-1.5">
                {canCall && l.phone && <a href={`tel:${l.phone}`} aria-label="Call" className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition"><Phone className="w-4 h-4 text-ink/80" strokeWidth={2.4} /></a>}
                {canWhatsapp && digits && <button type="button" onClick={() => setWaFor(l)} aria-label="WhatsApp" className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition"><WhatsAppIcon className="w-4 h-4 text-emerald-600" /></button>}
                {canSeeEmail && l.email && <a href={`mailto:${l.email}`} aria-label="Email" className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition"><Mail className="w-4 h-4 text-sky-600" strokeWidth={2.4} /></a>}
                <button type="button" onClick={() => setViewLead(l)} aria-label="View details" className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition"><Eye className="w-4 h-4 text-ink/70" strokeWidth={2.4} /></button>
                <button type="button" onClick={() => openEdit(l)} aria-label="Edit lead" className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition"><PenLine className="w-4 h-4 text-violet-600" strokeWidth={2.4} /></button>
                <button type="button" onClick={() => openFu(l)} className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-cardbg border-2 border-ink/15 text-ink/70 text-xs font-bold px-3 h-9"><Clock className="w-3.5 h-3.5" strokeWidth={2.4} /> Follow-up{(l.activity?.length || 0) > 0 ? <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-brandDark text-white text-[10px] font-black">{l.activity!.length}</span> : null}</button>
              </div>
            </li>
          );
        })}
      </ul>

      {/* Desktop: CRM-style table */}
      <div className="hidden md:block overflow-x-auto rounded-2xl border-2 border-ink/10 bg-cardbg shadow-card">
        <table className="w-full min-w-[1040px]">
          <thead className="bg-brandDark/[0.03] border-b-2 border-ink/10">
            <tr className="text-left text-[11px] font-black uppercase tracking-wider text-ink/45">
              <th className="px-4 py-3">Name &amp; Brand</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Latest activity</th>
              <th className="px-4 py-3">Next follow-up</th>
              <th className="px-4 py-3">Source</th>
              <th className="px-4 py-3">Owner</th>
              <th className="px-4 py-3 text-right min-w-[210px]">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-brandDark/5">
            {paged.map((l) => {
              const digits = (l.phone || '').replace(/[^0-9]/g, '');
              const wa = digits.length === 10 ? '91' + digits : digits;
              const fs = fuState(l);
              const last = l.activity && l.activity[0];
              const ActIcon = last?.type === 'Call' ? Phone : last?.type === 'WhatsApp' ? MessageCircle : last?.type === 'Email' ? Mail : PenLine;
              const tone = fuTone(fs);
              const accent = `border-l-[3px] ${tone.accent}`;
              const rowBg = tone.row;
              return (
                <React.Fragment key={l.id}>
                  <tr className={`${rowBg} transition-colors align-top`}>
                    {/* Name & Brand */}
                    <td className={`px-4 py-3 ${accent}`}>
                      <button type="button" onClick={() => openEdit(l)} title="Edit lead" className="font-black text-sm text-ink text-left hover:underline decoration-dotted underline-offset-2">{l.priority ? `${PRIORITIES.find((p) => p.key === l.priority)?.emoji} ` : ''}{l.name}</button>
                      {l.company && <p className="text-xs font-semibold text-ink/60">{l.company}</p>}
                      {l.phone && <p className="text-[11px] font-semibold text-ink/40 tabular-nums">{showPhone(l.phone)}</p>}
                      {l.address && <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink/45 max-w-[220px]"><MapPin className="w-3 h-3 shrink-0 text-ink/35" strokeWidth={2.4} /> <span className="truncate">{l.address}</span></p>}
                      {leadDetailSummary(l.details, businessType) && <p className="text-[11px] font-bold text-ink/60 max-w-[220px] truncate">{leadDetailSummary(l.details, businessType)}</p>}
                      <p className="text-[10px] font-semibold text-ink/30">{l.at ? new Date(l.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}</p>
                      <div className="mt-1 empty:hidden"><TodayTag at={l.at} /></div>
                    </td>
                    {/* Status */}
                    <td className="px-4 py-3">
                      <StageSelect l={l} size="sm" />
                      {isOpenLead(l) && stageAgeDays(l) >= 1 && <span className="mt-1 block text-[10px] font-semibold text-ink/35">{stageAgeDays(l)}d in stage{isStale(l) ? <span className="text-rose-500 font-black"> · quiet {daysAgo(lastTouchAt(l))}d</span> : null}</span>}
                      {l.visit?.done && <span title={`${l.visit.feedback || 'Visited'}${l.visit.by ? ' · by ' + l.visit.by : ''}${l.visit.at ? ' · ' + new Date(l.visit.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : ''}`} className="mt-1 flex w-fit items-center gap-1 rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 text-[10px] font-black">✓ Visited{l.visit.feedback ? ` · ${l.visit.feedback}` : ''}</span>}
                      {l.visit?.status === 'noshow' && <span className="mt-1 flex w-fit items-center gap-1 rounded-full bg-rose-100 text-rose-700 px-2 py-0.5 text-[10px] font-black">✗ Did not come</span>}
                      {l.visit?.status === 'rescheduled' && <span className="mt-1 flex w-fit items-center gap-1 rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-black">↻ Rescheduled</span>}
                    </td>
                    {/* Latest activity */}
                    <td className="px-4 py-3 max-w-[280px]">
                      {(last || l.note) ? (
                        <div className="flex flex-col gap-1.5 max-w-[260px]">
                          {last && (
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-ink/70">
                              <ActIcon className="w-3.5 h-3.5 shrink-0" strokeWidth={2.4} />
                              <span className="truncate">{last.type}</span>
                              <span className="shrink-0 rounded border border-ink/10 bg-brandDark/5 px-1 py-0.5 text-[9px] font-semibold text-ink/45">{timeAgo(last.at)}</span>
                            </div>
                          )}
                          <div className="rounded-lg bg-brandDark/[0.03] border border-ink/[0.08] px-2 py-1.5 shadow-sm">
                            <p className="line-clamp-2 leading-relaxed text-xs font-semibold italic text-ink/75" title={last ? last.note : l.note}>&ldquo;{(last ? last.note : l.note) || 'No comment'}&rdquo;</p>
                          </div>
                        </div>
                      ) : <span className="text-ink/30 text-xs italic">No activity logged</span>}
                    </td>
                    {/* Next follow-up */}
                    <td className="px-4 py-3 whitespace-nowrap">
                      {l.nextFollowUp ? (
                        <button type="button" onClick={() => openFu(l)} title="Reschedule" className={`inline-flex items-center rounded-md px-2 py-1 text-[10px] font-black uppercase tracking-wide ${tone.pill}`}>
                          {fs === 'today' ? 'Today' : fs === 'overdue' ? `Overdue (${new Date(l.nextFollowUp).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })})` : fuLabel(l.nextFollowUp)}
                        </button>
                      ) : isOpenLead(l) ? (
                        <button type="button" onClick={() => openFu(l)} title="Set next step" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-black uppercase tracking-wide bg-amber-100 text-amber-800 ring-1 ring-amber-300 hover:bg-amber-200"><Clock className="w-3 h-3" strokeWidth={2.6} /> Set step</button>
                      ) : <span className="text-ink/25 text-sm">—</span>}
                    </td>
                    {/* Source */}
                    <td className="px-4 py-3 text-sm font-semibold text-ink/70 whitespace-nowrap">{l.source || 'Enquiry'}</td>
                    {/* Owner */}
                    <td className="px-4 py-3 whitespace-nowrap">
                      {l.owner
                        ? <span className="inline-flex items-center gap-1.5 text-sm font-bold text-ink/75"><span className="grid place-items-center w-6 h-6 rounded-full bg-brandDark/10 text-[10px] font-black text-ink/60">{l.owner.charAt(0).toUpperCase()}</span><span className="truncate max-w-[110px]">{l.owner}</span></span>
                        : <span className="text-ink/25 text-sm">—</span>}
                    </td>
                    {/* Actions */}
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5 flex-nowrap">
                        <button type="button" onClick={() => setViewLead(l)} title="View details" className="grid place-items-center p-1.5 rounded-lg border border-hair bg-panel/70 hover:bg-panel transition shadow-sm"><Eye className="w-3.5 h-3.5 text-ink" strokeWidth={2.4} /></button>
                        {canCall && l.phone && <a href={`tel:${l.phone}`} title="Call" className="grid place-items-center p-1.5 rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100 transition shadow-sm"><Phone className="w-3.5 h-3.5 text-blue-600" strokeWidth={2.4} /></a>}
                        {canWhatsapp && digits && <button type="button" onClick={() => setWaFor(l)} title="WhatsApp" className="grid place-items-center p-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 transition shadow-sm"><WhatsAppIcon className="w-3.5 h-3.5 text-emerald-600" /></button>}
                        {canSeeEmail && l.email && <a href={`mailto:${l.email}`} title="Email" className="grid place-items-center p-1.5 rounded-lg border border-pink-200 bg-pink-50/70 hover:bg-pink-100 transition shadow-sm"><Mail className="w-3.5 h-3.5 text-pink-600" strokeWidth={2.4} /></a>}
                        <button type="button" onClick={() => openFu(l)} title="Log / Follow-up" className={`grid place-items-center p-1.5 rounded-lg border transition shadow-sm ${fuFor === l.id ? 'bg-brandDark border-ink' : 'border-purple-200 bg-purple-50/70 hover:bg-purple-100'}`}><PenLine className={`w-3.5 h-3.5 ${fuFor === l.id ? 'text-white' : 'text-purple-600'}`} strokeWidth={2.4} /></button>
                      </div>
                    </td>
                  </tr>
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {shown.length > PAGE_SIZE && (
        <div className="flex items-center justify-between gap-3 mt-3 px-1 flex-wrap">
          <p className="text-xs font-semibold text-ink/50">Showing {(curPage - 1) * PAGE_SIZE + 1}–{Math.min(curPage * PAGE_SIZE, shown.length)} of {shown.length}</p>
          <div className="flex items-center gap-1.5">
            <button type="button" disabled={curPage <= 1} onClick={() => setPage(curPage - 1)} className="rounded-lg border-2 border-ink/10 bg-cardbg px-3 py-1.5 text-sm font-bold text-ink/70 hover:bg-brandDark/[0.04] disabled:opacity-40 disabled:cursor-not-allowed">Prev</button>
            <span className="px-1 text-xs font-bold text-ink/60">Page {curPage} / {pageCount}</span>
            <button type="button" disabled={curPage >= pageCount} onClick={() => setPage(curPage + 1)} className="rounded-lg border-2 border-ink/10 bg-cardbg px-3 py-1.5 text-sm font-bold text-ink/70 hover:bg-brandDark/[0.04] disabled:opacity-40 disabled:cursor-not-allowed">Next</button>
          </div>
        </div>
      )}

      {shown.length === 0 && (
        <div className="rounded-2xl bg-cardbg border-2 border-dashed border-ink/15 p-8 text-center text-sm font-semibold text-ink/50">
          {ql ? `No leads match "${q}".` : 'No leads in this filter.'}
        </div>
      )}
      </>
      )}

      {/* Pipeline (Kanban) view */}
      {view === 'pipeline' && (
        <div className="nice-scroll overflow-x-auto pb-3 -mx-1 px-1">
          <div className="flex gap-4 min-w-max pr-4">
            {stages.map((st) => {
              const col = searched.filter((l) => stageName(l) === st.name);
              const bb = stageBadge(stages, st.name);
              const share = searched.length ? Math.round((col.length / searched.length) * 100) : 0;
              const barClr = st.kind === 'won' ? 'bg-emerald-500' : st.kind === 'lost' ? 'bg-brandDark/30' : 'bg-brandYellow';
              return (
                <div
                  key={st.name}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(st.name); }}
                  onDragLeave={() => setDragOver((d) => (d === st.name ? null : d))}
                  onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData('leadId'); if (id) onStage(id, st.name); setDragOver(null); }}
                  className={`w-[280px] shrink-0 rounded-2xl p-3 transition ${dragOver === st.name ? 'bg-brandYellow/15 ring-2 ring-brandYellow' : 'bg-brandDark/[0.03]'}`}
                >
                  <div className="px-1 pb-2.5">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-sm font-black text-ink/70"><span className={`h-2 w-2 rounded-full ${bb.dot}`} />{st.name}</span>
                      <span className="rounded-full bg-cardbg px-2 py-0.5 text-xs font-bold text-ink/55">{col.length}</span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="flex-1 h-1.5 rounded-full bg-brandDark/[0.08] overflow-hidden"><span className={`block h-full rounded-full ${barClr}`} style={{ width: `${Math.max(col.length > 0 ? 4 : 0, share)}%` }} /></span>
                      <span className="text-[11px] font-bold text-ink/45 tabular-nums w-8 text-right">{share}%</span>
                    </div>
                  </div>
                  <div className="grid gap-2">
                    {col.map((l) => {
                      const digits = (l.phone || '').replace(/[^0-9]/g, '');
                      const wa = digits.length === 10 ? '91' + digits : digits;
                      const fs = fuState(l);
                      return (
                        <div key={l.id} draggable onDragStart={(e) => e.dataTransfer.setData('leadId', l.id)} className="rounded-xl bg-cardbg border-2 border-ink/10 p-3 cursor-grab active:cursor-grabbing shadow-sm">
                          <button type="button" onClick={() => openEdit(l)} className="font-black text-sm truncate text-left max-w-full underline decoration-dotted decoration-brandDark/20 underline-offset-2">{l.name}</button>
                          {l.phone && <p className="text-xs font-semibold text-ink/50 tabular-nums">{showPhone(l.phone)}</p>}
                          {l.address && <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-ink/45 max-w-full"><MapPin className="w-3 h-3 shrink-0 text-ink/35" strokeWidth={2.4} /> <span className="truncate">{l.address}</span></p>}
                          {leadDetailSummary(l.details, businessType) && <p className="mt-0.5 text-[11px] font-bold text-ink/60 truncate">{leadDetailSummary(l.details, businessType)}</p>}
                          <p className="text-[11px] font-semibold text-ink/40 mt-0.5">{l.source || 'Enquiry'}</p>
                          {(l.at || l.stageAt) && (
                            <p className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold text-ink/40 tabular-nums">
                              <Calendar className="w-3 h-3 shrink-0 text-ink/30" strokeWidth={2.4} />
                              {l.at ? `Added ${shortDate(l.at)}` : ''}
                              {l.at && l.stageAt ? ' · ' : ''}
                              {l.stageAt ? `${st.name} ${shortDate(l.stageAt)}` : ''}
                            </p>
                          )}
                          {fs ? <p className={`mt-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${fuTone(fs).pill}`}><Clock className="w-3 h-3" strokeWidth={2.4} /> {fs === 'today' ? 'Today' : fs === 'overdue' ? 'Overdue' : fuLabel(l.nextFollowUp)}</p> : needsStep(l) ? <button type="button" onClick={() => openFu(l)} className="mt-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 ring-1 ring-amber-300"><Clock className="w-3 h-3" strokeWidth={2.4} /> Set step</button> : null}
                          <div className="mt-2 flex gap-1.5">
                            {canCall && l.phone && <a href={`tel:${l.phone}`} title="Call" className="grid place-items-center h-7 w-7 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition"><Phone className="w-3.5 h-3.5 text-ink/80" strokeWidth={2.4} /></a>}
                            {canWhatsapp && digits && <button type="button" onClick={() => setWaFor(l)} title="WhatsApp" className="grid place-items-center h-7 w-7 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition"><WhatsAppIcon className="w-3.5 h-3.5 text-emerald-600" /></button>}
                            <button type="button" onClick={() => openFu(l)} title="Log / Follow-up" className="grid place-items-center h-7 w-7 rounded-lg border border-ink/10 bg-brandDark/[0.05] hover:bg-brandDark/10 transition"><PenLine className="w-3.5 h-3.5 text-violet-600" strokeWidth={2.4} /></button>
                          </div>
                        </div>
                      );
                    })}
                    {col.length === 0 && <p className="text-xs text-ink/30 text-center py-6">—</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ lead sources */

// Part N (Phase A): "Lead Sources" — connect a source, send a test, see live status.
// Uses only the existing per-client webhook token + lead snapshot, so it adds
// easy setup on top of the existing lead model without changing the base CRM.
type SrcKey = 'website' | 'meta' | 'google' | 'whatsapp' | 'other';
function classifySource(src: string): SrcKey {
  const s = (src || '').toLowerCase();
  if (/whats|wa\b/.test(s)) return 'whatsapp';
  if (/face|meta|insta|\bfb\b|\big\b/.test(s)) return 'meta';
  if (/google|gmb|g-ads|gads/.test(s)) return 'google';
  if (/web|site|form|landing/.test(s)) return 'website';
  return 'other';
}
function LeadSourcesTab({ leads, webhookToken, business, isOwner = true }: { leads: PortalLead[]; webhookToken?: string; business?: string; isOwner?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [testState, setTestState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const hookUrl = webhookToken ? `https://www.techinfigo.com/api/hooks/in/${webhookToken}` : '';
  const copy = async () => { if (!hookUrl) return; try { await navigator.clipboard.writeText(hookUrl); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ } };
  const sendTest = async () => {
    if (!hookUrl) return;
    setTestState('sending');
    try {
      const body = new URLSearchParams({ name: 'Test Lead', phone: '9000000000', email: 'test@techinfigo.com', message: 'This is a test lead from the Lead Sources page.', source: 'Test', test: '1' });
      const r = await fetch(hookUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      setTestState(r.ok ? 'sent' : 'error');
    } catch { setTestState('error'); }
  };

  // Live status per source, from the leads already in the snapshot (real arrivals only).
  const monthKey = new Date().toISOString().slice(0, 7);
  const stat: Record<SrcKey, { count: number; month: number; last: string }> = {
    website: { count: 0, month: 0, last: '' }, meta: { count: 0, month: 0, last: '' }, google: { count: 0, month: 0, last: '' }, whatsapp: { count: 0, month: 0, last: '' }, other: { count: 0, month: 0, last: '' },
  };
  for (const l of leads) {
    if ((l.name || '').startsWith('[TEST]')) continue; // test leads never count
    const k = classifySource(l.source || '');
    stat[k].count += 1;
    if ((l.at || '').slice(0, 7) === monthKey) stat[k].month += 1;
    if ((l.at || '') > stat[k].last) stat[k].last = l.at || '';
  }
  const ago = (iso: string) => {
    if (!iso) return 'no leads yet';
    const h = Math.floor((Date.now() - Date.parse(iso)) / 3600000);
    return h < 1 ? 'just now' : h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
  };
  const statusOf = (s: { count: number; last: string }): { label: string; cls: string; dot: string } => {
    if (s.count === 0) return { label: 'Not connected', cls: 'bg-brandDark/5 text-ink/50', dot: 'bg-brandDark/30' };
    const days = s.last ? Math.floor((Date.now() - Date.parse(s.last)) / 86400000) : 99;
    if (days >= 7) return { label: 'No leads in 7 days', cls: 'bg-amber-100 text-amber-800', dot: 'bg-amber-500' };
    return { label: 'Connected', cls: 'bg-emerald-100 text-emerald-700', dot: 'bg-emerald-500' };
  };

  const cards: { key: SrcKey; badge: string; name: string; desc: string; how: React.ReactNode }[] = [
    { key: 'website', badge: '🌐', name: 'Website form', desc: 'Enquiries from your website land here automatically.', how: <>For a site we built, this is already wired. For your own form tool (WordPress, Elementor, Shopify), add a <b>Webhook</b> action and paste your link below.</> },
    { key: 'meta', badge: 'f', name: 'Meta (Facebook / Instagram) lead ads', desc: 'Lead-form leads from your FB / Instagram ads.', how: <>One-click Facebook connect is coming soon. For now, in <b>Zapier</b>: Facebook Lead Ads → <b>Webhooks POST</b> → paste your link below.</> },
    { key: 'google', badge: 'G', name: 'Google Ads / Google Forms', desc: 'Leads from Google Ads lead forms or Google Forms.', how: <>In Google Ads lead form, add a <b>Webhook</b> with your link and key below. For Google Forms, connect via Zapier / Apps Script.</> },
    { key: 'whatsapp', badge: 'W', name: 'WhatsApp', desc: 'Enquiries from WhatsApp chats and click-to-chat.', how: <>Use the Lead Catcher app for a normal number, or connect a WhatsApp Business API (Interakt / AiSensy). <a className="font-bold underline" href={whatsappUrl('Hello, I want to connect WhatsApp leads to my portal.')} target="_blank" rel="noopener noreferrer">Ask us to set it up</a>.</> },
    { key: 'other', badge: '⚡', name: 'Other tool (Zapier / Make / IndiaMART…)', desc: 'Any other tool that can send a webhook.', how: <>Paste your link + key below into Zapier, Make, Pabbly, IndiaMART or your website. Any tool that can POST a webhook works.</> },
  ];

  return (
    <div className="p-4 sm:p-6 max-w-3xl mx-auto grid gap-4">
      <div>
        <h2 className="text-xl font-black text-ink">Lead Sources</h2>
        <p className="text-xs text-ink/50 mt-0.5">Connect where your leads come from, send a test, and see live status. A source turns green only after a real lead has actually arrived.</p>
      </div>

      {/* Webhook link + test */}
      <div className="rounded-3xl bg-brandDark text-brandBg p-5 shadow-xl">
        <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-brandYellow"><Blocks className="w-4 h-4" strokeWidth={2.4} /> Your lead-capture link</p>
        <p className="mt-1.5 text-sm text-brandBg/60">Paste this into any tool to send leads here. Then send a test to make sure it works.</p>
        {hookUrl ? (
          <>
            {isOwner && (
              <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-2">
                <code className="flex-1 min-w-0 rounded-xl bg-brandSurface/80 ring-1 ring-brandBg/10 px-3 py-2.5 text-xs sm:text-sm text-brandBg overflow-x-auto whitespace-nowrap">{hookUrl}</code>
                <button type="button" onClick={copy} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brandYellow text-ink font-black px-4 py-2.5 text-sm shrink-0 w-full sm:w-auto">{copied ? <><Check className="w-4 h-4" strokeWidth={2.6} /> Copied</> : <><Download className="w-4 h-4" strokeWidth={2.4} /> Copy link</>}</button>
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <button type="button" onClick={sendTest} disabled={testState === 'sending'} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 text-white font-black px-4 py-2.5 text-sm disabled:opacity-60">{testState === 'sending' ? 'Sending…' : <><Check className="w-4 h-4" strokeWidth={2.6} /> Send test lead</>}</button>
              {testState === 'sent' && <span className="text-sm font-bold text-emerald-300">Test sent — it appears in your Leads in a few seconds, tagged [TEST]. It won&apos;t count in your totals.</span>}
              {testState === 'error' && <span className="text-sm font-bold text-rose-300">Couldn&apos;t send — try again, or <a className="underline" href={whatsappUrl('Hello, my Lead Sources test is not working.')} target="_blank" rel="noopener noreferrer">WhatsApp us</a>.</span>}
            </div>
            {!isOwner && <p className="mt-2 text-[11px] text-brandBg/45">The raw link &amp; key are managed by Techinfigo. You can still connect your accounts and send a test.</p>}
          </>
        ) : (
          <p className="mt-3 rounded-xl bg-brandSurface/80 px-3 py-2.5 text-sm text-brandBg/70">Your link is being set up — refresh in a moment, or <a className="underline font-bold" href={whatsappUrl('Hello, I need my lead-capture link.')} target="_blank" rel="noopener noreferrer">WhatsApp us</a>.</p>
        )}
      </div>

      {/* Source cards */}
      <div className="grid gap-2.5">
        {cards.map((c) => {
          const s = stat[c.key];
          const st = statusOf(s);
          return (
            <div key={c.key} className="rounded-2xl bg-cardbg border-2 border-ink/10 p-4">
              <div className="flex items-start gap-3">
                <span className="grid place-items-center h-10 w-10 rounded-xl bg-brandDark text-brandYellow font-black text-sm shrink-0">{c.badge}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-black text-ink text-sm leading-tight">{c.name}</p>
                    <span className={`shrink-0 inline-flex items-center gap-1.5 text-[10px] font-black px-2 py-1 rounded-full ${st.cls}`}><span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />{st.label}</span>
                  </div>
                  <p className="text-xs text-ink/55 mt-0.5">{c.desc}</p>
                  <p className="text-[11px] text-ink/40 mt-1">Last lead: {ago(s.last)}{s.month > 0 ? ` · ${s.month} this month` : ''}{s.count > 0 ? ` · ${s.count} total` : ''}</p>
                  <p className="text-xs text-ink/55 mt-2 border-t border-ink/[0.06] pt-2">{c.how}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-ink/40 text-center">Need help connecting a source? <a className="font-bold underline" href={whatsappUrl(`Hello, I need help connecting a lead source for ${business || 'my business'}.`)} target="_blank" rel="noopener noreferrer">WhatsApp Techinfigo</a></p>
    </div>
  );
}

/* ------------------------------------------------------------ monthly reports */

function ReportsTab({ reports, businessType }: { reports: PortalReport[]; businessType?: string }) {
  const sorted = [...(reports || [])].sort((a, b) => (b.month || '').localeCompare(a.month || ''));
  const monthName = (m: string) => {
    const [y, mo] = (m || '').split('-');
    const d = new Date(Number(y), Number(mo) - 1, 1);
    return isNaN(d.getTime()) ? m : d.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  };
  const customerWord = customerLabel(businessType);
  return (
    <div className="p-4 sm:p-6 max-w-3xl mx-auto">
      <h2 className="text-xl font-black text-ink mb-1">Monthly Reports</h2>
      <p className="text-xs text-ink/50 mb-4">A simple month-by-month summary of your leads and work. Built automatically on the 1st of each month.</p>
      {sorted.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-ink/15 p-8 text-center text-ink/50 text-sm">No reports yet. Your first report will appear on the 1st of next month.</div>
      ) : (
        <div className="grid gap-4">
          {sorted.map((r) => (
            <div key={r.id} className="rounded-3xl bg-cardbg border-2 border-ink/10 p-5">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-black text-ink text-lg">{monthName(r.month)}</h3>
                <span className="text-[11px] text-ink/40">Made {new Date(r.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-4">
                {([
                  { n: r.leads, l: 'New leads' },
                  { n: r.conversions, l: customerWord },
                  { n: r.sales, l: 'Sales', money: true },
                  { n: r.posts, l: 'Posts done' },
                ]).map((s, i) => (
                  <div key={i} className="rounded-2xl bg-brandDark text-brandBg p-3.5 text-center">
                    <div className="text-xl font-black tabular-nums text-brandYellow">{s.money ? `₹${(s.n || 0).toLocaleString('en-IN')}` : (s.n || 0)}</div>
                    <div className="text-[11px] text-brandBg/60 mt-0.5">{s.l}</div>
                  </div>
                ))}
              </div>
              {r.bySource && r.bySource.length > 0 && (
                <div>
                  <div className="text-xs font-bold text-ink/50 mb-1.5">Leads by source</div>
                  <div className="grid gap-1.5">
                    {r.bySource.map((b) => (
                      <div key={b.source} className="flex items-center justify-between text-sm">
                        <span className="text-ink/80 truncate">{b.source}</span>
                        <span className="font-black text-ink tabular-nums">{b.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ site team */

const VISIT_FEEDBACK = ['Liked it', 'Thinking', 'Not liked', 'Budget issue'];
// Part M (M4): the Client Admin / staff see what their business has and what they can do.
function AccessTab({ perms, isOwner, me, team, tabs, isLocked, businessName, onWithdrawConsent, pv1 = false, leads = [] }: { perms: MemberPerms | null; isOwner: boolean; me?: string; team: string[]; tabs: { t: Tab; label: string }[]; isLocked: (t: Tab) => boolean; businessName: string; onWithdrawConsent?: () => void; pv1?: boolean; leads?: PortalLead[] }) {
  const yes = <Check className="w-4 h-4 text-emerald-600 inline" strokeWidth={3} />;
  const no = <span className="text-ink/25 font-bold">✕</span>;
  const can = (v: boolean | undefined) => (isOwner || v ? yes : no);
  const rows: [string, boolean | undefined][] = [
    ['See leads', perms?.view], ['Add leads', perms?.add], ['Edit leads', perms?.edit],
    ['Delete leads', perms?.del], ['Download / export', perms?.download], ['Change stage', perms?.changeStage],
    ['Mark Lost', perms?.markLost], ['Mark visit', perms?.markVisit], ['See full phone numbers', perms?.seeFullPhone],
  ];
  const scope = isOwner || !perms ? 'All leads' : perms.leadScope === 'all' ? 'All leads' : 'Only my leads';
  const modules = tabs.filter((t) => t.t !== 'access');

  // portalScreensV1 — Team overview: per-member stats from the leads, for the owner.
  const [openMember, setOpenMember] = useState<string | null>(null);
  const isToday = (iso?: string) => !!iso && (iso || '').slice(0, 10) === new Date().toISOString().slice(0, 10);
  const memberStats = (name: string) => {
    const mine = leads.filter((l) => (l.owner || '') === name);
    let touchesToday = 0, visitsToday = 0, missed = 0;
    for (const l of mine) {
      for (const a of (l.activity || [])) if (isToday(a.at)) touchesToday++;
      if (isToday(l.visit?.at)) visitsToday++;
      const fu = l.nextFollowUp || '';
      if (fu && fu < new Date().toISOString() && l.status !== 'Closed Won' && l.status !== 'Closed Lost') missed++;
    }
    return { count: mine.length, touchesToday, visitsToday, missed, mine };
  };
  const teamTotals = team.reduce((t, n) => { const s = memberStats(n); return { touches: t.touches + s.touchesToday, visits: t.visits + s.visitsToday, missed: t.missed + s.missed }; }, { touches: 0, visits: 0, missed: 0 });
  const fmtDay = (d?: string) => { if (!d) return '—'; const x = new Date(d); return isNaN(x.getTime()) ? '—' : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); };
  const lastTouch = (l: PortalLead) => (l.activity && l.activity[0]?.at) || l.stageAt || l.at;

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl sm:text-2xl font-black text-ink">{isOwner ? 'Team & Access' : 'My access'}</h1>
        <p className="text-xs text-ink/50">{isOwner ? `What ${businessName} has, and what your team can do.` : `Hi ${me || 'there'} — this is what you can do here.`}</p>
      </div>

      {/* portalScreensV1 — Team overview (owner): who's working, who's behind */}
      {pv1 && isOwner && team.length > 0 && (
        <div className="rounded-2xl bg-cardbg border-2 border-ink/10 p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-[11px] font-black uppercase tracking-wide text-ink/45">Your team today</p>
            <p className="text-[11px] font-bold text-ink/55">{teamTotals.touches} calls/msgs · {teamTotals.visits} visits{teamTotals.missed > 0 ? <span className="text-rose-600"> · {teamTotals.missed} follow-ups missed</span> : null}</p>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {team.map((n) => {
              const s = memberStats(n);
              const open = openMember === n;
              return (
                <div key={n} className="rounded-xl border-2 border-ink/10 overflow-hidden">
                  <button type="button" onClick={() => setOpenMember(open ? null : n)} className="w-full text-left px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-brandDark/[0.03]">
                    <div className="min-w-0">
                      <div className="font-black text-ink truncate">{n}{n === me ? <span className="text-ink/40 font-bold"> · you</span> : null}</div>
                      <div className="text-[11px] font-semibold text-ink/55 mt-0.5">{s.count} leads · today {s.touchesToday} calls/msgs · {s.visitsToday} visits{s.missed > 0 ? <span className="text-rose-600"> · {s.missed} follow-ups missed</span> : null}</div>
                    </div>
                    <ArrowRight className={`w-4 h-4 text-ink/40 shrink-0 transition ${open ? 'rotate-90' : ''}`} strokeWidth={2.6} />
                  </button>
                  {open && (
                    <div className="border-t border-ink/10 divide-y divide-ink/5">
                      {s.mine.length === 0 ? <div className="px-3.5 py-3 text-xs text-ink/45">No leads assigned.</div> : s.mine.slice(0, 40).map((l) => (
                        <div key={l.id} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                          <span className="text-ink/80 font-semibold truncate">{l.name}</span>
                          <span className="text-ink/40 shrink-0">last: {fmtDay(lastTouch(l))}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-ink/40 mt-3">Tap a name to see their leads and when each was last contacted. Red = follow-ups past due.</p>
        </div>
      )}

      {onWithdrawConsent && (
        <div className="rounded-2xl bg-cardbg ring-1 ring-ink/10 p-4">
          <p className="text-sm font-bold text-ink">Privacy &amp; consent</p>
          <p className="text-xs text-ink/55 mt-1">You agreed to let us capture &amp; manage your leads. You can withdraw anytime — new capture stops until you allow again. Your earlier consent record is kept.</p>
          <button type="button" onClick={onWithdrawConsent} className="mt-3 rounded-xl bg-brandDark/5 text-ink/70 text-sm font-bold px-4 py-2.5">Withdraw consent</button>
        </div>
      )}

      {/* What you / this member can do */}
      <div className="rounded-2xl bg-cardbg border-2 border-ink/10 p-4">
        <p className="text-[11px] font-black uppercase tracking-wide text-ink/45 mb-3">{isOwner ? 'Owner — full access' : 'What you can do'}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
          {rows.map(([label, v]) => (
            <div key={label} className="flex items-center justify-between text-sm"><span className="text-ink/80 font-semibold">{label}</span>{can(v)}</div>
          ))}
          <div className="flex items-center justify-between text-sm"><span className="text-ink/80 font-semibold">Leads you see</span><span className="font-bold text-ink">{scope}</span></div>
        </div>
      </div>

      {/* Modules the business has */}
      <div className="rounded-2xl bg-cardbg border-2 border-ink/10 p-4">
        <p className="text-[11px] font-black uppercase tracking-wide text-ink/45 mb-3">Your features</p>
        <div className="flex flex-wrap gap-2">
          {modules.map((m) => {
            const locked = isLocked(m.t);
            return (
              <span key={m.t} className={`text-xs font-bold px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 ${locked ? 'bg-brandDark/5 text-ink/40' : 'bg-emerald-50 text-emerald-700'}`}>
                {locked ? <Lock className="w-3 h-3" /> : <Check className="w-3 h-3" strokeWidth={3} />}{m.label}{locked ? '' : ' · On'}
              </span>
            );
          })}
        </div>
        <p className="text-[11px] text-ink/40 mt-3 flex items-center gap-1"><Lock className="w-3 h-3" /> Locked features are managed by Techinfigo — message us to turn one on.</p>
      </div>

      {/* Team (owner only) — old chip list; replaced by the overview above when pv1 */}
      {!pv1 && isOwner && team.length > 0 && (
        <div className="rounded-2xl bg-cardbg border-2 border-ink/10 p-4">
          <p className="text-[11px] font-black uppercase tracking-wide text-ink/45 mb-3">Your team · {team.length}</p>
          <div className="flex flex-wrap gap-2">
            {team.map((n, i) => <span key={i} className="text-sm font-semibold px-3 py-1.5 rounded-full bg-brandDark/5 text-ink">{n}</span>)}
          </div>
          <p className="text-[11px] text-ink/40 mt-3 flex items-center gap-1"><Lock className="w-3 h-3" /> Staff roles & permissions are managed by Techinfigo. Message us to change them.</p>
        </div>
      )}
    </div>
  );
}

function SiteTeamView({ leads, businessType, me, theme, crm = false, onVisit, onLogout, onAddLead, canAdd }: { leads: PortalLead[]; businessType?: string; me?: string; theme: 'light' | 'dark'; crm?: boolean; onVisit: (leadId: string, outcome: 'visited' | 'noshow' | 'rescheduled', extra: { feedback?: string; note?: string; newDate?: string }) => void; onLogout: () => void; onAddLead?: (name: string, phone: string, note: string, address?: string, details?: Record<string, string>, spoke?: boolean) => void; canAdd?: boolean }) {
  const dateKey = stage3DateKey(businessType);
  const visitStageLabel = clientStageLabel(businessType || 'general', 'interested');
  // L2-b: three views — visits given to them, leads they added, and all of theirs.
  const [tab, setTab] = useState<'visits' | 'mine' | 'all'>('visits');
  const [adding, setAdding] = useState(false);
  const [nm, setNm] = useState(''); const [ph, setPh] = useState(''); const [nt, setNt] = useState('');
  const addedByMe = (l: PortalLead) => (l.owner || '') === me || /added by/i.test(l.note || '');
  const visitList = leads
    .filter((l) => l.details?.[dateKey] || l.stage === visitStageLabel)
    .sort((a, b) => (a.details?.[dateKey] || '9999').localeCompare(b.details?.[dateKey] || '9999'));
  const mineList = leads.filter(addedByMe);
  const visits = tab === 'visits' ? visitList : tab === 'mine' ? mineList : leads;
  const submitAdd = () => {
    if (!onAddLead || (!nm.trim() && !ph.trim())) return;
    onAddLead(nm.trim(), ph.trim(), nt.trim(), '', { source: 'Site walk-in' }, false);
    setNm(''); setPh(''); setNt(''); setAdding(false);
  };
  const [fbFor, setFbFor] = useState<string | null>(null);
  const [fb, setFb] = useState('');
  const [fbNote, setFbNote] = useState('');
  const [reFor, setReFor] = useState<string | null>(null);
  const [reDate, setReDate] = useState('');
  const fmt = (d?: string) => { if (!d) return ''; const x = new Date(d); return isNaN(x.getTime()) ? d : x.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
  return (
    <div className={`portal-root min-h-[100svh] ${crm ? 'bg-canvas text-ink' : 'bg-brandBg text-brandDark'}${theme === 'dark' ? ' portal-dark' : ''}${crm ? ' portal-crm' : ''}`}>
      <div className="max-w-xl mx-auto p-4 sm:p-6">
        <div className="flex items-center justify-between mb-3">
          <div><h1 className="text-xl font-black">Site Team</h1><p className="text-xs text-ink/50">Hi {me || 'there'}</p></div>
          <button type="button" onClick={onLogout} className="text-sm font-bold text-red-500">Log out</button>
        </div>

        {/* Tabs + add */}
        <div className="flex items-center gap-2 mb-4 flex-wrap">
          {([['visits', `Given for visit · ${visitList.length}`], ['mine', `Added by me · ${mineList.length}`], ['all', `All mine · ${leads.length}`]] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setTab(id)} className={`text-xs font-bold px-3 py-1.5 rounded-full border-2 transition ${tab === id ? 'border-brandYellow bg-brandYellow/15 text-ink' : 'border-ink/10 text-ink/55'}`}>{label}</button>
          ))}
          {canAdd && onAddLead && <button type="button" onClick={() => setAdding((v) => !v)} className="ml-auto text-xs font-black px-3 py-1.5 rounded-full bg-brandDark text-brandBg">+ Walk-in lead</button>}
        </div>

        {adding && canAdd && onAddLead && (
          <div className="rounded-2xl bg-cardbg border-2 border-ink/10 p-4 mb-4 grid gap-2.5">
            <input value={nm} onChange={(e) => setNm(e.target.value)} placeholder="Name" className="rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" />
            <input value={ph} onChange={(e) => setPh(e.target.value)} inputMode="tel" placeholder="Phone" className="rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" />
            <input value={nt} onChange={(e) => setNt(e.target.value)} placeholder="Note (optional)" className="rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdding(false)} className="text-sm font-semibold text-ink/60 px-3 py-2">Cancel</button>
              <button type="button" disabled={!nm.trim() && !ph.trim()} onClick={submitAdd} className="text-sm font-black rounded-xl bg-brandDark text-brandBg px-4 py-2 disabled:opacity-40">Add lead</button>
            </div>
          </div>
        )}

        {visits.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-ink/15 p-8 text-center text-ink/50 text-sm">{tab === 'visits' ? 'No visits yet. When a lead is moved to the Site Visit stage (or given a visit date), it shows here.' : tab === 'mine' ? 'You have not added any leads yet. Use “+ Walk-in lead”.' : 'No leads yet.'}</div>
        ) : (
          <div className="grid gap-3">
            {visits.map((l) => {
              const status = l.visit?.status;
              return (
                <div key={l.id} className="rounded-2xl bg-cardbg border-2 border-ink/10 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-black truncate">{l.name}</div>
                      <div className="text-xs font-semibold text-ink/50">📅 {l.details?.[dateKey] ? fmt(l.details?.[dateKey]) : 'Date not set'}</div>
                      {l.address && <div className="text-xs text-ink/45 truncate">📍 {l.address}</div>}
                    </div>
                    {l.phone && <a href={`tel:${l.phone}`} className="grid place-items-center h-9 w-9 rounded-xl border border-ink/10 bg-brandDark/5 shrink-0"><Phone className="w-4 h-4 text-ink/80" strokeWidth={2.4} /></a>}
                  </div>
                  {status ? (
                    <div className={`mt-3 rounded-xl px-3 py-2 text-sm font-bold ${status === 'visited' ? 'bg-emerald-50 text-emerald-700' : status === 'noshow' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>
                      {status === 'visited' ? `✓ Visited${l.visit?.feedback ? ' — ' + l.visit.feedback : ''}` : status === 'noshow' ? 'Did not come' : 'Rescheduled'}{l.visit?.by ? ` · by ${l.visit.by}` : ''}
                    </div>
                  ) : (
                    <div className="mt-3 grid grid-cols-3 gap-2">
                      <button type="button" onClick={() => { setFbFor(l.id); setFb(''); setFbNote(''); }} className="rounded-xl bg-brandDark text-brandBg text-xs font-black py-2.5">Visited</button>
                      <button type="button" onClick={() => onVisit(l.id, 'noshow', {})} className="rounded-xl bg-brandDark/5 text-ink/70 text-xs font-black py-2.5">Didn&apos;t come</button>
                      <button type="button" onClick={() => { setReFor(l.id); setReDate(''); }} className="rounded-xl bg-brandDark/5 text-ink/70 text-xs font-black py-2.5">Reschedule</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {fbFor && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4" onClick={() => setFbFor(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-cardbg p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-black text-ink">How did the visit go?</h3>
            <div className="mt-3 grid gap-1.5">
              {VISIT_FEEDBACK.map((f) => <button key={f} type="button" onClick={() => setFb(f)} className={`text-left text-sm font-semibold rounded-xl px-3 py-2 border-2 ${fb === f ? 'border-brandYellow bg-brandYellow/15 text-ink' : 'border-ink/10 text-ink/70'}`}>{f}</button>)}
            </div>
            <input value={fbNote} onChange={(e) => setFbNote(e.target.value)} placeholder="Note (optional)" className="mt-2 w-full rounded-xl border-2 border-ink/10 px-3 py-2 text-sm" />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setFbFor(null)} className="text-sm font-semibold text-ink/60 px-3 py-2">Cancel</button>
              <button type="button" disabled={!fb} onClick={() => { const id = fbFor; setFbFor(null); if (id) onVisit(id, 'visited', { feedback: fb, note: fbNote.trim() }); }} className="text-sm font-bold rounded-xl bg-brandDark text-brandBg px-4 py-2 disabled:opacity-40">Save</button>
            </div>
          </div>
        </div>
      )}
      {reFor && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4" onClick={() => setReFor(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-cardbg p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-black text-ink">New visit date</h3>
            <input type="datetime-local" value={reDate} onChange={(e) => setReDate(e.target.value)} className="mt-3 w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setReFor(null)} className="text-sm font-semibold text-ink/60 px-3 py-2">Cancel</button>
              <button type="button" disabled={!reDate} onClick={() => { const id = reFor; const d = reDate; setReFor(null); if (id && d) onVisit(id, 'rescheduled', { newDate: d }); }} className="text-sm font-bold rounded-xl bg-brandDark text-brandBg px-4 py-2 disabled:opacity-40">Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ customers */

function CustomersTab({ customers, businessType, taf = false, canSeePhone = true, canAddSale = false, onAddSale, pv1 = false, leads = [], business = '' }: { customers: PortalCustomer[]; businessType?: string; taf?: boolean; canSeePhone?: boolean; canAddSale?: boolean; onAddSale?: (customerId: string, sale: { amount: number; date: string; item: string }) => void; pv1?: boolean; leads?: PortalLead[]; business?: string }) {
  const cpack = packFor(businessType);
  const label = customerLabel(businessType);
  const sorted = [...customers].sort((a, b) => (b.firstAt || '').localeCompare(a.firstAt || ''));
  // portalScreensV1: join each customer to its lead for the tag, last contact & journey.
  const leadById = new Map(leads.map((l) => [l.id, l]));
  const custLead = (c: PortalCustomer) => leadById.get(c.leadId);
  const tagOf = (c: PortalCustomer) => { const l = custLead(c); return l ? leadDetailSummary(l.details, businessType) : ''; };
  const waLink = (phone?: string) => { const d = (phone || '').replace(/\D/g, ''); if (!d) return ''; const full = d.length === 10 ? '91' + d : d; return `https://wa.me/${full}?text=${encodeURIComponent(`Hello from ${business || 'us'} 🙏`)}`; };
  const fmtD = (d?: string) => { if (!d) return ''; const x = new Date(d); return isNaN(x.getTime()) ? (d || '').slice(0, 10) : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }); };
  const totalSales = sorted.reduce((t, c) => t + (c.total || 0), 0);
  const mask = (p?: string) => { const d = (p || '').replace(/\D/g, ''); return canSeePhone ? (p || '') : (d ? `••••••${d.slice(-2)}` : ''); };
  const inr = (n: number) => '₹' + (n || 0).toLocaleString('en-IN');
  const initials = (n: string) => ((n || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || '?');
  const [saleFor, setSaleFor] = useState<PortalCustomer | null>(null);
  const [amt, setAmt] = useState('');
  const [dt, setDt] = useState(new Date().toISOString().slice(0, 10));
  const [itm, setItm] = useState('');
  const openSale = (c: PortalCustomer) => { setSaleFor(c); setAmt(''); setDt(new Date().toISOString().slice(0, 10)); setItm(''); };
  // Phase 7b: money summary.
  const mKey = new Date().toISOString().slice(0, 7);
  const allPurchases = sorted.flatMap((c) => c.purchases || []);
  const monthBusiness = allPurchases.filter((p) => (p.date || '').slice(0, 7) === mKey).reduce((t, p) => t + (p.amount || 0), 0);
  const repeatCount = sorted.filter((c) => (c.purchases || []).length > 1).length;
  const avgSale = allPurchases.length ? Math.round(totalSales / allPurchases.length) : 0;
  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto">
      <div className="mb-4">
        <h2 className="text-xl sm:text-2xl font-black text-ink">{label}</h2>
        {sorted.length > 0 && <p className="text-xs font-semibold text-ink/50 mt-0.5">{sorted.length} total · {repeatCount} repeat</p>}
      </div>
      {sorted.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3 mb-5">
          <div className="rounded-2xl bg-cardbg border-2 border-ink/10 px-3.5 py-3"><div className="text-lg font-black text-ink tabular-nums">{inr(monthBusiness)}</div><div className="text-[10px] font-bold uppercase tracking-wide text-ink/40 mt-0.5">This month</div></div>
          <div className="rounded-2xl bg-cardbg border-2 border-ink/10 px-3.5 py-3"><div className="text-lg font-black text-ink tabular-nums">{inr(totalSales)}</div><div className="text-[10px] font-bold uppercase tracking-wide text-ink/40 mt-0.5">Total business</div></div>
          <div className="rounded-2xl bg-cardbg border-2 border-ink/10 px-3.5 py-3"><div className="text-lg font-black text-ink tabular-nums">{repeatCount}</div><div className="text-[10px] font-bold uppercase tracking-wide text-ink/40 mt-0.5">Repeat {label.toLowerCase()}</div></div>
          <div className="rounded-2xl bg-cardbg border-2 border-ink/10 px-3.5 py-3"><div className="text-lg font-black text-ink tabular-nums">{inr(avgSale)}</div><div className="text-[10px] font-bold uppercase tracking-wide text-ink/40 mt-0.5">Average sale</div></div>
        </div>
      )}
      {sorted.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-ink/15 p-8 text-center text-ink/50 text-sm">No {label.toLowerCase()} yet. When you mark a lead <b>Converted</b>, they appear here with the sale.</div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {sorted.map((c) => (
            <div key={c.id} className="rounded-2xl bg-cardbg border-2 border-ink/10 p-4 flex flex-col">
              <div className="flex items-start gap-3">
                <div className="h-11 w-11 shrink-0 rounded-full bg-brandDark text-brandYellow grid place-items-center font-black text-sm">{initials(c.name)}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black text-ink truncate">{c.name}</span>
                    {c.repeat && <span className="text-[10px] font-black uppercase tracking-wide rounded-full bg-brandYellow/25 text-ink px-2 py-0.5">Repeat</span>}
                  </div>
                  {pv1 && tagOf(c) && <div className="mt-1.5"><span className="inline-block text-[10px] font-semibold rounded-md bg-brandDark/[0.06] text-ink/70 px-2 py-0.5">{tagOf(c)}</span></div>}
                  <div className="text-[11px] font-semibold text-ink/45 mt-1.5">
                    {c.phone && <span className="tabular-nums">{mask(c.phone)}</span>}
                    {pv1 && custLead(c)?.at && <span>{c.phone ? ' · ' : ''}First lead {fmtD(custLead(c)?.at)}</span>}
                  </div>
                </div>
                <div className="text-right shrink-0 flex flex-col items-end">
                  <div className="text-base font-black text-ink tabular-nums">{inr(c.total)}</div>
                  <div className="text-[11px] text-ink/40">{(c.purchases || []).length} purchase{(c.purchases || []).length > 1 ? 's' : ''}</div>
                  {pv1 && c.phone && canSeePhone && (
                    <div className="mt-1.5 flex items-center justify-end gap-1.5">
                      <a href={`tel:${c.phone}`} className="grid place-items-center h-8 w-8 rounded-lg border border-ink/10 bg-brandDark/5" title="Call"><Phone className="w-3.5 h-3.5 text-ink/80" strokeWidth={2.4} /></a>
                      {waLink(c.phone) && <a href={waLink(c.phone)} target="_blank" rel="noopener noreferrer" className="grid place-items-center h-8 w-8 rounded-lg bg-emerald-500 text-white" title="WhatsApp"><MessageCircle className="w-3.5 h-3.5" strokeWidth={2.4} /></a>}
                    </div>
                  )}
                </div>
              </div>
              {(c.purchases || []).length > 0 && (
                <div className="mt-2.5 grid gap-1 border-t border-ink/10 pt-2.5">
                  {[...c.purchases].sort((a, b) => (b.date || '').localeCompare(a.date || '')).map((p, i) => (
                    <div key={i} className="flex items-center justify-between text-xs">
                      <span className="text-ink/60 truncate">{p.item || 'Purchase'} <span className="text-ink/35">· {p.date}</span></span>
                      <span className="font-bold text-ink tabular-nums">{inr(p.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
              {canAddSale && onAddSale && (
                <button type="button" onClick={() => openSale(c)} className="mt-2.5 self-start inline-flex items-center gap-1 rounded-lg bg-brandDark/[0.06] hover:bg-brandDark/10 text-ink text-xs font-bold px-3 py-1.5">
                  <span className="text-sm leading-none">+</span> Add sale
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Add repeat sale modal */}
      {saleFor && onAddSale && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-black/50 p-4" onClick={() => setSaleFor(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-cardbg p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-black text-ink">Add a sale</h3>
            <p className="text-xs text-ink/50 mb-3">For {saleFor.name}. Adds to their total and marks them Repeat.</p>
            <div className="grid gap-3">
              <label className="grid gap-1"><span className="text-xs font-bold text-ink/60">Amount (₹) <span className="text-rose-500">*</span></span>
                <input value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" placeholder="e.g. 5000" className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" autoFocus /></label>
              <label className="grid gap-1"><span className="text-xs font-bold text-ink/60">Date <span className="text-rose-500">*</span></span>
                <input type="date" value={dt} onChange={(e) => setDt(e.target.value)} className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" /></label>
              <label className="grid gap-1"><span className="text-xs font-bold text-ink/60">What they bought <span className="font-medium text-ink/35">(optional)</span></span>
                <input value={itm} onChange={(e) => setItm(e.target.value)} placeholder={taf ? cpack.itemPh : "e.g. Repeat order"} className="w-full rounded-xl border-2 border-ink/10 px-3 py-2.5 text-sm" /></label>
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setSaleFor(null)} className="text-sm font-semibold text-ink/60 px-3 py-2">Cancel</button>
              <button type="button" disabled={!(Number(amt) > 0) || !dt} onClick={() => { const c = saleFor; const a = Number(amt); setSaleFor(null); if (c && a > 0 && dt) onAddSale(c.id, { amount: a, date: dt, item: itm.trim() }); }} className="text-sm font-bold rounded-xl bg-brandDark text-brandBg px-4 py-2 disabled:opacity-40">Save sale</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ calendar */

function CalendarTab({ plans, todayKey, onAct, leads = [], invoices = [], businessType, showPayments = true, onGoLeads, onGoFinances }: { plans: PortalPlan[]; todayKey: string; onAct: (id: string, patch: Partial<PortalPlan>) => void; leads?: PortalLead[]; invoices?: PortalInvoice[]; businessType?: string; isOwner?: boolean; showPayments?: boolean; onGoLeads?: () => void; onGoFinances?: () => void }) {
  const [month, setMonth] = useState(() => todayKey.slice(0, 7));
  const [showAppts, setShowAppts] = useState(true);
  const [showPays, setShowPays] = useState(true);
  const [showFu, setShowFu] = useState(true);
  // Step 9: appointment / site-visit entries from leads, for the current month.
  const dateKey = stage3DateKey(businessType);
  const apptWordCal = businessType === 'realestate' ? 'site visit' : businessType === 'coaching' ? 'demo' : 'appointment';
  // Phase 9a: clear status for each visit (upcoming / visited / not-visited / no-show / rescheduled).
  const visitStatus = (l: PortalLead, when: string) => {
    if (l.visit?.done) return { text: '✓ Visited', cls: 'text-emerald-700' };
    if (l.visit?.status === 'noshow') return { text: '✗ Did not come', cls: 'text-rose-600' };
    if (l.visit?.status === 'rescheduled') return { text: '↻ Rescheduled', cls: 'text-amber-700' };
    const day = (when || '').slice(0, 10);
    if (day && day < todayKey && l.status !== 'Closed Won') return { text: '⚠ Not visited', cls: 'text-rose-600' };
    return { text: apptWordCal, cls: 'text-ink/50' };
  };
  const apptEvents = useMemo(() => leads
    .map((l) => ({ l, when: l.details?.[dateKey] || '' }))
    .filter((x) => x.when && x.when.slice(0, 7) === month)
    .sort((a, b) => a.when.localeCompare(b.when)), [leads, month, dateKey]);
  // Phase 9b: follow-up reminders on the one calendar.
  const fuEvents = useMemo(() => leads
    .map((l) => ({ l, when: l.nextFollowUp || '' }))
    .filter((x) => x.when && x.when.slice(0, 7) === month && x.l.status !== 'Closed Won' && x.l.status !== 'Closed Lost')
    .sort((a, b) => a.when.localeCompare(b.when)), [leads, month]);
  // Payment entries: invoices due / paid this month (owner only).
  const payEvents = useMemo(() => (showPayments ? invoices
    .map((inv) => ({ inv, when: (inv.dueDate || '').slice(0, 10) }))
    .filter((x) => x.when && x.when.slice(0, 7) === month)
    .sort((a, b) => a.when.localeCompare(b.when)) : []), [invoices, month, showPayments]);
  const fmtDT = (d?: string) => { if (!d) return ''; const x = new Date(d); return isNaN(x.getTime()) ? d : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); };
  const [filter, setFilter] = useState<'all' | 'approve'>(() => (plans.some(needsApproval) ? 'approve' : 'all'));
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [y, m] = month.split('-').map(Number);
  const label = new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const shift = (n: number) => {
    const d = new Date(y, m - 1 + n, 1);
    setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
    setOpenDay(null);
  };
  // Colour each content piece by its status, for the grid + legend.
  const statusColor = (p: PortalPlan) => (p.status === 'Done' ? 'bg-emerald-500' : needsApproval(p) ? 'bg-amber-500' : p.status === 'Approved' ? 'bg-sky-500' : 'bg-brandDark/35');
  const list = useMemo(
    () =>
      (filter === 'approve' ? plans.filter(needsApproval) : plans.filter((p) => p.date.startsWith(month))).sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99'))),
    [plans, month, filter],
  );
  const waitingCount = plans.filter(needsApproval).length;
  const monthPlans = plans.filter((p) => p.date.startsWith(month));
  const doneCount = monthPlans.filter((p) => p.status === 'Done').length;
  // Deliverable tracker: committed = items planned this month; leftover (not posted)
  // carries into next month, so the client never loses paid-for content.
  const notDone = (p: PortalPlan) => p.status !== 'Done';
  const willGoCount = monthPlans.filter((p) => notDone(p) && p.date >= todayKey).length;   // scheduled, still coming
  const leftCount = monthPlans.filter((p) => notDone(p) && p.date < todayKey).length;       // past date, not posted → carries forward
  const carriedIn = plans.filter((p) => notDone(p) && p.date.slice(0, 7) < month).length;   // pending from earlier months
  const target = monthPlans.length + carriedIn;
  const pct = target ? Math.round((doneCount / target) * 100) : 0;

  return (
    <div className="grid grid-cols-1 gap-4">
      {/* Header */}
      <div>
        <h2 className="text-2xl font-black">Calendar</h2>
        <p className="text-sm font-medium text-ink/55">Your content, appointments, follow-ups{showPayments ? ' and payments' : ''} — all in one place.</p>
      </div>

      {/* Step 9 / Phase 9: appointments + follow-ups + payments for the current month */}
      {(apptEvents.length > 0 || fuEvents.length > 0 || payEvents.length > 0) && (
        <div className="rounded-3xl bg-cardbg border-2 border-ink/10 p-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="font-black text-ink">This month</h3>
            <div className="flex gap-1.5 flex-wrap">
              <button type="button" onClick={() => setShowAppts((v) => !v)} className={`text-xs font-bold rounded-full px-3 py-1.5 border-2 transition ${showAppts ? 'border-violet-400 bg-violet-50 text-violet-700' : 'border-ink/10 text-ink/40'}`}>● {apptWordCal === 'site visit' ? 'Site visits' : apptWordCal === 'demo' ? 'Demos' : 'Appointments'}</button>
              <button type="button" onClick={() => setShowFu((v) => !v)} className={`text-xs font-bold rounded-full px-3 py-1.5 border-2 transition ${showFu ? 'border-amber-400 bg-amber-50 text-amber-700' : 'border-ink/10 text-ink/40'}`}>● Follow-ups</button>
              {showPayments && <button type="button" onClick={() => setShowPays((v) => !v)} className={`text-xs font-bold rounded-full px-3 py-1.5 border-2 transition ${showPays ? 'border-emerald-400 bg-emerald-50 text-emerald-700' : 'border-ink/10 text-ink/40'}`}>● Payments</button>}
            </div>
          </div>
          <div className="mt-3 grid gap-2">
            {showAppts && apptEvents.map(({ l, when }) => {
              const vs = visitStatus(l, when);
              const miss = vs.text === '⚠ Not visited' || vs.text === '✗ Did not come';
              return (
                <button key={'a' + l.id} type="button" onClick={onGoLeads} className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left ${miss ? 'border-rose-200 bg-rose-50/50' : 'border-violet-200 bg-violet-50/50'}`}>
                  <span className="min-w-0 truncate"><span className="font-bold text-ink">{l.name}</span> <span className={`text-xs ${vs.cls}`}>· {vs.text}</span></span>
                  <span className={`text-xs font-bold shrink-0 ${miss ? 'text-rose-600' : 'text-violet-700'}`}>{fmtDT(when)}</span>
                </button>
              );
            })}
            {showFu && fuEvents.map(({ l, when }) => {
              const overdue = (when || '').slice(0, 10) < todayKey;
              return (
                <button key={'f' + l.id} type="button" onClick={onGoLeads} className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left ${overdue ? 'border-rose-200 bg-rose-50/50' : 'border-amber-200 bg-amber-50/50'}`}>
                  <span className="min-w-0 truncate"><span className="font-bold text-ink">{l.name}</span> <span className={`text-xs ${overdue ? 'text-rose-600' : 'text-amber-700'}`}>· follow-up{overdue ? ' (overdue)' : ''}</span></span>
                  <span className={`text-xs font-bold shrink-0 ${overdue ? 'text-rose-600' : 'text-amber-700'}`}>{fmtDT(when)}</span>
                </button>
              );
            })}
            {showPays && payEvents.map(({ inv, when }) => (
              <button key={'p' + inv.id} type="button" onClick={onGoFinances} className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-left">
                <span className="min-w-0 truncate"><span className="font-bold text-ink">Invoice {inv.number}</span> <span className="text-xs text-ink/50">· {inv.status}</span></span>
                <span className="text-xs font-bold text-emerald-700 shrink-0">₹{(inv.due || inv.total || 0).toLocaleString('en-IN')} · {fmtDT(when)}</span>
              </button>
            ))}
            {!(showAppts && apptEvents.length) && !(showFu && fuEvents.length) && !(showPays && payEvents.length) && <p className="text-sm text-ink/40">Nothing to show — toggle a filter above.</p>}
          </div>
        </div>
      )}

      {/* Monthly deliverable tracker */}
      <div className="rounded-3xl bg-brandDark text-brandBg p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <p className="text-xs font-black uppercase tracking-widest text-brandYellow">This month&apos;s content</p>
          <span className="text-xs font-bold text-brandBg/55">{label}</span>
        </div>
        <div className="mt-1.5 flex items-end gap-2">
          <p className="text-3xl font-black leading-none">{doneCount}<span className="text-xl text-brandBg/45">/{target}</span></p>
          <p className="mb-0.5 text-sm font-semibold text-brandBg/60">published</p>
        </div>
        <div className="mt-3 h-2.5 rounded-full bg-canvas/15 overflow-hidden"><div className="h-full rounded-full bg-brandYellow transition-all" style={{ width: `${pct}%` }} /></div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-canvas/10 py-2"><p className="text-lg font-black leading-none text-emerald-300">{doneCount}</p><p className="text-[10px] font-bold uppercase tracking-wide text-brandBg/55 mt-1">Published</p></div>
          <div className="rounded-xl bg-canvas/10 py-2"><p className="text-lg font-black leading-none text-sky-300">{willGoCount}</p><p className="text-[10px] font-bold uppercase tracking-wide text-brandBg/55 mt-1">Will go</p></div>
          <div className="rounded-xl bg-canvas/10 py-2"><p className="text-lg font-black leading-none text-amber-300">{leftCount}</p><p className="text-[10px] font-bold uppercase tracking-wide text-brandBg/55 mt-1">Left</p></div>
        </div>
        {carriedIn > 0 && <p className="mt-3 inline-flex items-start gap-1.5 text-xs font-semibold text-brandBg/75"><Plus className="w-3.5 h-3.5 mt-0.5 shrink-0 text-brandYellow" strokeWidth={2.6} /> {carriedIn} piece{carriedIn > 1 ? 's' : ''} carried over from last month, added to this month&apos;s count.</p>}
        {leftCount > 0 && <p className="mt-1.5 inline-flex items-start gap-1.5 text-xs font-semibold text-amber-200"><Clock className="w-3.5 h-3.5 mt-0.5 shrink-0" strokeWidth={2.6} /> {leftCount} not posted yet — {leftCount > 1 ? 'these carry' : 'this carries'} into next month, so you never lose content you&apos;ve paid for.</p>}
        {waitingCount > 0 && <button type="button" onClick={() => { setView('list'); setFilter('approve'); }} className="mt-3 w-full rounded-xl bg-brandYellow text-ink text-sm font-black py-2.5 inline-flex items-center justify-center gap-1.5"><Clock className="w-4 h-4" strokeWidth={2.6} /> {waitingCount} waiting for your approval</button>}
      </div>

      {/* Controls: Calendar / List view toggle · (list filter) · month nav */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex bg-cardbg border-2 border-ink/10 rounded-2xl p-1">
          <button type="button" onClick={() => setView('grid')} className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-sm font-bold transition ${view === 'grid' ? 'bg-brandDark text-white' : 'text-ink/55'}`}><Calendar className="w-3.5 h-3.5" strokeWidth={2.4} /> Calendar</button>
          <button type="button" onClick={() => setView('list')} className={`rounded-xl px-3.5 py-1.5 text-sm font-bold transition ${view === 'list' ? 'bg-brandDark text-white' : 'text-ink/55'}`}>List</button>
        </div>
        {view === 'list' && (
          <div className="flex bg-cardbg border-2 border-ink/10 rounded-2xl p-1">
            <button type="button" onClick={() => setFilter('all')} className={`rounded-xl px-3 py-1.5 text-sm font-bold transition ${filter === 'all' ? 'bg-brandDark text-white' : 'text-ink/55'}`}>All</button>
            <button type="button" onClick={() => setFilter('approve')} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-bold transition ${filter === 'approve' ? 'bg-brandDark text-white' : 'text-ink/55'}`}><Clock className="w-3.5 h-3.5" strokeWidth={2.4} /> Need OK{waitingCount > 0 ? ` ${waitingCount}` : ''}</button>
          </div>
        )}
        {(view === 'grid' || filter === 'all') && (
          <div className="ml-auto flex items-center gap-1">
            <button type="button" onClick={() => shift(-1)} className="w-9 h-9 rounded-xl bg-cardbg border-2 border-ink/10 font-black" aria-label="Previous month">‹</button>
            <span className="font-black text-sm text-ink text-center min-w-[112px]">{label}</span>
            <button type="button" onClick={() => shift(1)} className="w-9 h-9 rounded-xl bg-cardbg border-2 border-ink/10 font-black" aria-label="Next month">›</button>
          </div>
        )}
      </div>

      {view === 'grid' ? (
        <MonthGrid month={month} monthPlans={monthPlans} todayKey={todayKey} statusColor={statusColor} onOpenDay={setOpenDay} />
      ) : (
        <>
          {list.length === 0 && (
            <p className="rounded-3xl bg-cardbg border-2 border-ink/10 p-6 text-center font-semibold text-ink/60">
              {filter === 'approve' ? '🎉 Nothing waiting. All caught up!' : 'Nothing planned this month yet.'}
            </p>
          )}
          <div className="grid gap-3">
            {list.map((p) => (
              <PlanCard key={p.id} p={p} todayKey={todayKey} onAct={onAct} />
            ))}
          </div>
        </>
      )}

      {/* Day detail popup */}
      {openDay && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setOpenDay(null)}>
          <div className="w-full sm:max-w-md bg-canvas rounded-t-3xl sm:rounded-3xl p-4 shadow-2xl max-h-[82vh] overflow-y-auto" onClick={(e) => e.stopPropagation()} style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-black text-ink">{new Date(openDay).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
              <button type="button" onClick={() => setOpenDay(null)} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full bg-brandDark/5 text-ink/50 font-bold">✕</button>
            </div>
            <div className="grid gap-3">
              {monthPlans.filter((p) => p.date === openDay).map((p) => <PlanCard key={p.id} p={p} todayKey={todayKey} onAct={onAct} />)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// A real month grid: every date of the month, with its content shown as
// colour-coded chips (desktop) or dots (mobile). Tapping a day opens its posts.
function MonthGrid({ month, monthPlans, todayKey, statusColor, onOpenDay }: { month: string; monthPlans: PortalPlan[]; todayKey: string; statusColor: (p: PortalPlan) => string; onOpenDay: (dateKey: string) => void }) {
  const [yy, mm] = month.split('-').map(Number);
  const firstDow = new Date(yy, mm - 1, 1).getDay();
  const daysInMonth = new Date(yy, mm, 0).getDate();
  const byDay: Record<number, PortalPlan[]> = {};
  for (const p of monthPlans) { const dd = Number(p.date.slice(8, 10)); (byDay[dd] ||= []).push(p); }
  const cells: (number | null)[] = [...Array(firstDow).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  const dows = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  return (
    <div className="rounded-3xl bg-cardbg border-2 border-ink/10 p-2.5 sm:p-4 shadow-card">
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5 mb-1">
        {dows.map((d, i) => <div key={i} className="text-center text-[10px] sm:text-xs font-black uppercase tracking-wide text-ink/35 py-1">{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {cells.map((d, i) => {
          if (d === null) return <div key={i} />;
          const key = `${month}-${pad(d)}`;
          const items = byDay[d] || [];
          const isToday = key === todayKey;
          return (
            <button key={i} type="button" disabled={!items.length} onClick={() => items.length && onOpenDay(key)} className={`min-h-[50px] sm:min-h-[88px] rounded-lg sm:rounded-xl border p-1 sm:p-1.5 flex flex-col text-left transition ${isToday ? 'border-brandYellow bg-brandYellow/10' : 'border-ink/[0.08] bg-cardbg'} ${items.length ? 'hover:border-ink/25 cursor-pointer' : 'opacity-50'}`}>
              <span className={`text-[10px] sm:text-xs font-bold ${isToday ? 'text-ink' : 'text-ink/45'}`}>{d}</span>
              {items.length > 0 && (
                <div className="mt-auto">
                  <div className="hidden sm:grid gap-0.5">
                    {items.slice(0, 3).map((p) => <span key={p.id} className={`truncate rounded px-1 py-0.5 text-[9px] font-bold text-white ${statusColor(p)}`}>{p.title}</span>)}
                    {items.length > 3 && <span className="text-[9px] font-bold text-ink/40 px-1">+{items.length - 3} more</span>}
                  </div>
                  <div className="flex sm:hidden flex-wrap gap-0.5">
                    {items.slice(0, 4).map((p) => <span key={p.id} className={`h-1.5 w-1.5 rounded-full ${statusColor(p)}`} />)}
                    {items.length > 4 && <span className="text-[8px] font-bold text-ink/40">+{items.length - 4}</span>}
                  </div>
                </div>
              )}
            </button>
          );
        })}
      </div>
      {/* Legend */}
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[10px] sm:text-[11px] font-bold text-ink/55">
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Published</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-sky-500" /> Scheduled</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" /> Need OK</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-brandDark/35" /> Planned</span>
      </div>
    </div>
  );
}

function PlanCard({ p, todayKey, onAct }: { p: PortalPlan; todayKey: string; onAct: (id: string, patch: Partial<PortalPlan>) => void }) {
  const [mode, setMode] = useState<'idle' | 'change'>('idle');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const b = badge(p);
  const canAct = isContent(p.kind) && (p.status === 'Idea' || p.status === 'Making');
  const need = needsApproval(p);
  const d = new Date(`${p.date}T00:00`);
  const dayNum = d.getDate();
  const wd = d.toLocaleDateString('en-IN', { weekday: 'short' });
  const isToday = p.date === todayKey;

  const send = async (action: 'approve' | 'change') => {
    if (action === 'change' && !comment.trim()) return setError('Please write what change you want.');
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/portal/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ planId: p.id, action, comment: comment.trim() }) });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && json.ok) {
        onAct(p.id, action === 'approve' ? { status: 'Approved', changeRequested: undefined, clientComment: comment.trim() || undefined } : { changeRequested: true, clientComment: comment.trim() });
        setMode('idle');
        setComment('');
      } else if (res.status === 401) window.location.reload();
      else setError(json.error || 'That did not work. Please try again.');
    } catch {
      setError('Please check your internet and try again.');
    }
    setBusy(false);
  };

  return (
    <div className={`rounded-2xl border-2 p-4 ${need ? 'bg-brandYellow/[0.06] border-brandYellow' : 'bg-cardbg border-ink/10'}`}>
      <div className="flex items-center gap-4 flex-wrap">
        <div className="w-11 text-center shrink-0">
          <p className={`text-xl font-black leading-none ${isToday ? 'text-emerald-600' : ''}`}>{dayNum}</p>
          <p className="text-[10px] font-bold text-ink/45 uppercase mt-0.5">{isToday ? 'Today' : wd}</p>
        </div>
        <span className="grid place-items-center h-14 w-14 rounded-xl bg-gradient-to-br from-brandSurface to-brandDark text-2xl shrink-0">{EMOJI[p.kind] || '📌'}</span>
        <div className="flex-1 min-w-[150px]">
          <p className="font-black leading-snug">{p.title}</p>
          <p className="text-xs text-ink/50">
            {p.kind}
            {p.platforms.length && isContent(p.kind) ? ` · ${p.platforms.join(', ')}` : ''}
            {p.time ? ` · ${time12(p.time)}` : ''}
          </p>
          <span className={`mt-1.5 inline-block rounded-full px-2.5 py-1 text-[11px] font-bold ${b.cls}`}>{b.text}</span>
        </div>
        <div className="flex flex-wrap gap-2 ml-auto">
          {p.previewUrl && (
            <a href={p.previewUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-xl bg-cardbg border-2 border-ink/15 px-3.5 py-2 text-sm font-bold"><ExternalLink className="w-4 h-4" strokeWidth={2.4} /> See design</a>
          )}
          {canAct && mode === 'idle' && (
            <>
              <button type="button" disabled={busy} onClick={() => send('approve')} className="inline-flex items-center gap-1.5 rounded-xl bg-brandYellow text-ink px-4 py-2 text-sm font-bold disabled:opacity-50"><Check className="w-4 h-4" strokeWidth={2.6} /> {busy ? '…' : 'Approve'}</button>
              <button type="button" disabled={busy} onClick={() => setMode('change')} className="inline-flex items-center gap-1.5 rounded-xl bg-cardbg border-2 border-ink/15 text-ink px-4 py-2 text-sm font-bold"><PenLine className="w-4 h-4" strokeWidth={2.4} /> Request change</button>
            </>
          )}
        </div>
      </div>
      {p.clientComment && (
        <p className="mt-3 rounded-xl bg-canvas px-3 py-2 text-sm">
          <b>Your note:</b> {p.clientComment}
        </p>
      )}
      {mode === 'change' && (
        <div className="mt-3 grid gap-2">
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} maxLength={500} placeholder="Jaise: text bada karo, offer ₹999 likho, photo badlo…" className="w-full rounded-xl border-2 border-ink/15 px-3 py-2 font-semibold outline-none focus:border-brandYellow" />
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => send('change')} className="rounded-xl bg-brandDark text-white px-4 py-2 text-sm font-bold disabled:opacity-50">
              {busy ? 'Sending…' : 'Send to team'}
            </button>
            <button type="button" onClick={() => setMode('idle')} className="rounded-xl border-2 border-ink/15 px-4 py-2 text-sm font-bold">
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-sm font-bold text-red-600">{error}</p>}
    </div>
  );
}

/* ------------------------------------------------------------ payments */

function PaymentsTab({ data }: { data: PortalSnapshot }) {
  const list = [...data.invoices].sort((a, b) => b.issueDate.localeCompare(a.issueDate));
  const totalBilled = data.invoices.reduce((a, i) => a + i.total, 0);
  const totalPaid = data.invoices.reduce((a, i) => a + i.paid, 0);
  const totalDue = data.invoices.reduce((a, i) => a + Math.max(0, i.due), 0);
  const upi = (amount: number, number: string) =>
    `upi://pay?pa=${encodeURIComponent(data.upiId)}&pn=${encodeURIComponent('Techinfigo')}&am=${amount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Invoice ${number}`)}`;
  const MODE_EMOJI: Record<string, string> = { UPI: '📲', 'Bank Transfer': '🏦', Cash: '💵', Cheque: '🧾', 'Credit Card': '💳', Other: '•' };
  return (
    <div className="grid grid-cols-1 gap-4">
      <h2 className="text-2xl font-black">Finances</h2>
      {/* Summary */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl bg-cardbg border border-ink/[0.08] p-4 shadow-card flex flex-col gap-2"><span className="h-1.5 w-6 rounded-full bg-brandDark/20" /><p className="text-xl sm:text-[26px] font-black leading-none tracking-tight">{inr(totalBilled)}</p><p className="text-[11px] font-bold uppercase tracking-wide text-ink/40">Total billed</p></div>
        <div className="rounded-2xl bg-cardbg border border-ink/[0.08] p-4 shadow-card flex flex-col gap-2"><span className="h-1.5 w-6 rounded-full bg-emerald-500" /><p className="text-xl sm:text-[26px] font-black leading-none tracking-tight text-emerald-600">{inr(totalPaid)}</p><p className="text-[11px] font-bold uppercase tracking-wide text-ink/40">Paid</p></div>
        <div className="rounded-2xl bg-cardbg border border-ink/[0.08] p-4 shadow-card flex flex-col gap-2"><span className="h-1.5 w-6 rounded-full bg-brandYellow" /><p className={`text-xl sm:text-[26px] font-black leading-none tracking-tight ${totalDue > 0 ? 'text-rose-600' : 'text-ink'}`}>{inr(totalDue)}</p><p className="text-[11px] font-bold uppercase tracking-wide text-ink/40">Due now</p></div>
      </div>
      {list.length === 0 && <p className="rounded-3xl bg-cardbg border-2 border-ink/10 p-6 text-center font-semibold text-ink/60">No invoices yet.</p>}
      <div className="grid gap-3">
        {list.map((i) => {
          const paid = i.due <= 0.5;
          return (
            <div key={i.id} className={`rounded-2xl border-2 p-4 ${paid ? 'bg-cardbg border-ink/10' : 'bg-red-50/40 border-red-200'}`}>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[150px]">
                  <p className="font-black text-sm flex items-center gap-1.5 flex-wrap">Invoice {i.number}
                    <span className={`inline-flex items-center rounded-md text-[10px] font-bold px-1.5 py-0.5 ${i.gst ? 'bg-emerald-100 text-emerald-700' : 'bg-brandDark/5 text-ink/45'}`}>{i.gst ? `GST${i.taxRate ? ` ${i.taxRate}%` : ''}` : 'No GST'}</span>
                  </p>
                  <p className="text-xs text-ink/50">Billed {niceDay(i.issueDate)}{!paid && i.dueDate ? ` · due ${niceDay(i.dueDate)}` : ''}</p>
                </div>
                <div className="text-right">
                  <p className="font-black text-lg leading-none whitespace-nowrap">{inr(i.total)}</p>
                  <p className="text-[11px] font-semibold text-ink/50 mt-0.5 whitespace-nowrap">Paid {inr(i.paid)}{i.due > 0.5 ? ` · Due ${inr(i.due)}` : ''}</p>
                </div>
                <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${paid ? 'bg-emerald-100 text-emerald-800' : i.status === 'Overdue' ? 'bg-red-100 text-red-800' : 'bg-brandYellow/30 text-ink'}`}>
                  {paid ? <><Check className="w-3.5 h-3.5" strokeWidth={2.6} /> Paid</> : <><span className="h-1.5 w-1.5 rounded-full bg-current" /> {i.status === 'Overdue' ? 'Overdue' : 'Due'}</>}
                </span>
                {!paid && data.upiId && (
                  <a href={upi(i.due, i.number)} className="inline-flex items-center gap-1.5 rounded-xl bg-brandYellow text-ink font-black px-4 py-2.5 text-sm"><CreditCard className="w-4 h-4" strokeWidth={2.4} /> Pay with UPI</a>
                )}
              </div>
              {i.payments && i.payments.length > 0 ? (
                <div className="mt-3 border-t border-ink/[0.06] pt-2.5 grid gap-1.5">
                  {i.payments.map((p, k) => (
                    <div key={k} className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-ink/60">{MODE_EMOJI[p.mode] || '•'} Paid by {p.mode}{p.date ? ` · ${niceDay(p.date)}` : ''}</span>
                      <span className="font-bold text-emerald-600">{inr(p.amount)}</span>
                    </div>
                  ))}
                </div>
              ) : paid && i.paidDate ? (
                <p className="mt-2.5 border-t border-ink/[0.06] pt-2 text-xs font-semibold text-emerald-600">✓ Paid on {niceDay(i.paidDate)}</p>
              ) : null}
            </div>
          );
        })}
      </div>
      {data.upiId && <p className="text-center text-xs text-ink/50">UPI ID: <b>{data.upiId}</b> · After paying, please WhatsApp us the screenshot 🙏</p>}
    </div>
  );
}

/* ------------------------------------------------------------ documents */

function DocsTab({ data }: { data: PortalSnapshot }) {
  return (
    <div className="grid grid-cols-1 gap-4">
      <h2 className="text-2xl font-black">Documents</h2>
      {data.docs.length === 0 && <p className="rounded-3xl bg-cardbg border-2 border-ink/10 p-6 text-center font-semibold text-ink/60">No documents yet. Proposals, agreements and reports will show here.</p>}
      <div className="grid gap-3">
        {data.docs.map((d, i) => (
          <div key={i} className="flex items-center gap-4 rounded-2xl bg-cardbg border-2 border-ink/10 p-4">
            <span className="grid place-items-center h-11 w-11 rounded-xl bg-brandYellow/20 text-ink shrink-0"><FileText className="w-5 h-5" strokeWidth={2.2} /></span>
            <div className="flex-1 min-w-0">
              <p className="font-black text-sm truncate">{d.title}</p>
              {d.date && <p className="text-xs text-ink/50">{niceDay(d.date)}</p>}
            </div>
            <a href={d.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-xl bg-brandDark text-white text-sm font-bold px-4 py-2 shrink-0"><ExternalLink className="w-4 h-4" strokeWidth={2.4} /> View</a>
            <a href={d.url} download target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-xl bg-cardbg border-2 border-ink/15 text-ink/70 text-sm font-bold px-3 py-2 shrink-0"><Download className="w-4 h-4" strokeWidth={2.4} /></a>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ integrations */

function IntegrationsTab({ data, webhookToken }: { data: PortalSnapshot; webhookToken?: string }) {
  const [copied, setCopied] = useState(false);
  const [copiedMail, setCopiedMail] = useState(false);
  const hookUrl = webhookToken ? `https://www.techinfigo.com/api/hooks/in/${webhookToken}` : '';
  const leadEmail = webhookToken ? `leads+${webhookToken}@techinfigo.com` : '';
  const copy = async () => { try { await navigator.clipboard.writeText(hookUrl); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ } };
  const copyMail = async () => { try { await navigator.clipboard.writeText(leadEmail); setCopiedMail(true); setTimeout(() => setCopiedMail(false), 1500); } catch { /* ignore */ } };
  const apps: { name: string; desc: string; badge: string }[] = [
    { name: 'Instagram', desc: 'Let us post, run ads and pull insights from your Instagram.', badge: 'IG' },
    { name: 'Google Business Profile', desc: 'Manage reviews and Google Maps posts.', badge: 'G' },
    { name: 'WhatsApp Business', desc: 'Auto-reply and chat with leads in one place.', badge: 'W' },
  ];
  return (
    <div className="grid grid-cols-1 gap-4">
      <div>
        <h2 className="text-xl sm:text-2xl font-black">Capture leads &amp; connect accounts</h2>
        <p className="text-sm font-medium text-ink/55">Send every enquiry from your website and ads straight into your Leads — automatically.</p>
      </div>

      {/* Lead capture webhook */}
      <div className="rounded-3xl bg-brandDark text-brandBg p-5 sm:p-6 shadow-xl">
        <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-brandYellow"><Blocks className="w-4 h-4" strokeWidth={2.4} /> Your lead-capture link (webhook)</p>
        <p className="mt-1.5 font-medium text-brandBg/60 text-sm">Paste this link into your website form tool or your Meta Lead Ads (via Zapier). Every new lead lands here on its own.</p>
        {hookUrl ? (
          <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-2">
            <code className="flex-1 min-w-0 rounded-xl bg-brandSurface/80 ring-1 ring-brandBg/10 px-3 py-2.5 text-xs sm:text-sm text-brandBg overflow-x-auto whitespace-nowrap">{hookUrl}</code>
            <button type="button" onClick={copy} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brandYellow text-ink font-black px-4 py-2.5 text-sm shrink-0 w-full sm:w-auto">{copied ? <><Check className="w-4 h-4" strokeWidth={2.6} /> Copied</> : <><Download className="w-4 h-4" strokeWidth={2.4} /> Copy link</>}</button>
          </div>
        ) : (
          <p className="mt-3 rounded-xl bg-brandSurface/80 px-3 py-2.5 text-sm text-brandBg/70">Your link is being set up — refresh in a moment, or <a className="underline font-bold" href={whatsappUrl('Hello, I need my lead-capture webhook link.')} target="_blank" rel="noopener noreferrer">WhatsApp us</a>.</p>
        )}
      </div>

      {/* How to use it */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl bg-cardbg border-2 border-ink/10 p-4">
          <p className="flex items-center gap-2 font-black"><span className="grid place-items-center h-8 w-8 rounded-lg bg-brandDark text-brandYellow text-sm">🌐</span> Website form</p>
          <p className="mt-2 text-sm text-ink/60">In your form tool (WordPress, Elementor, Shopify, etc.) add a <b>Webhook</b> action and paste the link above. Send <b>name</b>, <b>phone</b>, <b>email</b>.</p>
        </div>
        <div className="rounded-2xl bg-cardbg border-2 border-ink/10 p-4">
          <p className="flex items-center gap-2 font-black"><span className="grid place-items-center h-8 w-8 rounded-lg bg-brandDark text-brandYellow text-sm">f</span> Meta (FB / Instagram) ads</p>
          <p className="mt-2 text-sm text-ink/60">In <b>Zapier</b>: Facebook Lead Ads → <b>Webhooks POST</b> → paste the link above. Your ad leads arrive here instantly. Need help? <a className="font-bold underline" href={whatsappUrl('Hello, I want to connect Meta ads to my portal.')} target="_blank" rel="noopener noreferrer">WhatsApp us</a>.</p>
        </div>
      </div>

      {/* Listing-site leads by email */}
      <div className="rounded-3xl bg-cardbg border-2 border-ink/10 p-5 sm:p-6">
        <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-ink/45"><Mail className="w-4 h-4" strokeWidth={2.4} /> Leads from IndiaMART, JustDial, 99acres, MagicBricks</p>
        <p className="mt-1.5 font-medium text-ink/60 text-sm">These sites email you every lead. Forward those emails to the address below and each one becomes a lead here automatically — name, phone and all.</p>
        {leadEmail ? (
          <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-2">
            <code className="flex-1 min-w-0 rounded-xl bg-brandDark/5 ring-1 ring-brandDark/10 px-3 py-2.5 text-xs sm:text-sm text-ink overflow-x-auto whitespace-nowrap">{leadEmail}</code>
            <button type="button" onClick={copyMail} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brandYellow text-ink font-black px-4 py-2.5 text-sm shrink-0 w-full sm:w-auto">{copiedMail ? <><Check className="w-4 h-4" strokeWidth={2.6} /> Copied</> : <><Download className="w-4 h-4" strokeWidth={2.4} /> Copy address</>}</button>
          </div>
        ) : (
          <p className="mt-3 rounded-xl bg-brandDark/5 px-3 py-2.5 text-sm text-ink/60">Being set up — refresh in a moment.</p>
        )}
        <p className="mt-3 text-xs text-ink/55">Set your lead email to auto-forward here, or add this address as a lead/CC recipient in your IndiaMART, JustDial, 99acres or MagicBricks account. Want us to set it up? <a className="font-bold underline" href={whatsappUrl('Hello, I want to connect my listing-site leads (IndiaMART/JustDial/99acres/MagicBricks) to the portal.')} target="_blank" rel="noopener noreferrer">WhatsApp us</a>.</p>
      </div>

      {/* Other accounts */}
      <div>
        <p className="font-black text-sm text-ink/70 mb-2">Connect your accounts (we set these up for you)</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {apps.map((a) => (
            <div key={a.name} className="rounded-2xl bg-cardbg border-2 border-ink/10 p-4 flex flex-wrap items-center gap-3">
              <span className="grid place-items-center h-11 w-11 rounded-xl bg-brandDark text-brandYellow font-black text-sm shrink-0">{a.badge}</span>
              <div className="flex-1 min-w-[140px]">
                <p className="font-black text-sm">{a.name}</p>
                <p className="text-xs text-ink/55">{a.desc}</p>
              </div>
              <a href={whatsappUrl(`Hello, I want to connect my ${a.name} to ${data.business || 'portal'}.`)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brandYellow text-ink text-sm font-bold px-4 py-2.5 shrink-0 w-full sm:w-auto"><Plus className="w-4 h-4" strokeWidth={2.6} /> Connect</a>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ password */

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const [old, setOld] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  const [ok, setOk] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/portal/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ old, next }) }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as { ok?: boolean; error?: string } | undefined;
    if (res?.ok && json?.ok) {
      setOk(true);
      setMsg('Password badal gaya ✅');
    } else setMsg(json?.error || 'That did not work.');
  };
  const input = 'mt-1 w-full rounded-xl border-2 border-ink/15 px-4 py-3 font-semibold outline-none focus:border-brandYellow';
  return (
    <div className="fixed inset-0 z-30 bg-black/40 grid place-items-center p-4" onClick={onClose}>
      <form onSubmit={save} onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-3xl bg-cardbg p-5 grid gap-3">
        <p className="text-xl font-black">🔑 Change password</p>
        <label className="text-sm font-bold">
          Current password
          <input type="password" value={old} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" className={input} />
        </label>
        <label className="text-sm font-bold">
          New password (6+ letters)
          <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" className={input} />
        </label>
        {msg && <p className={`text-sm font-bold ${ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg}</p>}
        <div className="flex gap-2">
          {!ok && (
            <button type="submit" className="flex-1 rounded-xl bg-brandYellow py-3 font-black">
              Save
            </button>
          )}
          <button type="button" onClick={onClose} className="flex-1 rounded-xl border-2 border-ink/15 py-3 font-bold">
            {ok ? 'Done' : 'Cancel'}
          </button>
        </div>
      </form>
    </div>
  );
}
