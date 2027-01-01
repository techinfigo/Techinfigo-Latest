import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { FieldValue } from 'firebase-admin/firestore';
import { crmDb, isCrmConfigured } from './crm';
import { send, type CrmUser } from './crm-push';

/**
 * Client portal (www.techinfigo.com/portal).
 *
 * The CRM keeps everything; it sends each client only *their* snapshot
 * (calendar, invoices, services, proposal links) to `portals/<clientId>` in the
 * CRM Firestore, which only this server can read. Clients sign in with their
 * phone number and a password Sachin sets in the CRM. Approvals and change
 * requests are written into the snapshot at once (so the client sees them) and
 * queued in `portalActions` for the CRM to pull into its calendar.
 */

export const PORTALS = 'portals';
export const CRM_BUGS = 'crmBugs';

// I1 (fail-closed): a logged-in member whose permissions are missing gets nothing.
const DENY_ALL_PERMS: MemberPerms = { view: false, add: false, edit: false, del: false, download: false, leadScope: 'assigned', changeStage: false, markLost: false, markVisit: false, seeFullPhone: false, settings: false };

export type CrmBug = { id: string; clientId: string; clientName: string; by: string; text: string; status: string; at: number };

/** Phase 11b: a client (or their staff) reports a problem from the portal. */
export async function clientReportBug(clientId: string, text: string, by: string): Promise<'ok' | 'bad'> {
  const t = String(text || '').trim().slice(0, 1000);
  if (!t) return 'bad';
  const snap = await crmDb().collection(PORTALS).doc(clientId).get();
  if (!snap.exists) return 'bad';
  const uid = String(snap.get('uid') || '');
  const snapshot = snap.get('snapshot') as { business?: string } | undefined;
  const clientName = String(snapshot?.business || snap.get('business') || '') || clientId;
  await crmDb().collection(CRM_BUGS).add({ uid, clientId, clientName, by: String(by || 'Client').slice(0, 80), text: t, status: 'open', at: Date.now() });
  return 'ok';
}

/** Phase 11b: the CRM owner lists bug reports for their own clients. */
export async function adminListBugs(user: CrmUser): Promise<CrmBug[]> {
  const q = await crmDb().collection(CRM_BUGS).where('uid', '==', user.uid).limit(300).get();
  return q.docs
    .map((d) => ({ id: d.id, clientId: String(d.get('clientId') || ''), clientName: String(d.get('clientName') || ''), by: String(d.get('by') || ''), text: String(d.get('text') || ''), status: String(d.get('status') || 'open'), at: Number(d.get('at') || 0) }))
    .sort((a, b) => b.at - a.at)
    .slice(0, 100);
}

/** Phase 11b: the owner adds their own bug note from the CRM. */
export async function adminAddBug(user: CrmUser, text: string): Promise<'ok' | 'bad'> {
  const t = String(text || '').trim().slice(0, 1000);
  if (!t) return 'bad';
  await crmDb().collection(CRM_BUGS).add({ uid: user.uid, clientId: '', clientName: 'Me (CRM)', by: user.email || 'Owner', text: t, status: 'open', at: Date.now() });
  return 'ok';
}

/** Phase 11b: the owner marks a bug open / fixed (only their own). */
export async function adminSetBugStatus(user: CrmUser, bugId: string, status: 'open' | 'fixed'): Promise<boolean> {
  const ref = crmDb().collection(CRM_BUGS).doc(String(bugId || '').slice(0, 120));
  const snap = await ref.get();
  if (!snap.exists || String(snap.get('uid')) !== user.uid) return false;
  await ref.update({ status });
  return true;
}
export const PORTAL_ACTIONS = 'portalActions';
export const PORTAL_COOKIE = 'tf_portal';
const SESSION_DAYS = 30;

/* ---------------------------------------------------------------- types */

import type { PortalPlan, PortalLead, PortalSnapshot, ContentStatus, PortalTag } from './portal-types';
import { sendEmail, emailShell } from './email';
import { normalizeStage, PORTAL_STAGES, stagesForType, deriveStageName, stageToStatus, BUSINESS_TEMPLATES, clientStagesV2, clientStageLabel, toClientStageId, clientStageToAgencyStatus, permsForRole, PORTAL_LIMITS_DEFAULT, CLIENT_SETTINGS_DEFAULT, AUTOMATIONS_DEFAULT, stage3DateKey, type PortalStage, type ClientStageId, type MemberRole, type MemberPerms, type PortalLimits, type ClientSettings, type PortalCustomer, type ClientAutomations, type PortalReport } from './portal-types';
export type { PortalPlan, PortalInvoice, PortalService, PortalDoc, PortalLead, PortalSnapshot } from './portal-types';

/* ------------------------------------------------------------- helpers */

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1e9, Math.round(n * 100) / 100)) : 0;
};
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');
// Business-template field values: a small, sanitised string→string map.
const detailsMap = (v: unknown): Record<string, string> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 25)) {
    const key = String(k).slice(0, 40);
    const value = str(val, 200);
    if (key && value) out[key] = value;
  }
  return out;
};
const httpUrl = (v: unknown) => {
  const s = str(v, 500);
  return /^https:\/\/[^\s<>"]+$/i.test(s) ? s : '';
};
const STATUSES = ['Idea', 'Making', 'Approved', 'Done'] as const;
const CONTENT_STATUSES: string[] = ['Draft', 'Sent for approval', 'Approved', 'Change requested', 'Updated'];
const CONTENT = ['Post', 'Reel', 'Story', 'Ad'];
export const isContentKind = (k: string) => CONTENT.includes(k);
export const isClientId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,80}$/.test(v);

/** 10-digit Indian mobile, or null. */
export function cleanPhone(v: unknown): string | null {
  const d = String(v ?? '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}
function checkPassword(password: string, stored: string): boolean {
  const [salt, hash] = (stored || '').split(':');
  if (!salt || !hash || hash.length !== 64) return false;
  const expected = Buffer.from(hash, 'hex');
  return timingSafeEqual(expected, scryptSync(password, salt, expected.length));
}

/** Snapshot from the CRM, cleaned and capped. Only plain text, numbers and https links. */
export function cleanSnapshot(raw: unknown): PortalSnapshot {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const arr = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max) : []) as Record<string, unknown>[];
  return {
    business: str(r.business, 80),
    person: str(r.person, 60),
    plans: arr(r.plans, 400)
      .map((p) => ({
        id: str(p.id, 80),
        date: day(p.date),
        ...(str(p.time, 5) ? { time: str(p.time, 5) } : {}),
        kind: str(p.kind, 12) || 'Other',
        title: str(p.title, 140) || str(p.topic, 140),
        platforms: arr(p.platforms, 8).map((x) => str(x, 20)).filter(Boolean),
        status: (STATUSES as readonly string[]).includes(String(p.status)) ? (p.status as PortalPlan['status']) : 'Idea',
        ...(httpUrl(p.previewUrl) ? { previewUrl: httpUrl(p.previewUrl) } : {}),
        ...(httpUrl(p.postUrl) ? { postUrl: httpUrl(p.postUrl) } : {}),
        ...(str(p.clientComment, 500) ? { clientComment: str(p.clientComment, 500) } : {}),
        ...(p.changeRequested ? { changeRequested: true } : {}),
        // contentCalendarV1: keep the richer content fields (stripped otherwise).
        ...(str(p.format, 16) ? { format: str(p.format, 16) } : {}),
        ...(str(p.topic, 200) ? { topic: str(p.topic, 200) } : {}),
        ...(str(p.hook, 1000) ? { hook: str(p.hook, 1000) } : {}),
        ...(str(p.script, 6000) ? { script: str(p.script, 6000) } : {}),
        ...(str(p.caption, 3000) ? { caption: str(p.caption, 3000) } : {}),
        ...(str(p.cta, 300) ? { cta: str(p.cta, 300) } : {}),
        ...(CONTENT_STATUSES.includes(String(p.cstatus)) ? { cstatus: String(p.cstatus) as ContentStatus } : {}),
        ...(str(p.approvedBy, 80) ? { approvedBy: str(p.approvedBy, 80) } : {}),
        ...(str(p.approvedAt, 40) ? { approvedAt: str(p.approvedAt, 40) } : {}),
        ...(p.locked ? { locked: true } : {}),
        ...(p.suggestion ? { suggestion: true } : {}),
        ...(Array.isArray(p.editHistory) ? { editHistory: (p.editHistory as unknown[]).slice(-40).map((e) => { const x = (e || {}) as Record<string, unknown>; return { field: x.field === 'caption' ? 'caption' as const : 'script' as const, before: str(x.before, 6000), after: str(x.after, 6000), by: str(x.by, 80), at: str(x.at, 40) }; }) } : {}),
        ...(Array.isArray(p.comments) ? { comments: (p.comments as unknown[]).slice(-100).map((c) => { const x = (c || {}) as Record<string, unknown>; return { id: str(x.id, 60), side: x.side === 'agency' ? 'agency' as const : 'client' as const, by: str(x.by, 80), text: str(x.text, 1000), at: str(x.at, 40) }; }).filter((c) => c.id && c.text) } : {}),
        ...(str(p.returnReason, 300) ? { returnReason: str(p.returnReason, 300) } : {}),
      }))
      .filter((p) => p.id && p.date && p.title),
    invoices: arr(r.invoices, 120)
      .map((i) => ({
        id: str(i.id, 80), number: str(i.number, 40), issueDate: day(i.issueDate), dueDate: day(i.dueDate),
        total: num(i.total), paid: num(i.paid), due: num(i.due), status: str(i.status, 20),
        gst: !!i.gst, taxRate: num(i.taxRate), paidDate: i.paidDate ? day(i.paidDate) : undefined,
        payments: arr(i.payments, 40).map((p) => ({ amount: num(p.amount), date: day(p.date), mode: str(p.mode, 20) })).filter((p) => p.amount > 0),
      }))
      .filter((i) => i.id),
    services: arr(r.services, 30)
      .map((s) => ({ name: str(s.name, 80), cost: num(s.cost), billingType: str(s.billingType, 20) }))
      .filter((s) => s.name),
    docs: arr(r.docs, 20)
      .map((d) => ({ title: str(d.title, 80), url: httpUrl(d.url), ...(day(d.date) ? { date: day(d.date) } : {}) }))
      .filter((d) => d.title && d.url),
    leads: arr(r.leads, 500)
      .map((l) => ({
        id: str(l.id, 80),
        name: str(l.name, 120) || 'Lead',
        ...(str(l.company, 120) ? { company: str(l.company, 120) } : {}),
        ...(str(l.phone, 20) ? { phone: str(l.phone, 20) } : {}),
        ...(str(l.email, 120) ? { email: str(l.email, 120) } : {}),
        ...(str(l.address, 160) ? { address: str(l.address, 160) } : {}),
        ...(Object.keys(detailsMap(l.details)).length ? { details: detailsMap(l.details) } : {}),
        ...(Array.isArray(l.interestTags) && l.interestTags.length ? { interestTags: (l.interestTags as unknown[]).map((x) => str(x, 40)).filter(Boolean).slice(0, 10) } : {}),
        ...(str(l.owner, 80) ? { owner: str(l.owner, 80) } : {}),
        ...(str(l.source, 40) ? { source: str(l.source, 40) } : {}),
        status: normalizeStage(l.status),
        ...(str(l.note, 500) ? { note: str(l.note, 500) } : {}),
        ...(str(l.at, 40) ? { at: str(l.at, 40) } : {}),
        ...(str(l.nextFollowUp, 40) ? { nextFollowUp: str(l.nextFollowUp, 40) } : {}),
        ...(Array.isArray(l.activity)
          ? {
              activity: (l.activity as Record<string, unknown>[])
                .slice(0, 20)
                .map((a) => ({ type: str(a.type, 20) || 'Other', note: str(a.note, 500), at: str(a.at, 40), ...(str(a.by, 80) ? { by: str(a.by, 80) } : {}) }))
                .filter((a) => a.note || a.at),
            }
          : {}),
      }))
      .filter((l) => l.id),
    upiId: /^[\w.\-]{2,64}@[\w.\-]{2,64}$/.test(str(r.upiId, 130)) ? str(r.upiId, 130) : '',
    contactName: str(r.contactName, 60),
    contactPhone: str(r.contactPhone, 20),
    ...(Array.isArray(r.interestTagDefs) ? { interestTagDefs: arr(r.interestTagDefs, 100).map((t) => ({ id: str(t.id, 40), name: str(t.name, 60), color: str(t.color, 16) || '#fcb632' })).filter((t) => t.id && t.name) } : {}),
  };
}

/* ------------------------------------------------------------- session */

function sessionKey(): Uint8Array {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('ADMIN_SESSION_SECRET is not set.');
  // A key of its own, so a portal cookie can never be read as an admin one.
  return createHash('sha256').update(`techinfigo-client-portal:${secret}`).digest();
}

// I1: a team member is identified by a stable id + a session version, never by name.
export async function makeSession(clientId: string, passVersion: number, member?: { id: string; v: number }): Promise<string> {
  return new SignJWT({ pv: passVersion, ...(member ? { mid: member.id, mv: member.v } : {}) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(clientId)
    .setAudience('client-portal')
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(sessionKey());
}

export const portalCookie = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: SESSION_DAYS * 86400,
};

export type PortalSession = { clientId: string; snapshot: PortalSnapshot; syncedAt: number; phone: string; webhookToken: string; businessType: string; stages: PortalStage[]; team: string[]; features: string[]; memberName?: string; memberPerms?: MemberPerms | null; memberRole?: string; limits?: PortalLimits; settings?: ClientSettings; stageV2?: boolean; customers?: PortalCustomer[]; automations?: ClientAutomations; reports?: PortalReport[]; tags?: PortalTag[]; tagLabel?: { one: string; many: string } };

/** Lead-tag label by business template (mirrors the Client CRM). */
export function interestTagLabelFor(businessType?: string): { one: string; many: string } {
  const t = (businessType || 'general').toLowerCase();
  if (t === 'realestate') return { one: 'Property / Project', many: 'Properties / Projects' };
  if (t === 'coaching') return { one: 'Course', many: 'Courses' };
  if (['clinic', 'hospital', 'dental', 'eye', 'diagnostics', 'medical'].includes(t)) return { one: 'Treatment', many: 'Treatments' };
  if (t === 'hotel') return { one: 'Plan / Package', many: 'Plans / Packages' };
  if (t === 'retail' || t === 'd2c') return { one: 'Product', many: 'Products' };
  if (t === 'restaurant') return { one: 'Booking / Order', many: 'Bookings / Orders' };
  return { one: 'Product / Service', many: 'Products / Services' };
}

/** The signed-in client's portal, or null (bad/expired cookie, access switched off, password changed). */
export async function readPortal(token: string | undefined): Promise<PortalSession | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, sessionKey(), { algorithms: ['HS256'], audience: 'client-portal' });
    const clientId = String(payload.sub || '');
    if (!isClientId(clientId)) return null;
    const snap = await crmDb().collection(PORTALS).doc(clientId).get();
    if (!snap.exists || !snap.get('enabled') || Number(snap.get('passVersion') || 0) !== Number(payload.pv)) return null;
    // Each portal gets its own lead-capture webhook token (generated once).
    let webhookToken = String(snap.get('webhookToken') || '');
    if (!webhookToken) {
      webhookToken = randomBytes(16).toString('hex');
      await crmDb().collection(PORTALS).doc(clientId).set({ webhookToken }, { merge: true }).catch(() => {});
    }
    // Per-business pipeline: stages config + per-lead stage, both website-managed
    // (kept outside the CRM-built snapshot so a resync never overwrites them).
    const businessType = String(snap.get('businessType') || '') || 'general';
    // Step 2: when the client is on the new 5-stage model, use the fixed stages.
    const stageV2 = String(snap.get('stageModel') || '') === 'v2';
    const stages = stageV2 ? clientStagesV2(businessType) : stagesForType(businessType);
    const leadStages = (snap.get('leadStages') || {}) as Record<string, string>;
    const leadPriority = (snap.get('leadPriority') || {}) as Record<string, string>;
    const leadDetails = (snap.get('leadDetails') || {}) as Record<string, unknown>;
    const leadOwner = (snap.get('leadOwner') || {}) as Record<string, string>;
    const leadStageAt = (snap.get('leadStageAt') || {}) as Record<string, string>;
    const leadStageHistory = (snap.get('leadStageHistory') || {}) as Record<string, { from: string; to: string; by: string; at: string; where: string }[]>;
    // Durable follow-up log, kept outside the CRM snapshot so a resync never wipes it.
    const leadFollowUps = (snap.get('leadFollowUps') || {}) as Record<string, Array<{ type?: string; note?: string; at?: string; by?: string }>>;
    // The client's team member names — used as the "Owner / Assigned to" options.
    const members = Array.isArray(snap.get('members')) ? (snap.get('members') as Array<{ id?: string; v?: number; active?: boolean; name?: string; perms?: MemberPerms; role?: string }>) : [];
    const leadVisits = (snap.get('leadVisits') || {}) as Record<string, { status?: string; feedback?: string; note?: string; by?: string; at?: string; done?: boolean }>;
    // Lead tags set inside the portal, and the client's own tag list — both kept
    // outside the CRM snapshot so a resync never wipes them.
    const leadTags = (snap.get('leadTags') || {}) as Record<string, string[]>;
    const portalTags = Array.isArray(snap.get('portalTags')) ? (snap.get('portalTags') as Array<{ id?: string; name?: string; color?: string }>) : [];
    const snapshot = cleanSnapshot(snap.get('snapshot'));
    // Leads deleted in the CRM are tombstoned so they never show here again.
    const deleted = new Set<string>(((snap.get('deletedLeads') as string[]) || []).map(String));
    if (deleted.size) snapshot.leads = snapshot.leads.filter((l) => !deleted.has(l.id));
    // Soft-deleted (Trash): kept in the snapshot, pulled out of the main list and
    // sent separately so the client can see and restore them.
    const trashedMap = (snap.get('trashedLeads') || {}) as Record<string, number>;
    const trashedIds = new Set(Object.keys(trashedMap));
    if (trashedIds.size) {
      snapshot.trashed = snapshot.leads
        .filter((l) => trashedIds.has(l.id))
        .map((l) => ({ id: l.id, name: l.name, phone: l.phone, source: l.source, at: l.at, trashedAt: trashedMap[l.id] }))
        .sort((a, b) => (b.trashedAt || 0) - (a.trashedAt || 0));
      snapshot.leads = snapshot.leads.filter((l) => !trashedIds.has(l.id));
    }
    const team = members.map((mem) => String(mem?.name || '').trim()).filter(Boolean).slice(0, 20);
    // Which portal tabs the CRM has unlocked for this client (Leads is always on).
    const features = Array.isArray(snap.get('features')) ? (snap.get('features') as unknown[]).map((f) => String(f)) : ['leads'];
    const valid = new Set(stages.map((s) => s.name));
    for (const l of snapshot.leads) {
      const saved = leadStages[l.id];
      if (stageV2) {
        // The durable store holds the internal id; show its label. Fall back to
        // mapping the agency status, so a lead with no explicit stage still fits.
        const id = toClientStageId(saved || l.status, businessType);
        l.stage = clientStageLabel(businessType, id);
      } else {
        l.stage = saved && valid.has(saved) ? saved : deriveStageName(l.status, stages);
      }
      const pr = leadPriority[l.id];
      if (pr === 'Hot' || pr === 'Warm' || pr === 'Cold') l.priority = pr;
      const d = detailsMap(leadDetails[l.id]);
      if (Object.keys(d).length) l.details = { ...(l.details || {}), ...d };
      const ow = str(leadOwner[l.id], 80);
      if (ow) l.owner = ow;
      // A tag set inside the portal overrides whatever the CRM synced.
      const tg = leadTags[l.id];
      if (Array.isArray(tg)) l.interestTags = tg.map((x) => str(x, 40)).filter(Boolean).slice(0, 10);
      const sAt = str(leadStageAt[l.id], 40);
      if (sAt) l.stageAt = sAt;
      const hist = Array.isArray(leadStageHistory[l.id]) ? leadStageHistory[l.id] : [];
      if (hist.length) l.stageHistory = hist.slice(-20).map((h) => {
        const fromId = toClientStageId(h.from, businessType);
        const toId = toClientStageId(h.to, businessType);
        return { fromId, toId, from: clientStageLabel(businessType, fromId), to: clientStageLabel(businessType, toId), by: str(h.by, 40) || 'Owner', at: str(h.at, 40), where: str(h.where, 10) || 'portal' };
      });
      const v = leadVisits[l.id];
      if (v && (v.status || v.done)) l.visit = { status: str(v.status, 20), feedback: str(v.feedback, 40), note: str(v.note, 300), by: str(v.by, 80), at: str(v.at, 40), done: !!v.done };
      // Merge the durable portal follow-up log with any CRM-side activity (newest first, de-duped).
      const durable = Array.isArray(leadFollowUps[l.id])
        ? leadFollowUps[l.id].map((a) => ({ type: str(a.type, 20) || 'Other', note: str(a.note, 500), at: str(a.at, 40), ...(str(a.by, 80) ? { by: str(a.by, 80) } : {}) }))
        : [];
      if (durable.length) {
        const seen = new Set<string>();
        l.activity = [...durable, ...(l.activity || [])]
          .filter((a) => { const k = `${(a.at || '').slice(0, 16)}|${a.note}`; if (seen.has(k)) return false; seen.add(k); return true; })
          .sort((a, b) => (b.at || '').localeCompare(a.at || ''))
          .slice(0, 50);
      }
    }
    // I1: resolve the signed-in team member by id + version (never by name), fail-closed.
    const p = payload as Record<string, unknown>;
    const mid = String(p.mid || '').trim();
    let memberName: string | undefined;
    let memberPerms: MemberPerms | null = null;       // null = the owner (full access)
    let myMember: { name?: string; perms?: MemberPerms; role?: string } | null = null;
    if (mid) {
      const found = members.find((m) => String(m?.id || '') === mid);
      if (!found) return null;                          // member removed → logged out
      if (found.active === false) return null;          // member deactivated → logged out
      if (Number(found.v || 1) !== Number(p.mv ?? -1)) return null; // version changed (e.g. password changed)
      myMember = found;
      memberName = String(found.name || '').trim() || undefined;
      memberPerms = found.perms || DENY_ALL_PERMS;      // fail-closed: a member without perms gets nothing
    } else if (p.mn) {
      // A name-based session from before the I1 fix: invalid now, force one re-login.
      return null;
    }
    const memberRole = myMember ? String(myMember.role || '') : '';
    // #4 Lead powers (leadPowersV1): layer the admin's per-role power overrides on top
    // of the member's stored perms. No overrides saved => memberPerms stays exactly as
    // before, so this is a no-op unless the admin edited that role in the CRM.
    const rolePerms = (snap.get('rolePerms') || {}) as Record<string, Record<string, boolean>>;
    if (memberPerms && memberRole) {
      const ov = rolePerms[memberRole.toLowerCase()];
      if (ov && Object.keys(ov).length > 0) memberPerms = { ...memberPerms, ...ov } as MemberPerms;
    }
    const limits = { ...PORTAL_LIMITS_DEFAULT, ...((snap.get('limits') || {}) as Partial<PortalLimits>) };
    const settings = { ...CLIENT_SETTINGS_DEFAULT, ...((snap.get('clientSettings') || {}) as Partial<ClientSettings>) };
    const customers = Array.isArray(snap.get('customers')) ? (snap.get('customers') as PortalCustomer[]) : [];
    const automations = { ...AUTOMATIONS_DEFAULT, ...((snap.get('automations') || {}) as Partial<ClientAutomations>) };
    const reports = Array.isArray(snap.get('reports')) ? (snap.get('reports') as PortalReport[]) : [];
    // Phase 5b: a member whose leadScope is 'assigned' (Sales, Site Team) sees only
    // their own leads plus unassigned ones — never leads assigned to another person.
    if (memberName && memberPerms && memberPerms.leadScope === 'assigned') {
      snapshot.leads = snapshot.leads.filter((l) => { const o = String(l.owner || '').trim(); return !o || o === memberName; });
    }
    // #4 Stage 2 (leadPowersV1): limit a role to chosen pipeline stages (by stage id).
    // Empty list = all stages (no change). A lead whose stage has no id is left visible
    // (fail-open) so a missing id can never wrongly hide a lead. Owner is never limited.
    const roleStages = (snap.get('roleStages') || {}) as Record<string, string[]>;
    const allowedStages: string[] = memberRole && Array.isArray(roleStages[memberRole.toLowerCase()]) ? roleStages[memberRole.toLowerCase()] : [];
    if (memberName && allowedStages.length) {
      const allow = new Set(allowedStages);
      snapshot.leads = snapshot.leads.filter((l) => {
        const nm = l.stage || deriveStageName(l.status, stages);
        const id = stages.find((s) => s.name === nm)?.id as string | undefined;
        return id ? allow.has(id) : true;
      });
    }
    // Effective tag list: the client's own list if they made one, else the seed
    // from the Client CRM. Label (Property / Service / Course…) follows the template.
    const seedTags = Array.isArray(snapshot.interestTagDefs) ? snapshot.interestTagDefs : [];
    const tags = (portalTags.length ? portalTags : seedTags)
      .map((t) => ({ id: str(t.id, 40), name: str(t.name, 60), color: str(t.color, 16) || '#fcb632' }))
      .filter((t) => t.id && t.name)
      .slice(0, 100);
    const tagLabel = interestTagLabelFor(businessType);
    return { clientId, snapshot, syncedAt: Number(snap.get('syncedAt') || 0), phone: String(snap.get('phone') || ''), webhookToken, businessType, stages, team, features, memberName, memberPerms, memberRole, limits, settings, stageV2, customers, automations, reports, tags, tagLabel };
  } catch {
    return null;
  }
}

/** Phone + password → session token, or null. */
export async function login(phoneRaw: unknown, password: unknown): Promise<string | null> {
  const phone = cleanPhone(phoneRaw);
  if (!phone || typeof password !== 'string' || !password || password.length > 200) return null;
  const docs = await crmDb().collection(PORTALS).where('phone', '==', phone).limit(3).get();
  // Same work whether or not the number exists, so timing says nothing.
  if (docs.empty) checkPassword(password, `${'0'.repeat(32)}:${'0'.repeat(64)}`);
  for (const d of docs.docs) {
    if (d.get('enabled') && checkPassword(password, String(d.get('passHash') || ''))) {
      return makeSession(d.id, Number(d.get('passVersion') || 0));
    }
  }
  // Team member login: staff added by the agency sign in with their own number + password.
  const teamDocs = await crmDb().collection(PORTALS).where('memberPhones', 'array-contains', phone).limit(3).get();
  for (const d of teamDocs.docs) {
    if (!d.get('enabled')) continue;
    const members = Array.isArray(d.get('members')) ? (d.get('members') as Array<{ id?: string; v?: number; active?: boolean; phone?: string; passHash?: string; name?: string }>) : [];
    const m = members.find((x) => x && x.phone === phone);
    if (m && m.active !== false && checkPassword(password, String(m.passHash || ''))) {
      let mid = String(m.id || '');
      const mv = Number(m.v || 1);
      // Existing members (added before the I1 fix) have no id yet — assign one now and keep it.
      if (!mid) {
        mid = `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const updated = members.map((x) => (x === m ? { ...x, id: mid, v: mv, active: true } : x));
        await d.ref.update({ members: updated }).catch(() => {});
      }
      return makeSession(d.id, Number(d.get('passVersion') || 0), { id: mid, v: mv });
    }
  }
  return null;
}

/** Client changes their own password; returns a fresh session token. */
export async function changePassword(clientId: string, oldPass: string, newPass: string): Promise<string | 'wrong' | 'weak'> {
  if (typeof newPass !== 'string' || newPass.length < 8 || newPass.length > 100) return 'weak';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || !checkPassword(String(oldPass || ''), String(snap.get('passHash') || ''))) return 'wrong';
  const pv = Number(snap.get('passVersion') || 0) + 1;
  await ref.update({ passHash: hashPassword(newPass), passVersion: pv, passChangedByClientAt: Date.now() });
  return makeSession(clientId, pv);
}

/* ------------------------------------------------------- client actions */

/** Approve a calendar item, or ask for a change with a comment. */
export async function clientAction(clientId: string, planId: string, action: 'approve' | 'change', comment: string): Promise<'ok' | 'bad'> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  let owner = '';
  let business = '';
  let title = '';
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const s = cleanSnapshot(snap.get('snapshot'));
    const p = s.plans.find((x) => x.id === planId);
    if (!p || !isContentKind(p.kind) || p.status === 'Done') return false;
    if (action === 'change' && !comment) return false;
    if (action === 'approve') {
      p.status = 'Approved';
      delete p.changeRequested;
      if (comment) p.clientComment = comment;
      else delete p.clientComment;
    } else {
      p.changeRequested = true;
      p.clientComment = comment;
    }
    owner = String(snap.get('uid') || '');
    business = s.business;
    title = p.title;
    tx.update(ref, { snapshot: s });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: owner, clientId, planId, action, comment, at: Date.now() });
    return true;
  });
  if (!ok) return 'bad';
  await send({
    title: action === 'approve' ? `✅ ${business || 'Client'} approved: ${title}` : `✏️ ${business || 'Client'} wants a change: ${title}`,
    body: action === 'approve' ? (comment ? `“${comment}”` : 'Marked Approved in your calendar.') : `“${comment}”`,
    path: '/',
    tag: `portal-${clientId}`,
  }).catch(() => 0);
  return 'ok';
}

/** Signed-in client updates one of their leads (status / note). */
export async function clientLeadAction(clientId: string, leadId: string, status: string, note: string): Promise<'ok' | 'bad'> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  let owner = '';
  let business = '';
  let leadName = '';
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const s = cleanSnapshot(snap.get('snapshot'));
    const l = s.leads.find((x) => x.id === leadId);
    if (!l) return false;
    if ((PORTAL_STAGES as readonly string[]).includes(status)) l.status = status as typeof l.status;
    if (note) l.note = note;
    owner = String(snap.get('uid') || '');
    business = s.business;
    leadName = l.name;
    tx.update(ref, { snapshot: s });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: owner, clientId, leadId, leadStatus: status, leadNote: note, at: Date.now() });
    return true;
  });
  if (!ok) return 'bad';
  if (note) await autoAdvanceStage(clientId, leadId, 'contacted'); // a note = an interaction \u2192 Contacted
  await send({
    title: `\uD83C\uDFAF ${business || 'Client'} updated a lead: ${leadName}`,
    body: note ? `${status} — \u201C${note}\u201D` : `Marked ${status}.`,
    path: '/',
    tag: `portal-lead-${clientId}`,
  }).catch(() => 0);
  return 'ok';
}

/** Client logs an activity and/or sets the next follow-up on a lead. */
export async function clientLeadFollowUp(clientId: string, leadId: string, next: string, actType: string, actNote: string, by = ''): Promise<'ok' | 'bad'> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  let owner = '';
  let business = '';
  let leadName = '';
  const nowIso = new Date().toISOString();
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const s = cleanSnapshot(snap.get('snapshot'));
    const l = s.leads.find((x) => x.id === leadId);
    if (!l) return false;
    if (next) l.nextFollowUp = next;
    // Every save logs one entry (type is always set), so the count is honest.
    const item = { type: actType || 'Other', note: actNote, at: nowIso, ...(by ? { by } : {}) };
    l.activity = [item, ...(l.activity || [])].slice(0, 20);
    if (l.status === 'New Lead') l.status = 'Contacted';
    // Durable log kept outside the CRM snapshot so a resync never wipes the history.
    const log = (snap.get('leadFollowUps') || {}) as Record<string, unknown[]>;
    const existing = Array.isArray(log[leadId]) ? (log[leadId] as unknown[]) : [];
    log[leadId] = [item, ...existing].slice(0, 50);
    owner = String(snap.get('uid') || '');
    business = s.business;
    leadName = l.name;
    tx.update(ref, { snapshot: s, [`leadFollowUps.${leadId}`]: log[leadId] });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: owner, clientId, leadId, leadNote: actNote, leadNextFollowUp: next, leadActivityType: actType, leadActivityNote: actNote, leadActivityBy: by, at: Date.now() });
    return true;
  });
  if (!ok) return 'bad';
  await autoAdvanceStage(clientId, leadId, 'contacted'); // logged a call/note → Contacted
  await send({
    title: `🎯 ${business || 'Client'} — follow-up on ${leadName}`,
    body: actNote ? `${actType || 'Note'}: “${actNote}”` : `Next follow-up set.`,
    path: '/',
    tag: `portal-lead-${clientId}`,
  }).catch(() => 0);
  return 'ok';
}

/** Client picks the business-type pipeline that fits them. */
export async function clientSetBusiness(clientId: string, businessType: string): Promise<'ok' | 'bad'> {
  if (!BUSINESS_TEMPLATES[businessType]) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || !snap.get('enabled')) return 'bad';
  await ref.set({ businessType }, { merge: true });
  return 'ok';
}

/**
 * Phase 4 (b): super-admin (Techinfigo) moves a client lead's stage from the
 * Clients workspace. Verifies the client belongs to this account, then reuses the
 * same stage-change logic (history, convert → customer, etc.), tagged as the admin.
 */
export async function adminSetLeadStage(user: CrmUser, clientId: string, leadId: string, stageName: string, reason?: string, convert?: { amount: number; date: string; item?: string }): Promise<'ok' | 'bad'> {
  if (!isClientId(clientId)) return 'bad';
  const snap = await crmDb().collection(PORTALS).doc(clientId).get();
  if (!snap.exists || snap.get('uid') !== user.uid) return 'bad';
  return clientSetLeadStage(clientId, leadId, stageName, reason, convert, { by: 'Techinfigo (Super Admin)' });
}

/** Client moves a lead to one of their own pipeline stages. */
export async function clientSetLeadStage(clientId: string, leadId: string, stageName: string, reason?: string, convert?: { amount: number; date: string; item?: string }, opts?: { by?: string; auto?: boolean }): Promise<'ok' | 'bad'> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const businessType = String(snap.get('businessType') || '') || 'general';
    const stageV2 = String(snap.get('stageModel') || '') === 'v2';
    const nowIso = new Date().toISOString();
    const owner = String(snap.get('uid') || '');
    const s = cleanSnapshot(snap.get('snapshot'));
    const l = s.leads.find((x) => x.id === leadId);
    const leadStages = (snap.get('leadStages') || {}) as Record<string, string>;
    const leadStageAt = (snap.get('leadStageAt') || {}) as Record<string, string>;

    if (stageV2) {
      // New 5-stage model: store the INTERNAL id, and send it to the CRM so the
      // CRM always understands it (no "unknown stage" / jump-back). Latest wins
      // via leadStageAt.
      const prevId = leadStages[leadId]; // for convert/undo
      const id: ClientStageId = toClientStageId(stageName, businessType);
      const mappedStatus = clientStageToAgencyStatus(id);
      if (l) l.status = mappedStatus;
      leadStages[leadId] = id;
      leadStageAt[leadId] = nowIso;
      const upd: Record<string, unknown> = { snapshot: s, leadStages, leadStageAt };
      // Phase 3d: record every real stage change (who / when / from where) so a
      // wrong stage can always be seen and restored. Kept to the last 50 per lead.
      if ((prevId || 'new') !== id) {
        const leadStageHistory = (snap.get('leadStageHistory') || {}) as Record<string, { from: string; to: string; by: string; at: string; where: string }[]>;
        const hist = Array.isArray(leadStageHistory[leadId]) ? leadStageHistory[leadId] : [];
        hist.push({ from: prevId || 'new', to: id, by: opts?.auto ? 'Automatic' : (str(opts?.by, 40) || 'Owner'), at: nowIso, where: 'portal' });
        leadStageHistory[leadId] = hist.slice(-50);
        upd['leadStageHistory'] = leadStageHistory;
      }
      // "Lost" reason (optional), kept durably.
      const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 60) : '';
      if (id === 'lost' && cleanReason) {
        const leadLostReason = (snap.get('leadLostReason') || {}) as Record<string, string>;
        leadLostReason[leadId] = cleanReason;
        upd['leadLostReason'] = leadLostReason;
      }
      // Step 5: Converted → create/update a customer (client's own list). Undo on move-out.
      const customers = (Array.isArray(snap.get('customers')) ? (snap.get('customers') as PortalCustomer[]) : []).map((c) => ({ ...c, purchases: Array.isArray(c.purchases) ? [...c.purchases] : [] }));
      const phoneKey = (l?.phone || '').replace(/\D/g, '').slice(-10);
      if (id === 'converted' && convert && Number(convert.amount) > 0 && convert.date) {
        const purchase = { amount: Math.max(0, Math.round(Number(convert.amount) || 0)), date: String(convert.date).slice(0, 10), item: String(convert.item || '').slice(0, 120), leadId, at: nowIso };
        let cust = phoneKey ? customers.find((c) => (c.phone || '').replace(/\D/g, '').slice(-10) === phoneKey) : undefined;
        if (cust) {
          cust.purchases = cust.purchases.filter((p) => p.leadId !== leadId);
          cust.purchases.push(purchase);
          cust.total = cust.purchases.reduce((t, p) => t + (p.amount || 0), 0);
          cust.repeat = cust.purchases.length > 1;
          cust.name = l?.name || cust.name;
        } else {
          customers.push({ id: `cust-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, leadId, name: l?.name || 'Customer', phone: l?.phone || '', purchases: [purchase], total: purchase.amount, firstAt: nowIso, repeat: false });
        }
        upd['customers'] = customers;
      } else if (prevId === 'converted' && id !== 'converted') {
        let changed = false;
        for (const c of customers) {
          const before = c.purchases.length;
          c.purchases = c.purchases.filter((p) => p.leadId !== leadId);
          if (c.purchases.length !== before) { c.total = c.purchases.reduce((t, p) => t + (p.amount || 0), 0); c.repeat = c.purchases.length > 1; changed = true; }
        }
        if (changed) upd['customers'] = customers.filter((c) => c.purchases.length > 0);
      }
      tx.update(ref, upd);
      tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: owner, clientId, leadId, leadStage: id, leadStageAt: nowIso, leadStatus: mappedStatus, ...(id === 'lost' && cleanReason ? { leadLostReason: cleanReason } : {}), at: Date.now() });
      return true;
    }

    // Legacy model (unchanged).
    const stages = stagesForType(businessType);
    const idx = stages.findIndex((x) => x.name === stageName);
    if (idx < 0) return false;
    const mappedStatus = stageToStatus(stages[idx], idx);
    if (l) l.status = mappedStatus;
    leadStages[leadId] = stageName;
    leadStageAt[leadId] = nowIso;
    tx.update(ref, { snapshot: s, leadStages, leadStageAt });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: owner, clientId, leadId, leadStatus: mappedStatus, at: Date.now() });
    return true;
  });
  return ok ? 'ok' : 'bad';
}

// Phase 6a: server-side auto-advance. Moves a lead FORWARD one step when a signal
// fires (a call logged → Contacted; a visit date set → Site Visit Scheduled), so it
// works no matter who acts (team member, webhook) — not only in the owner's browser.
// Safe: 5-stage clients only, respects the owner's auto-move switch, forward-only,
// and never moves a lead out of Converted / Lost.
const AUTO_STAGE_RANK: Record<string, number> = { new: 0, contacted: 1, interested: 2, converted: 3, lost: 3 };
async function autoAdvanceStage(clientId: string, leadId: string, targetId: ClientStageId): Promise<void> {
  try {
    const ref = crmDb().collection(PORTALS).doc(clientId);
    const snap = await ref.get();
    if (!snap.exists || !snap.get('enabled')) return;
    if (String(snap.get('stageModel') || '') !== 'v2') return;           // only the 5-stage model
    const settings = { ...CLIENT_SETTINGS_DEFAULT, ...((snap.get('clientSettings') || {}) as Partial<ClientSettings>) };
    if (settings.autoStage === false) return;                             // owner turned auto-move off
    const businessType = String(snap.get('businessType') || '') || 'general';
    const leadStages = (snap.get('leadStages') || {}) as Record<string, string>;
    const curId = leadStages[leadId] || 'new';
    if (curId === 'converted' || curId === 'lost') return;                // never move out of these
    if ((AUTO_STAGE_RANK[targetId] ?? 0) <= (AUTO_STAGE_RANK[curId] ?? 0)) return; // forward only
    await clientSetLeadStage(clientId, leadId, clientStageLabel(businessType, targetId), undefined, undefined, { auto: true });
  } catch (e) { console.error('[auto stage]', e); }
}

/** Phase 7a: add a repeat sale to an existing customer (updates total + repeat flag). */
export async function clientAddCustomerPurchase(clientId: string, customerId: string, sale: { amount: number; date: string; item?: string }): Promise<'ok' | 'bad'> {
  const amount = Math.max(0, Math.round(Number(sale.amount) || 0));
  const date = String(sale.date || '').slice(0, 10);
  if (!amount || !date) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const customers = (Array.isArray(snap.get('customers')) ? (snap.get('customers') as PortalCustomer[]) : []).map((c) => ({ ...c, purchases: Array.isArray(c.purchases) ? [...c.purchases] : [] }));
    const cust = customers.find((c) => c.id === customerId);
    if (!cust) return false;
    cust.purchases.push({ amount, date, item: String(sale.item || '').slice(0, 120), leadId: cust.leadId || '', at: new Date().toISOString() });
    cust.total = cust.purchases.reduce((t, p) => t + (p.amount || 0), 0);
    cust.repeat = cust.purchases.length > 1;
    tx.update(ref, { customers });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: String(snap.get('uid') || ''), clientId, customerId, repeatSale: true, amount, at: Date.now() });
    return true;
  });
  return ok ? 'ok' : 'bad';
}

/** Step 6: Site Team marks a visit outcome (visited / did-not-come / rescheduled). */
export async function clientMarkVisit(clientId: string, leadId: string, outcome: 'visited' | 'noshow' | 'rescheduled', opts: { feedback?: string; note?: string; newDate?: string; by?: string }): Promise<'ok' | 'bad'> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const nowIso = new Date().toISOString();
    const leadVisits = (snap.get('leadVisits') || {}) as Record<string, unknown>;
    const prev = (leadVisits[leadId] || {}) as Record<string, unknown>;
    const upd: Record<string, unknown> = {};
    if (outcome === 'rescheduled') {
      leadVisits[leadId] = { ...prev, status: 'rescheduled', by: (opts.by || '').slice(0, 80), at: nowIso, done: false };
      if (opts.newDate) {
        const businessType = String(snap.get('businessType') || '') || 'general';
        const key = stage3DateKey(businessType);
        const leadDetails = (snap.get('leadDetails') || {}) as Record<string, Record<string, string>>;
        leadDetails[leadId] = { ...(leadDetails[leadId] || {}), [key]: String(opts.newDate).slice(0, 40) };
        upd['leadDetails'] = leadDetails;
        const s = cleanSnapshot(snap.get('snapshot'));
        const l = s.leads.find((x) => x.id === leadId);
        if (l) { l.details = { ...(l.details || {}), [key]: String(opts.newDate).slice(0, 40) }; upd['snapshot'] = s; }
      }
    } else {
      leadVisits[leadId] = { ...prev, status: outcome, feedback: (opts.feedback || '').slice(0, 40), note: (opts.note || '').slice(0, 300), by: (opts.by || '').slice(0, 80), at: nowIso, done: outcome === 'visited' };
      // Phase 6b: after a visit (done or no-show), auto-set a next-day follow-up so the
      // deal doesn't go cold — unless automation is off or a future follow-up already exists.
      const settings = { ...CLIENT_SETTINGS_DEFAULT, ...((snap.get('clientSettings') || {}) as Partial<ClientSettings>) };
      if (settings.autoStage !== false) {
        const s = (upd['snapshot'] as PortalSnapshot | undefined) || cleanSnapshot(snap.get('snapshot'));
        const l = s.leads.find((x) => x.id === leadId);
        const today = nowIso.slice(0, 10);
        const hasFuture = !!(l?.nextFollowUp && String(l.nextFollowUp).slice(0, 10) >= today);
        const fuNote = outcome === 'visited' ? 'Site visit done — call to close the deal' : 'Did not come — call to re-book the visit';
        const item = { type: 'Follow-up', note: fuNote, at: nowIso, ...(opts.by ? { by: opts.by.slice(0, 80) } : {}) };
        if (l) {
          if (!hasFuture) l.nextFollowUp = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 16);
          l.activity = [item, ...(l.activity || [])].slice(0, 20);
          upd['snapshot'] = s;
        }
        const log = (snap.get('leadFollowUps') || {}) as Record<string, unknown[]>;
        const existing = Array.isArray(log[leadId]) ? (log[leadId] as unknown[]) : [];
        upd['leadFollowUps'] = { ...log, [leadId]: [item, ...existing].slice(0, 50) };
      }
    }
    upd['leadVisits'] = leadVisits;
    tx.update(ref, upd);
    const owner = String(snap.get('uid') || '');
    const label = outcome === 'visited' ? `Visited${opts.feedback ? ' — ' + opts.feedback : ''}` : outcome === 'noshow' ? 'Did not come for the visit' : 'Visit rescheduled';
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: owner, clientId, leadId, leadActivityType: 'Visit', leadActivityNote: `${label}${opts.note ? ' — ' + opts.note : ''}`, leadActivityBy: (opts.by || '').slice(0, 80), at: Date.now() });
    return true;
  });
  return ok ? 'ok' : 'bad';
}

/** Signed-in client adds their own lead (walk-in, phone call). */
/** Client marks a lead Hot / Warm / Cold (or clears it). Hot syncs to the CRM. */
export async function clientSetPriority(clientId: string, leadId: string, priority: 'Hot' | 'Warm' | 'Cold' | ''): Promise<'ok' | 'bad'> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const s = cleanSnapshot(snap.get('snapshot'));
    const l = s.leads.find((x) => x.id === leadId);
    if (!l) return false;
    const leadPriority = (snap.get('leadPriority') || {}) as Record<string, string>;
    if (priority) { leadPriority[leadId] = priority; l.priority = priority; }
    else { delete leadPriority[leadId]; delete l.priority; }
    const owner = String(snap.get('uid') || '');
    tx.update(ref, { snapshot: s, leadPriority });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: owner, clientId, leadId, leadPriority: priority || 'none', leadHot: priority === 'Hot', at: Date.now() });
    return true;
  });
  return ok ? 'ok' : 'bad';
}

/** Client edits a lead's details (name / phone / brand / note). Syncs to the CRM. */
export async function clientEditLead(clientId: string, leadId: string, fields: { name?: string; phone?: string; company?: string; note?: string; address?: string; owner?: string; details?: Record<string, string> }): Promise<'ok' | 'bad'> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const hasDetails = fields.details !== undefined;
  const d = hasDetails ? detailsMap(fields.details as Record<string, string>) : {};
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const s = cleanSnapshot(snap.get('snapshot'));
    const l = s.leads.find((x) => x.id === leadId);
    // Apply to the snapshot copy when the lead is present. It may be briefly
    // absent (the CRM hasn't synced this lead into the snapshot yet) — in that
    // case we DON'T bail: the durable writes below still persist the change, and
    // readPortal merges them back the moment the lead appears. (Bailing here was
    // why a set appointment could silently fail to save and then "disappear".)
    if (l) {
      if (typeof fields.name === 'string') l.name = fields.name;
      if (typeof fields.phone === 'string') l.phone = fields.phone;
      if (typeof fields.company === 'string') l.company = fields.company;
      if (typeof fields.note === 'string') l.note = fields.note;
      if (typeof fields.address === 'string') l.address = fields.address;
      if (typeof fields.owner === 'string') l.owner = fields.owner;
      if (hasDetails) { l.details = { ...(l.details || {}), ...d }; if (d.email) l.email = d.email; if (d.source) l.source = d.source; }
    }
    const owner = String(snap.get('uid') || '');
    const upd: Record<string, unknown> = {};
    if (l) upd.snapshot = s;
    // Durable details — whole-map MERGE (never dotted field paths, which can fail
    // for some lead ids). An edit can never wipe a detail that wasn't part of it,
    // and a set appointment always persists, even if the lead wasn't in the
    // snapshot above.
    if (hasDetails && Object.keys(d).length) {
      const cur = (snap.get('leadDetails') || {}) as Record<string, Record<string, string>>;
      upd['leadDetails'] = { ...cur, [leadId]: { ...(cur[leadId] || {}), ...d } };
    }
    if (typeof fields.owner === 'string') {
      const curOwner = (snap.get('leadOwner') || {}) as Record<string, string>;
      upd['leadOwner'] = { ...curOwner, [leadId]: fields.owner.slice(0, 80) };
    }
    if (Object.keys(upd).length) tx.update(ref, upd);
    const act: Record<string, unknown> = { uid: owner, clientId, leadId, leadEdit: true, at: Date.now() };
    if (typeof fields.name === 'string') act.leadName = fields.name;
    if (typeof fields.phone === 'string') act.leadPhone = fields.phone;
    if (typeof fields.company === 'string') act.leadCompany = fields.company;
    if (typeof fields.note === 'string') act.leadNote = fields.note;
    if (typeof fields.address === 'string') act.leadAddress = fields.address;
    if (typeof fields.owner === 'string') act.leadOwner = fields.owner.slice(0, 80);
    if (hasDetails) act.leadDetails = d;
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), act);
    return true;
  });
  if (!ok) return 'bad';
  // A visit date was set → move the lead to the Site Visit / Appointment stage.
  if (hasDetails && (d.appointment || d.sitevisit || d.demo)) await autoAdvanceStage(clientId, leadId, 'interested');
  return 'ok';
}

/**
 * Soft-delete leads → move them to Trash (owner or a member with 'del').
 * The lead stays in the snapshot (and in the agency CRM); it is just marked
 * trashed so it drops out of the main list. Only the super-admin can empty Trash.
 */
export async function clientTrashLeads(clientId: string, ids: string[]): Promise<{ trashed: number } | 'bad'> {
  const want = Array.from(new Set((ids || []).map((x) => String(x).slice(0, 80)).filter(Boolean))).slice(0, 2000);
  if (!want.length) return { trashed: 0 };
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const now = Date.now();
    const upd: Record<string, unknown> = { syncedAt: now };
    want.forEach((id) => { upd[`trashedLeads.${id}`] = now; });
    tx.update(ref, upd);
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: String(snap.get('uid') || ''), clientId, leadTrash: want.length, at: now });
    return true;
  });
  return ok ? { trashed: want.length } : 'bad';
}

/** Restore leads from Trash back to the list. */
export async function clientRestoreTrashed(clientId: string, ids: string[]): Promise<{ restored: number } | 'bad'> {
  const want = Array.from(new Set((ids || []).map((x) => String(x).slice(0, 80)).filter(Boolean))).slice(0, 2000);
  if (!want.length) return { restored: 0 };
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const upd: Record<string, unknown> = { syncedAt: Date.now() };
    want.forEach((id) => { upd[`trashedLeads.${id}`] = FieldValue.delete(); });
    tx.update(ref, upd);
    return true;
  });
  return ok ? { restored: want.length } : 'bad';
}

// A single-lead delete now moves it to Trash (kept for the existing API path).
export async function clientDeleteLead(clientId: string, leadId: string): Promise<'ok' | 'bad'> {
  if (!leadId) return 'bad';
  const r = await clientTrashLeads(clientId, [leadId]);
  return r === 'bad' ? 'bad' : 'ok';
}

// Bulk delete now moves them to Trash.
export async function clientDeleteLeads(clientId: string, ids: string[]): Promise<{ deleted: number } | 'bad'> {
  const r = await clientTrashLeads(clientId, ids);
  return r === 'bad' ? 'bad' : { deleted: r.trashed };
}

/** Set (or clear) which tag(s) a lead belongs to. Kept durable so a resync never wipes it. */
export async function clientSetLeadTag(clientId: string, leadId: string, tagIds: unknown): Promise<boolean> {
  if (!isClientId(clientId) || !leadId) return false;
  const ids = (Array.isArray(tagIds) ? tagIds : [tagIds]).map((x) => String(x || '')).filter(Boolean).slice(0, 10);
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || !snap.get('enabled')) return false;
  await ref.update({ [`leadTags.${String(leadId)}`]: ids });
  return true;
}

const TAG_PALETTE = ['#fcb632', '#10b981', '#3b82f6', '#ef4444', '#a855f7', '#ec4899', '#14b8a6', '#f97316'];

/** The client's own tag list, seeded once from the Client CRM list if they have none yet. */
function seedTagList(snap: FirebaseFirestore.DocumentSnapshot): PortalTag[] {
  const list = Array.isArray(snap.get('portalTags')) ? (snap.get('portalTags') as PortalTag[]) : [];
  if (list.length) return list.map((t) => ({ id: String(t.id), name: String(t.name), color: t.color || '#fcb632' }));
  const seed = (cleanSnapshot(snap.get('snapshot')).interestTagDefs || []) as PortalTag[];
  return seed.map((t) => ({ id: String(t.id), name: String(t.name), color: t.color || '#fcb632' }));
}

/** Client adds a tag to their own list (e.g. a new property). Returns the new/existing tag. */
export async function clientAddTag(clientId: string, name: string): Promise<PortalTag | null> {
  if (!isClientId(clientId)) return null;
  const nm = String(name || '').trim().slice(0, 60);
  if (!nm) return null;
  const ref = crmDb().collection(PORTALS).doc(clientId);
  return await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return null;
    const base = seedTagList(snap);
    const found = base.find((t) => t.name.toLowerCase() === nm.toLowerCase());
    if (found) return found;
    if (base.length >= 100) return null;
    const tag: PortalTag = { id: `ptag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: nm, color: TAG_PALETTE[base.length % TAG_PALETTE.length] };
    tx.update(ref, { portalTags: [...base, tag] });
    return tag;
  });
}

/** Client removes a tag from their list (old leads keep the id but it just stops showing). */
export async function clientRemoveTag(clientId: string, tagId: string): Promise<boolean> {
  if (!isClientId(clientId) || !tagId) return false;
  const ref = crmDb().collection(PORTALS).doc(clientId);
  return await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const base = seedTagList(snap);
    tx.update(ref, { portalTags: base.filter((t) => t.id !== String(tagId)) });
    return true;
  });
}

export async function clientAddLead(clientId: string, name: string, phone: string, note: string, address = '', details: Record<string, string> = {}, spoke?: boolean, addedBy?: string): Promise<'ok' | 'bad' | 'dup'> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const leadId = `plead-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const d = detailsMap(details);
  const phoneKey = String(phone || '').replace(/\D/g, '').slice(-10);
  const noteWithBy = addedBy ? `${note ? note + ' · ' : ''}Added by ${addedBy}` : note;
  let owner = '';
  let business = '';
  let duplicate = false;
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const s = cleanSnapshot(snap.get('snapshot'));

    // L2-b: duplicate check by phone (last 10 digits). If the number already exists,
    // add the note to that lead instead of creating a duplicate.
    if (phoneKey.length === 10) {
      const existing = s.leads.find((l) => String(l.phone || '').replace(/\D/g, '').slice(-10) === phoneKey);
      if (existing) {
        duplicate = true;
        const add = noteWithBy || 'Walk-in / enquiry again';
        existing.note = existing.note ? `${existing.note} · ${add}` : add;
        owner = String(snap.get('uid') || '');
        business = s.business;
        tx.update(ref, { snapshot: s });
        tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: owner, clientId, leadId: existing.id, leadNoteAppend: add, at: Date.now() });
        return true;
      }
    }
    // Step 4: on the 5-stage model, "already spoke" starts the lead at Contacted.
    const stageV2 = String(snap.get('stageModel') || '') === 'v2';
    const startId: ClientStageId = (stageV2 && spoke) ? 'contacted' : 'new';
    const startStatus = (stageV2 && spoke) ? 'Contacted' : 'New Lead';
    const nowIso = new Date().toISOString();
    s.leads.unshift({ id: leadId, name: name || 'Lead', phone: phone || '', source: d.source || 'Added by you', status: startStatus, ...(d.email ? { email: d.email } : {}), ...(noteWithBy ? { note: noteWithBy } : {}), ...(address ? { address } : {}), ...(Object.keys(d).length ? { details: d } : {}), at: nowIso });
    owner = String(snap.get('uid') || '');
    business = s.business;
    const upd: Record<string, unknown> = { snapshot: s };
    if (Object.keys(d).length) upd[`leadDetails.${leadId}`] = d;
    if (stageV2) {
      const leadStages = (snap.get('leadStages') || {}) as Record<string, string>;
      leadStages[leadId] = startId;
      const leadStageAt = (snap.get('leadStageAt') || {}) as Record<string, string>;
      leadStageAt[leadId] = nowIso;
      upd.leadStages = leadStages;
      upd.leadStageAt = leadStageAt;
    }
    tx.update(ref, upd);
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: owner, clientId, leadId, leadNew: true, leadName: name, leadPhone: phone, leadNote: note, leadAddress: address, ...(Object.keys(d).length ? { leadDetails: d } : {}), leadStatus: startStatus, ...(stageV2 ? { leadStage: startId, leadStageAt: nowIso } : {}), at: Date.now() });
    return true;
  });
  if (!ok) return 'bad';
  if (duplicate) {
    await send({ title: `\ud83c\udfaf ${business || 'Client'}: repeat enquiry \u2014 ${name || phone}`, body: noteWithBy || 'Added to the existing lead.', path: '/', tag: `portal-lead-${clientId}` }).catch(() => 0);
    return 'dup';
  }
  // Lead added with a visit date already \u2192 jump straight to the Site Visit stage.
  if (d.appointment || d.sitevisit || d.demo) await autoAdvanceStage(clientId, leadId, 'interested');
  await send({
    title: `\uD83C\uDFAF ${business || 'Client'} added a lead: ${name}`,
    body: phone ? `${phone}${note ? ' — ' + note : ''}` : (note || 'New lead added from portal.'),
    path: '/',
    tag: `portal-lead-${clientId}`,
  }).catch(() => 0);
  return 'ok';
}

// leadImportExcelV1 Stage 4: add many leads in one atomic batch. Each gets
// source='Import'. De-dupe by phone (last 10 digits) against existing leads and within
// the batch. Records the exact created ids under importBatches.<batchId> so the import
// can be undone precisely. Only ever touches this one client's doc (isolation).
export async function clientImportLeads(
  clientId: string,
  incoming: Array<{ name?: string; phone?: string; note?: string; address?: string; details?: Record<string, string>; source?: string; date?: string }>,
  batchId: string,
): Promise<{ added: number; skipped: number } | 'bad'> {
  if (!Array.isArray(incoming) || !incoming.length) return 'bad';
  if (!/^imp-[a-z0-9-]{3,40}$/i.test(batchId)) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  let added = 0, skipped = 0;
  const createdIds: string[] = [];
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    if ((snap.get('importBatches') || {})[batchId]) return true; // already imported (double-submit guard)
    const s = cleanSnapshot(snap.get('snapshot'));
    const stageV2 = String(snap.get('stageModel') || '') === 'v2';
    const leadStages = (snap.get('leadStages') || {}) as Record<string, string>;
    const leadStageAt = (snap.get('leadStageAt') || {}) as Record<string, string>;
    const seen = new Set(s.leads.map((l) => String(l.phone || '').replace(/\D/g, '').slice(-10)).filter((x) => x.length === 10));
    const now = Date.now();
    const nowIso = new Date().toISOString();
    const upd: Record<string, unknown> = {};
    incoming.slice(0, 1000).forEach((row, idx) => {
      const name = String(row.name || '').trim().slice(0, 120);
      const phone = String(row.phone || '').trim().slice(0, 20);
      const key = phone.replace(/\D/g, '').slice(-10);
      if (!name || key.length !== 10) { skipped++; return; }
      if (seen.has(key)) { skipped++; return; }
      seen.add(key);
      const id = `plead-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
      const d = detailsMap(row.details || {});
      if (row.source) d['Original source'] = String(row.source).slice(0, 120); // keep their source value, lead source stays 'Import'
      // Use the lead's own date from the sheet when it's a valid date, else now.
      const parsed = row.date ? new Date(String(row.date)) : null;
      const at = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : nowIso;
      s.leads.unshift({
        id, name, phone, source: 'Import', status: 'New Lead',
        ...(d.email ? { email: d.email } : {}),
        ...(row.note ? { note: String(row.note).slice(0, 500) } : {}),
        ...(row.address ? { address: String(row.address).slice(0, 160) } : {}),
        ...(Object.keys(d).length ? { details: d } : {}),
        at,
      });
      if (Object.keys(d).length) upd[`leadDetails.${id}`] = d;
      if (stageV2) { leadStages[id] = 'new'; leadStageAt[id] = at; }
      createdIds.push(id);
      added++;
    });
    if (!createdIds.length) return true; // all duplicates / invalid — nothing added
    upd.snapshot = s;
    upd.syncedAt = now;
    upd[`importBatches.${batchId}`] = createdIds;
    if (stageV2) { upd.leadStages = leadStages; upd.leadStageAt = leadStageAt; }
    tx.update(ref, upd);
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: String(snap.get('uid') || ''), clientId, importBatch: batchId, importCount: createdIds.length, at: now });
    return true;
  });
  return ok ? { added, skipped } : 'bad';
}

// leadImportExcelV1 Stage 4: undo an import — remove ONLY the leads created by that
// batch (by their recorded ids), nothing else. Safe by construction: batchId is unique
// to one import and no pre-existing lead is ever in its id list.
export async function clientUndoImport(clientId: string, batchId: string): Promise<{ removed: number } | 'bad'> {
  if (!/^imp-[a-z0-9-]{3,40}$/i.test(batchId)) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  let removed = 0;
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const ids = ((snap.get('importBatches') || {}) as Record<string, string[]>)[batchId];
    if (!Array.isArray(ids) || !ids.length) return true; // nothing to undo
    const idSet = new Set(ids);
    const s = cleanSnapshot(snap.get('snapshot'));
    const before = s.leads.length;
    s.leads = s.leads.filter((l) => !idSet.has(String(l.id)));
    removed = before - s.leads.length;
    const leadStages = (snap.get('leadStages') || {}) as Record<string, string>;
    const leadStageAt = (snap.get('leadStageAt') || {}) as Record<string, string>;
    ids.forEach((id) => { delete leadStages[id]; delete leadStageAt[id]; });
    const upd: Record<string, unknown> = { snapshot: s, leadStages, leadStageAt, syncedAt: Date.now() };
    upd[`importBatches.${batchId}`] = FieldValue.delete();
    ids.forEach((id) => { upd[`leadDetails.${id}`] = FieldValue.delete(); });
    tx.update(ref, upd);
    return true;
  });
  return ok ? { removed } : 'bad';
}

// contentCalendarV1 Stage 2: bulk-add content posts to the calendar (one atomic batch).
// Each post is also recorded as a planNew PORTAL_ACTIONS doc so it survives an agency
// re-sync (nothing is ever lost). Records contentBatches.<batchId> for undo.
export async function clientImportContent(
  clientId: string,
  posts: Array<{ date?: string; format?: string; topic?: string; hook?: string; script?: string; caption?: string; cta?: string; time?: string; more?: Record<string, string> }>,
  batchId: string,
): Promise<{ added: number; clashes: number; skipped: number } | 'bad'> {
  if (!Array.isArray(posts) || !posts.length) return 'bad';
  if (!/^cnt-[a-z0-9-]{3,40}$/i.test(batchId)) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  let added = 0, clashes = 0, skipped = 0;
  const createdIds: string[] = [];
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    if ((snap.get('contentBatches') || {})[batchId]) return true; // double-submit guard
    const s = cleanSnapshot(snap.get('snapshot'));
    const uid = String(snap.get('uid') || '');
    const existingDates = new Set(s.plans.map((p) => p.date));
    const now = Date.now();
    posts.slice(0, 500).forEach((row, idx) => {
      const date = day(row.date);
      const format = str(row.format, 16);
      const topic = str(row.topic, 200);
      if (!date || !format || !topic) { skipped++; return; }
      if (existingDates.has(date)) clashes++;
      const id = `plan-imp-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
      const plan: PortalPlan = {
        id, date, kind: format.slice(0, 12), title: topic.slice(0, 140), platforms: [], status: 'Idea',
        format, topic, cstatus: 'Draft',
        ...(str(row.time, 5) ? { time: str(row.time, 5) } : {}),
        ...(str(row.hook, 1000) ? { hook: str(row.hook, 1000) } : {}),
        ...(str(row.script, 6000) ? { script: str(row.script, 6000) } : {}),
        ...(str(row.caption, 3000) ? { caption: str(row.caption, 3000) } : {}),
        ...(str(row.cta, 300) ? { cta: str(row.cta, 300) } : {}),
      };
      s.plans.push(plan);
      createdIds.push(id);
      added++;
      // Safety net: record the post so a later agency sync can resurrect it if needed.
      tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid, clientId, planId: id, planNew: true, plan, at: now });
    });
    if (!createdIds.length) return true;
    const upd: Record<string, unknown> = { snapshot: s, syncedAt: now };
    upd[`contentBatches.${batchId}`] = createdIds;
    tx.update(ref, upd);
    return true;
  });
  return ok ? { added, clashes, skipped } : 'bad';
}

// contentCalendarV1 Stage 2: undo a content upload — remove ONLY that batch's posts.
export async function clientUndoContentImport(clientId: string, batchId: string): Promise<{ removed: number } | 'bad'> {
  if (!/^cnt-[a-z0-9-]{3,40}$/i.test(batchId)) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  let removed = 0;
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const ids = ((snap.get('contentBatches') || {}) as Record<string, string[]>)[batchId];
    if (!Array.isArray(ids) || !ids.length) return true;
    const idSet = new Set(ids);
    const s = cleanSnapshot(snap.get('snapshot'));
    const before = s.plans.length;
    s.plans = s.plans.filter((p) => !idSet.has(String(p.id)));
    removed = before - s.plans.length;
    const upd: Record<string, unknown> = { snapshot: s, syncedAt: Date.now() };
    upd[`contentBatches.${batchId}`] = FieldValue.delete();
    tx.update(ref, upd);
    return true;
  });
  return ok ? { removed } : 'bad';
}

// contentCalendarV1 Stage 3: approval actions on a content post. Each mutates the plan
// now AND records a PORTAL_ACTIONS doc (cact) so it survives an agency sync (replayed
// in syncPortal). 'approve' locks the post; 'unlock' reopens it to review.
async function contentAct(clientId: string, planId: string, cact: 'approve' | 'change' | 'unlock', comment: string, by: string): Promise<{ title: string } | 'bad'> {
  if (!planId) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  let title = '';
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const s = cleanSnapshot(snap.get('snapshot'));
    const p = s.plans.find((x) => x.id === planId);
    if (!p) return false;
    const nowIso = new Date().toISOString();
    if (cact === 'approve') { p.cstatus = 'Approved'; p.locked = true; if (by) p.approvedBy = by.slice(0, 80); p.approvedAt = nowIso; delete p.changeRequested; }
    else if (cact === 'change') { if (!comment) return false; p.cstatus = 'Change requested'; p.clientComment = comment.slice(0, 500); p.locked = false; }
    else { p.locked = false; p.cstatus = 'Updated'; } // unlock -> back to review
    title = p.topic || p.title || '';
    tx.update(ref, { snapshot: s, syncedAt: Date.now() });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: String(snap.get('uid') || ''), clientId, planId, cact, comment: comment.slice(0, 500), by: by.slice(0, 80), at: Date.now(), topic: (p.topic || p.title || '').slice(0, 140), format: p.format || p.kind || '' });
    return true;
  });
  return ok ? { title } : 'bad';
}

export async function clientContentApprove(clientId: string, planId: string, by: string): Promise<'ok' | 'bad'> {
  const r = await contentAct(clientId, planId, 'approve', '', by);
  if (r === 'bad') return 'bad';
  await send({ title: `✅ Content approved: ${r.title}`, body: by ? `Approved by ${by}.` : 'Approved in the calendar.', path: '/', tag: `portal-content-${clientId}` }).catch(() => 0);
  return 'ok';
}
export async function clientContentChange(clientId: string, planId: string, comment: string, by: string): Promise<'ok' | 'bad'> {
  const r = await contentAct(clientId, planId, 'change', comment, by);
  if (r === 'bad') return 'bad';
  await send({ title: `✏️ Change requested: ${r.title}`, body: `“${comment}”`, path: '/', tag: `portal-content-${clientId}` }).catch(() => 0);
  return 'ok';
}
export async function clientContentUnlock(clientId: string, planId: string, by: string): Promise<'ok' | 'bad'> {
  const r = await contentAct(clientId, planId, 'unlock', '', by);
  return r === 'bad' ? 'bad' : 'ok';
}

// Approve every post in a month that isn't already locked. Records each (who + when).
export async function clientContentApproveMonth(clientId: string, month: string, by: string): Promise<{ approved: number } | 'bad'> {
  if (!/^\d{4}-\d{2}$/.test(month)) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  let approved = 0;
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const s = cleanSnapshot(snap.get('snapshot'));
    const nowIso = new Date().toISOString();
    const uid = String(snap.get('uid') || '');
    s.plans.forEach((p) => {
      if (!p.date.startsWith(month) || p.locked) return;
      p.cstatus = 'Approved'; p.locked = true; if (by) p.approvedBy = by.slice(0, 80); p.approvedAt = nowIso; delete p.changeRequested;
      approved++;
      tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid, clientId, planId: p.id, cact: 'approve', comment: '', by: by.slice(0, 80), at: Date.now(), topic: (p.topic || p.title || '').slice(0, 140), format: p.format || p.kind || '' });
    });
    if (approved) tx.update(ref, { snapshot: s, syncedAt: Date.now() });
    return true;
  });
  return ok ? { approved } : 'bad';
}

// contentCalendarV1 Stage 4: a client edits a post's script/caption. The previous text
// is kept in editHistory (never a silent overwrite), status becomes 'Updated' (needs
// our review, NOT auto-approved). Locked posts can't be edited. Survives sync (cact=edit).
export async function clientContentEdit(clientId: string, planId: string, field: 'script' | 'caption', text: string, by: string): Promise<{ title: string } | 'bad' | 'locked'> {
  if (!planId || (field !== 'script' && field !== 'caption')) return 'bad';
  const after = String(text || '').slice(0, 6000);
  const ref = crmDb().collection(PORTALS).doc(clientId);
  let title = '';
  const res = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return 'bad' as const;
    const s = cleanSnapshot(snap.get('snapshot'));
    const p = s.plans.find((x) => x.id === planId);
    if (!p) return 'bad' as const;
    if (p.locked) return 'locked' as const;
    const before = String(p[field] || '');
    if (before === after) return 'bad' as const; // no change
    const at = new Date().toISOString();
    const entry = { field, before, after, by: by.slice(0, 80), at };
    p.editHistory = [...(p.editHistory || []), entry].slice(-40);
    p[field] = after;
    p.cstatus = 'Updated';
    title = p.topic || p.title || '';
    tx.update(ref, { snapshot: s, syncedAt: Date.now() });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: String(snap.get('uid') || ''), clientId, planId, cact: 'edit', field, before, after, by: by.slice(0, 80), at: Date.now(), editAt: at, topic: (p.topic || p.title || '').slice(0, 140), format: p.format || p.kind || '' });
    return 'ok' as const;
  });
  if (res === 'ok') { await send({ title: `✏️ Script edited: ${title}`, body: by ? `${by} edited the ${field} — review.` : `The ${field} was edited — review.`, path: '/', tag: `portal-content-${clientId}` }).catch(() => 0); return { title }; }
  return res;
}

// Restore the agency's previous version of a field (the 'before' of the latest edit).
export async function clientContentRestore(clientId: string, planId: string, field: 'script' | 'caption', by: string): Promise<'ok' | 'bad'> {
  if (!planId || (field !== 'script' && field !== 'caption')) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const s = cleanSnapshot(snap.get('snapshot'));
    const p = s.plans.find((x) => x.id === planId);
    if (!p) return false;
    const last = [...(p.editHistory || [])].reverse().find((e) => e.field === field);
    if (!last) return false;
    const at = new Date().toISOString();
    const entry = { field, before: String(p[field] || ''), after: last.before, by: by.slice(0, 80), at };
    p.editHistory = [...(p.editHistory || []), entry].slice(-40);
    p[field] = last.before;
    p.cstatus = 'Draft';
    tx.update(ref, { snapshot: s, syncedAt: Date.now() });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: String(snap.get('uid') || ''), clientId, planId, cact: 'edit', field, before: entry.before, after: entry.after, by: by.slice(0, 80), at: Date.now(), editAt: at, topic: (p.topic || p.title || '').slice(0, 140), format: p.format || p.kind || '' });
    return true;
  });
  return ok ? 'ok' : 'bad';
}

// contentCalendarV1 Stage 6 (Part F): add a comment to a post. side='client' from the
// portal, 'agency' from the CRM. Recorded (cact=comment) so it survives sync.
async function addComment(clientId: string, planId: string, text: string, by: string, side: 'client' | 'agency'): Promise<{ title: string } | 'bad'> {
  const t = String(text || '').trim().slice(0, 1000);
  if (!planId || !t) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  let title = '', topic = '', format = '';
  const cid = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const at = new Date().toISOString();
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false; // agency uid is checked by the caller
    const s = cleanSnapshot(snap.get('snapshot'));
    const p = s.plans.find((x) => x.id === planId);
    if (!p) return false;
    p.comments = [...(p.comments || []), { id: cid, side, by: by.slice(0, 80), text: t, at }].slice(-100);
    title = p.topic || p.title || ''; topic = (p.topic || p.title || '').slice(0, 140); format = p.format || p.kind || '';
    tx.update(ref, { snapshot: s, syncedAt: Date.now() });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid: String(snap.get('uid') || ''), clientId, planId, cact: 'comment', commentId: cid, commentText: t, commentSide: side, commentBy: by.slice(0, 80), commentAt: at, by: by.slice(0, 80), at: Date.now(), topic, format });
    return true;
  });
  return ok ? { title } : 'bad';
}
export async function clientAddComment(clientId: string, planId: string, text: string, by: string): Promise<'ok' | 'bad'> {
  const r = await addComment(clientId, planId, text, by, 'client');
  if (r === 'bad') return 'bad';
  await send({ title: `💬 Comment on: ${r.title}`, body: by ? `${by}: ${String(text).slice(0, 80)}` : String(text).slice(0, 80), path: '/', tag: `portal-content-${clientId}` }).catch(() => 0);
  return 'ok';
}

// contentCalendarV1 Stage 6 (Part G): a client suggests a post. Enters as suggestion
// (not live) and comes to the agency for review. Recorded via planNew (so it survives
// sync) + cact=suggest (for "Needs my attention").
export async function clientSuggestPost(clientId: string, date: string, topic: string, script: string, by: string): Promise<'ok' | 'bad'> {
  const d = day(date); const tp = String(topic || '').trim().slice(0, 200);
  if (!d || !tp) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const id = `plan-sug-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const plan: PortalPlan = { id, date: d, kind: 'Post', title: tp, platforms: [], status: 'Idea', topic: tp, format: 'Post', cstatus: 'Draft', suggestion: true, ...(script ? { script: String(script).slice(0, 6000) } : {}) };
  let title = '';
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.get('enabled')) return false;
    const s = cleanSnapshot(snap.get('snapshot'));
    s.plans.push(plan);
    const uid = String(snap.get('uid') || '');
    const now = Date.now();
    title = tp;
    tx.update(ref, { snapshot: s, syncedAt: now });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid, clientId, planId: id, planNew: true, plan, at: now });
    tx.set(crmDb().collection(PORTAL_ACTIONS).doc(), { uid, clientId, planId: id, cact: 'suggest', topic: tp, format: 'Post', by: by.slice(0, 80), at: now });
    return true;
  });
  if (!ok) return 'bad';
  await send({ title: `💡 New post suggestion: ${title}`, body: by ? `Suggested by ${by} for ${d}.` : `Suggested for ${d}.`, path: '/', tag: `portal-content-${clientId}` }).catch(() => 0);
  return 'ok';
}

// Agency (CRM) side — write directly to the client's doc (uid-checked).
export async function adminContentReply(user: CrmUser, clientId: string, planId: string, text: string): Promise<boolean> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap0 = await ref.get();
  if (!snap0.exists || snap0.get('uid') !== user.uid) return false;
  const r = await addComment(clientId, planId, text, 'Techinfigo', 'agency');
  if (r === 'bad') return false;
  await send({ title: `💬 Techinfigo replied`, body: String(text).slice(0, 80), path: '/', tag: `portal-content-${clientId}` }).catch(() => 0);
  return true;
}
export async function adminAcceptSuggestion(user: CrmUser, clientId: string, planId: string): Promise<boolean> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.get('uid') !== user.uid) return false;
    const s = cleanSnapshot(snap.get('snapshot'));
    const p = s.plans.find((x) => x.id === planId);
    if (!p) return false;
    delete p.suggestion; p.cstatus = 'Draft';
    tx.update(ref, { snapshot: s, syncedAt: Date.now() });
    return true;
  });
  if (!ok) return false;
  // Clear the planNew/suggest markers so it isn't re-flagged as a suggestion on sync.
  const marks = await crmDb().collection(PORTAL_ACTIONS).where('clientId', '==', clientId).where('planId', '==', planId).get();
  await Promise.all(marks.docs.filter((d) => d.get('planNew') || d.get('cact') === 'suggest').map((d) => d.ref.delete()));
  await send({ title: `✅ Suggestion accepted`, body: 'Your suggested post was added to the calendar.', path: '/', tag: `portal-content-${clientId}` }).catch(() => 0);
  return true;
}
export async function adminReturnSuggestion(user: CrmUser, clientId: string, planId: string, reason: string): Promise<boolean> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const ok = await crmDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.get('uid') !== user.uid) return false;
    const s = cleanSnapshot(snap.get('snapshot'));
    const before = s.plans.length;
    s.plans = s.plans.filter((x) => x.id !== planId);
    if (s.plans.length === before) return false;
    tx.update(ref, { snapshot: s, syncedAt: Date.now() });
    return true;
  });
  if (!ok) return false;
  const marks = await crmDb().collection(PORTAL_ACTIONS).where('clientId', '==', clientId).where('planId', '==', planId).get();
  await Promise.all(marks.docs.filter((d) => d.get('planNew') || d.get('cact') === 'suggest').map((d) => d.ref.delete()));
  await send({ title: `↩ Suggestion returned`, body: reason ? `“${String(reason).slice(0, 120)}”` : 'Your suggestion was returned.', path: '/', tag: `portal-content-${clientId}` }).catch(() => 0);
  return true;
}

/* ---------------------------------------------------------- CRM (owner) */

export type PortalTeamMember = { name: string; phone: string };
export type PortalSetup = { clientId: string; enabled: boolean; phone: string; syncedAt: number; hasPassword: boolean; team?: PortalTeamMember[]; features?: string[] };

/** Agency adds / updates / removes a client's portal team (each staff logs in with own number + password). */
export async function setPortalTeam(user: CrmUser, raw: Record<string, unknown>): Promise<{ team: PortalTeamMember[] } | string> {
  const clientId = raw.clientId;
  if (!isClientId(clientId)) return 'Bad client.';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists) return 'Set up the portal first.';
  if (snap.get('uid') !== user.uid) return 'Not allowed.';
  const ownerPhone = String(snap.get('phone') || '');
  const existing = Array.isArray(snap.get('members')) ? (snap.get('members') as Array<{ id?: string; v?: number; active?: boolean; name?: string; phone?: string; passHash?: string; role?: string; perms?: MemberPerms }>) : [];
  const inRaw = Array.isArray(raw.members) ? (raw.members as Array<Record<string, unknown>>) : [];
  // Step 3: the Super-Admin team-size limit for this client (default 5).
  const limits = (snap.get('limits') || {}) as Partial<PortalLimits>;
  const maxTeam = Math.max(0, Math.min(50, Number(limits.maxTeam ?? PORTAL_LIMITS_DEFAULT.maxTeam)));
  if (inRaw.length > maxTeam) return `This client is allowed up to ${maxTeam} team member${maxTeam === 1 ? '' : 's'}.`;
  const roles: MemberRole[] = ['manager', 'sales', 'reception', 'siteteam', 'custom'];
  const members: { id: string; v: number; active: boolean; name: string; phone: string; passHash: string; role: MemberRole; perms: MemberPerms }[] = [];
  const seen = new Set<string>();
  for (const it of inRaw) {
    const name = typeof it.name === 'string' ? it.name.trim().slice(0, 60) : '';
    const phone = cleanPhone(it.phone);
    if (!phone) return 'Each team member needs a 10-digit mobile number.';
    if (phone === ownerPhone) return 'A team member’s number must be different from the owner’s login number.';
    if (seen.has(phone)) return 'Each team member needs a different mobile number.';
    seen.add(phone);
    const prev = existing.find((x) => x && x.phone === phone);
    const pass = typeof it.password === 'string' ? it.password : '';
    if (pass && (pass.length < 8 || pass.length > 100)) return 'Password must be at least 8 characters.';
    let passHash = prev && prev.passHash ? String(prev.passHash) : '';
    // I1: a stable id per member, and a version that bumps when the password changes
    // (so an old session for that member is logged out at once).
    const id = String(prev?.id || `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
    let v = Number(prev?.v || 1);
    if (pass) { passHash = hashPassword(pass); if (prev) v = v + 1; }
    if (!passHash) return `Set a password for ${name || phone}.`;
    // Role → permissions (Layer 3). Default to 'sales' if none given.
    const role: MemberRole = roles.includes(it.role as MemberRole) ? (it.role as MemberRole) : (prev?.role as MemberRole) || 'sales';
    members.push({ id, v, active: true, name: name || phone, phone, passHash, role, perms: permsForRole(role) });
  }
  // A member's number can't clash with another client's owner login or team.
  for (const m of members) {
    const clashOwner = await crmDb().collection(PORTALS).where('phone', '==', m.phone).limit(3).get();
    if (clashOwner.docs.some((d) => d.id !== clientId)) return `${m.phone} already logs in to another client’s portal.`;
    const clashTeam = await crmDb().collection(PORTALS).where('memberPhones', 'array-contains', m.phone).limit(3).get();
    if (clashTeam.docs.some((d) => d.id !== clientId)) return `${m.phone} is already a team member of another client.`;
  }
  const newPhones = members.map((m) => m.phone);
  // I1: removing a member drops their id, so only THAT member is logged out (their
  // id-based session no longer resolves). The owner and other members stay signed in.
  const update: Record<string, unknown> = { members, memberPhones: newPhones, updatedAt: Date.now() };
  await ref.set(update, { merge: true });
  return { team: members.map((m) => ({ name: m.name, phone: m.phone, role: m.role })) };
}

/** Super-admin: set a client's numeric limits (Layer 1), e.g. max team members. */
export async function setPortalLimits(user: CrmUser, clientId: string, limits: unknown): Promise<boolean> {
  const l = (limits && typeof limits === 'object') ? limits as Record<string, unknown> : {};
  const clean: PortalLimits = {
    maxTeam: Math.max(0, Math.min(50, Number(l.maxTeam ?? PORTAL_LIMITS_DEFAULT.maxTeam))),
    maxSiteTeam: Math.max(0, Math.min(50, Number(l.maxSiteTeam ?? PORTAL_LIMITS_DEFAULT.maxSiteTeam))),
    callNumbers: Math.max(0, Math.min(20, Number(l.callNumbers ?? PORTAL_LIMITS_DEFAULT.callNumbers))),
  };
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return false;
  await ref.update({ limits: clean });
  return true;
}

/** Create / update access. Password is only changed when one is given. */
export async function setupPortal(user: CrmUser, raw: Record<string, unknown>): Promise<PortalSetup | string> {
  const clientId = raw.clientId;
  if (!isClientId(clientId)) return 'Bad client.';
  const phone = cleanPhone(raw.phone);
  if (!phone) return 'Enter the client’s 10-digit mobile number.';
  const password = typeof raw.password === 'string' ? raw.password : '';
  if (password && (password.length < 8 || password.length > 100)) return 'Password must be at least 8 characters.';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (snap.exists && snap.get('uid') !== user.uid) return 'Not allowed.';
  if (!snap.exists && !password) return 'Set a password for the first login.';
  const clash = await crmDb().collection(PORTALS).where('phone', '==', phone).limit(3).get();
  if (clash.docs.some((d) => d.id !== clientId)) return 'This mobile number already logs in to another client’s portal.';
  const enabled = raw.enabled !== false;
  const update: Record<string, unknown> = { uid: user.uid, clientId, phone, enabled, updatedAt: Date.now() };
  if (typeof raw.businessType === 'string' && BUSINESS_TEMPLATES[raw.businessType]) update.businessType = raw.businessType;
  if (!snap.exists) Object.assign(update, { createdAt: Date.now(), passVersion: 1, snapshot: cleanSnapshot({}) });
  if (password) Object.assign(update, { passHash: hashPassword(password), passVersion: Number(snap.get('passVersion') || 0) + 1 });
  if (!enabled) update.passVersion = Number(snap.get('passVersion') || 0) + 1; // signs everyone out
  await ref.set(update, { merge: true });
  return { clientId, enabled, phone, syncedAt: Number(snap.get('syncedAt') || 0), hasPassword: true };
}

/** CRM sends the latest snapshot. Client actions not yet pulled are kept on top. */
export async function syncPortal(user: CrmUser, clientId: string, raw: unknown): Promise<boolean> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return false;
  const s = cleanSnapshot(raw);
  const deleted = new Set<string>(((snap.get('deletedLeads') as string[]) || []).map(String));
  const pending = await crmDb().collection(PORTAL_ACTIONS).where('clientId', '==', clientId).get();
  for (const a of pending.docs.sort((x, y) => Number(x.get('at')) - Number(y.get('at')))) {
    const p = s.plans.find((x) => x.id === a.get('planId'));
    if (!p) continue;
    if (a.get('action') === 'approve') {
      if (p.status === 'Idea' || p.status === 'Making') p.status = 'Approved';
      delete p.changeRequested;
    } else {
      p.changeRequested = true;
      p.clientComment = String(a.get('comment') || '');
    }
  }
  // contentCalendarV1: resurrect client-uploaded posts not yet pulled into the CRM, so
  // an agency sync never loses them. Only acts on planNew actions (none exist until the
  // content importer is used), and only while fresh — safe no-op otherwise.
  for (const a of pending.docs.filter((d) => d.get('planNew')).sort((x, y) => Number(x.get('at')) - Number(y.get('at')))) {
    const pid = String(a.get('planId') || '');
    if (!pid || s.plans.find((x) => x.id === pid)) continue;            // already in the snapshot
    if (Date.now() - Number(a.get('at') || 0) > 7 * 24 * 3600 * 1000) continue; // stale → CRM has it
    const pf = (a.get('plan') || {}) as Record<string, unknown>;
    const date = day(pf.date); const topic = str(pf.topic, 200); const format = str(pf.format, 16);
    if (!date || !topic) continue;
    s.plans.push({
      id: pid, date, kind: (format || 'Other').slice(0, 12), title: topic.slice(0, 140), platforms: [], status: 'Idea',
      format, topic, cstatus: 'Draft',
      ...(str(pf.time, 5) ? { time: str(pf.time, 5) } : {}),
      ...(str(pf.hook, 1000) ? { hook: str(pf.hook, 1000) } : {}),
      ...(str(pf.script, 6000) ? { script: str(pf.script, 6000) } : {}),
      ...(str(pf.caption, 3000) ? { caption: str(pf.caption, 3000) } : {}),
      ...(str(pf.cta, 300) ? { cta: str(pf.cta, 300) } : {}),
      ...(pf.suggestion ? { suggestion: true } : {}),
    });
  }
  // contentCalendarV1: replay content approval actions (approve / change / unlock) so
  // the client's approvals survive an agency sync. Only acts on cact records.
  for (const a of pending.docs.filter((d) => d.get('cact')).sort((x, y) => Number(x.get('at')) - Number(y.get('at')))) {
    const p = s.plans.find((x) => x.id === a.get('planId'));
    if (!p) continue;
    const cact = String(a.get('cact'));
    const by = String(a.get('by') || '');
    if (cact === 'approve') { p.cstatus = 'Approved'; p.locked = true; if (by) p.approvedBy = by; p.approvedAt = new Date(Number(a.get('at')) || Date.now()).toISOString(); delete p.changeRequested; }
    else if (cact === 'change') { p.cstatus = 'Change requested'; p.clientComment = String(a.get('comment') || ''); p.locked = false; }
    else if (cact === 'unlock') { p.locked = false; p.cstatus = 'Updated'; }
    else if (cact === 'edit') {
      const field: 'script' | 'caption' = a.get('field') === 'caption' ? 'caption' : 'script';
      const editAt = String(a.get('editAt') || '');
      // idempotent: skip if this exact edit is already recorded
      if (!(p.editHistory || []).some((e) => e.at === editAt)) {
        p.editHistory = [...(p.editHistory || []), { field, before: String(a.get('before') || ''), after: String(a.get('after') || ''), by, at: editAt || new Date().toISOString() }].slice(-40);
        p[field] = String(a.get('after') || '');
        p.cstatus = 'Updated';
      }
    } else if (cact === 'comment') {
      const cid = String(a.get('commentId') || '');
      if (cid && !(p.comments || []).some((c) => c.id === cid)) {
        const cside: 'agency' | 'client' = a.get('commentSide') === 'agency' ? 'agency' : 'client';
        p.comments = [...(p.comments || []), { id: cid, side: cside, by: String(a.get('commentBy') || ''), text: String(a.get('commentText') || ''), at: String(a.get('commentAt') || new Date().toISOString()) }].slice(-100);
      }
    }
  }
  for (const a of pending.docs.filter((d) => d.get('leadId')).sort((x, y) => Number(x.get('at')) - Number(y.get('at')))) {
    let l = s.leads.find((x) => x.id === a.get('leadId'));
    // Only resurrect a client-added lead while it's still fresh (not yet pulled
    // into the CRM). An older leadNew that's missing from the snapshot was
    // already imported and then deleted — don't bring it back.
    if (!l && a.get('leadNew') && !deleted.has(String(a.get('leadId'))) && Date.now() - Number(a.get('at') || 0) < 30 * 60 * 1000) {
      l = { id: String(a.get('leadId')), name: String(a.get('leadName') || 'Lead'), phone: String(a.get('leadPhone') || ''), source: 'Added by you', status: 'New Lead', ...(String(a.get('leadAddress') || '') ? { address: String(a.get('leadAddress')) } : {}), at: new Date(Number(a.get('at')) || Date.now()).toISOString() };
      s.leads.unshift(l);
    }
    if (!l) continue;
    const st = String(a.get('leadStatus') || '');
    if ((PORTAL_STAGES as readonly string[]).includes(st)) l.status = st as PortalLead['status'];
    const note = String(a.get('leadNote') || '');
    if (note) l.note = note;
    const addr = String(a.get('leadAddress') || '');
    if (addr) l.address = addr;
    const nxt = String(a.get('leadNextFollowUp') || '');
    if (nxt) l.nextFollowUp = nxt;
    const actNote = String(a.get('leadActivityNote') || '');
    if (actNote) {
      l.activity = [{ type: String(a.get('leadActivityType') || 'Other'), note: actNote, at: new Date(Number(a.get('at')) || Date.now()).toISOString() }, ...(l.activity || [])].slice(0, 20);
      if (l.status === 'New Lead') l.status = 'Contacted';
    }
  }
  if (deleted.size) s.leads = s.leads.filter((l) => !deleted.has(l.id));
  await ref.update({ snapshot: s, syncedAt: Date.now() });
  return true;
}

/**
 * Lead(s) deleted in the CRM: drop them from the client's snapshot now and
 * tombstone the ids so no later sync or pending action can bring them back.
 */
export async function markLeadsDeleted(user: CrmUser, clientId: string, leadIds: unknown): Promise<boolean> {
  const ids = (Array.isArray(leadIds) ? leadIds : [leadIds]).map((x) => String(x || '')).filter(Boolean).slice(0, 100);
  if (!ids.length) return false;
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return false;
  const s = cleanSnapshot(snap.get('snapshot'));
  s.leads = s.leads.filter((l) => !ids.includes(l.id));
  await ref.update({ snapshot: s, deletedLeads: FieldValue.arrayUnion(...ids), syncedAt: Date.now() });
  return true;
}

/**
 * Step 11A: a lead restored from Trash in the CRM — lift its tombstone so the
 * next CRM sync can bring it back into the client's portal.
 */
export async function restoreLeadsDeleted(user: CrmUser, clientId: string, leadIds: unknown): Promise<boolean> {
  const ids = (Array.isArray(leadIds) ? leadIds : [leadIds]).map((x) => String(x || '')).filter(Boolean).slice(0, 100);
  if (!ids.length) return false;
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return false;
  await ref.update({ deletedLeads: FieldValue.arrayRemove(...ids) });
  return true;
}

/**
 * Empty Trash — super-admin (agency owner) only. Permanently removes every
 * trashed lead from this client's portal: drops it from the snapshot, tombstones
 * it (deletedLeads) so a later CRM sync never brings it back, and clears the
 * trashedLeads map. The agency CRM keeps its own copy — this only affects the portal.
 */
export async function adminEmptyTrash(user: CrmUser, clientId: string): Promise<{ emptied: number } | false> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return false;
  const trashedMap = (snap.get('trashedLeads') || {}) as Record<string, number>;
  const ids = Object.keys(trashedMap);
  if (!ids.length) return { emptied: 0 };
  const s = cleanSnapshot(snap.get('snapshot'));
  s.leads = s.leads.filter((l) => !ids.includes(l.id));
  const upd: Record<string, unknown> = { snapshot: s, deletedLeads: FieldValue.arrayUnion(...ids), syncedAt: Date.now() };
  ids.forEach((id) => { upd[`trashedLeads.${id}`] = FieldValue.delete(); });
  await ref.update(upd);
  return { emptied: ids.length };
}

/** Which portal tabs are unlocked for a client (set from the CRM). Leads is always on. */
const PORTAL_FEATURES = ['leads', 'customers', 'siteteam', 'sources', 'home', 'calendar', 'payments', 'docs', 'apps'];
export async function setPortalFeatures(user: CrmUser, clientId: string, features: unknown): Promise<boolean> {
  const list = Array.from(new Set((Array.isArray(features) ? features : []).map((f) => String(f)).filter((f) => PORTAL_FEATURES.includes(f))));
  if (!list.includes('leads')) list.unshift('leads');
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return false;
  await ref.update({ features: list });
  return true;
}

/** Layer 2: the Client Admin (owner) flips their own settings, within what the Super Admin gave. */
export async function clientSetSettings(clientId: string, patch: Record<string, unknown>): Promise<'ok' | 'bad'> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || !snap.get('enabled')) return 'bad';
  const cur = (snap.get('clientSettings') || {}) as Partial<ClientSettings>;
  const next: ClientSettings = {
    whatsappAlerts: typeof patch.whatsappAlerts === 'boolean' ? patch.whatsappAlerts : (cur.whatsappAlerts ?? CLIENT_SETTINGS_DEFAULT.whatsappAlerts),
    notContactedAlert: typeof patch.notContactedAlert === 'boolean' ? patch.notContactedAlert : (cur.notContactedAlert ?? CLIENT_SETTINGS_DEFAULT.notContactedAlert),
    autoStage: typeof patch.autoStage === 'boolean' ? patch.autoStage : (cur.autoStage ?? CLIENT_SETTINGS_DEFAULT.autoStage),
  };
  await ref.set({ clientSettings: next }, { merge: true });
  return 'ok';
}

/** Step 10: Super-admin turns a client's optional automations on/off. */
export async function setPortalAutomations(user: CrmUser, clientId: string, patch: Record<string, unknown>): Promise<boolean> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return false;
  const cur = (snap.get('automations') || {}) as Partial<ClientAutomations>;
  const next: ClientAutomations = {
    whatsappWelcome: typeof patch.whatsappWelcome === 'boolean' ? patch.whatsappWelcome : (cur.whatsappWelcome ?? false),
    sourceSummary: typeof patch.sourceSummary === 'boolean' ? patch.sourceSummary : (cur.sourceSummary ?? false),
    monthlyReport: typeof patch.monthlyReport === 'boolean' ? patch.monthlyReport : (cur.monthlyReport ?? false),
  };
  await ref.set({ automations: next }, { merge: true });
  return true;
}

/** Step 10C: build a month's report from the client's own data (real numbers only). */
export async function generatePortalReport(clientId: string, monthKey?: string): Promise<'ok' | 'bad'> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists) return 'bad';
  const month = monthKey || new Date().toISOString().slice(0, 7);
  const s = cleanSnapshot(snap.get('snapshot'));
  const monthLeads = s.leads.filter((l) => (l.at || '').slice(0, 7) === month);
  const bySourceMap = new Map<string, number>();
  for (const l of monthLeads) { const src = (l.source || 'Other').trim() || 'Other'; bySourceMap.set(src, (bySourceMap.get(src) || 0) + 1); }
  const bySource = [...bySourceMap.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count);
  const customers = (Array.isArray(snap.get('customers')) ? snap.get('customers') : []) as PortalCustomer[];
  let sales = 0; let conversions = 0;
  for (const c of customers) for (const p of (c.purchases || [])) if ((p.date || '').slice(0, 7) === month) { sales += p.amount || 0; conversions++; }
  const posts = s.plans.filter((p) => (p.date || '').slice(0, 7) === month && p.status === 'Done').length;
  const report: PortalReport = { id: `rep-${month}`, month, createdAt: new Date().toISOString(), leads: monthLeads.length, bySource, conversions, sales, posts };
  const reports = (Array.isArray(snap.get('reports')) ? snap.get('reports') : []) as PortalReport[];
  const next = [report, ...reports.filter((r) => r.month !== month)].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 12);
  await ref.set({ reports: next }, { merge: true });
  return 'ok';
}

/**
 * Step 10C: daily cron hook. On the 1st of the month, build last month's report
 * for every client who has the monthly-report automation turned on. Safe to run
 * any day — it only acts on the 1st, and re-running the same day just rebuilds
 * the same report (no duplicates, no data touched).
 */
export async function runMonthlyReports(nowMs = Date.now()): Promise<{ generated: number }> {
  if (!isCrmConfigured()) return { generated: 0 };
  // Use IST so "the 1st" matches the client's local month.
  const ist = new Date(nowMs + 5.5 * 3600000);
  if (ist.getUTCDate() !== 1) return { generated: 0 };
  // Previous month (the one that just ended), as YYYY-MM.
  const prev = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - 1, 1));
  const month = prev.toISOString().slice(0, 7);
  const all = await crmDb().collection(PORTALS).get();
  let generated = 0;
  for (const doc of all.docs) {
    const autom = (doc.get('automations') || {}) as Partial<ClientAutomations>;
    if (!autom.monthlyReport) continue;
    const r = await generatePortalReport(doc.id, month).catch(() => 'bad' as const);
    if (r === 'ok') generated++;
  }
  return { generated };
}

/**
 * Phase 4: super-admin reads a client's portal-only data (things the CRM does not
 * hold locally): the client's own Customers list, their portal team, and the
 * business type. Leads stay the CRM's own records; this fills in the rest so the
 * Clients workspace shows real money and staff numbers.
 */
export async function adminClientExtras(user: CrmUser, clientId: string): Promise<{ ok: boolean; businessType: string; stageV2: boolean; customers: PortalCustomer[]; members: { name: string; phone: string; role: string }[]; fieldMap: Record<string, string>; trashedCount: number }> {
  const empty = { ok: false, businessType: 'general', stageV2: false, customers: [] as PortalCustomer[], members: [] as { name: string; phone: string; role: string }[], fieldMap: {} as Record<string, string>, trashedCount: 0 };
  if (!isClientId(clientId)) return empty;
  const snap = await crmDb().collection(PORTALS).doc(clientId).get();
  if (!snap.exists || snap.get('uid') !== user.uid) return empty;
  const customers = (Array.isArray(snap.get('customers')) ? snap.get('customers') : []) as PortalCustomer[];
  const rawMembers = Array.isArray(snap.get('members')) ? (snap.get('members') as Array<{ name?: string; phone?: string; role?: string }>) : [];
  const members = rawMembers.map((m) => ({ name: str(m?.name, 80), phone: str(m?.phone, 20), role: str(m?.role, 20) || 'sales' })).filter((m) => m.name);
  const fieldMap = (snap.get('fieldMap') && typeof snap.get('fieldMap') === 'object') ? (snap.get('fieldMap') as Record<string, string>) : {};
  const trashedCount = Object.keys((snap.get('trashedLeads') || {}) as Record<string, number>).length;
  return { ok: true, businessType: String(snap.get('businessType') || '') || 'general', stageV2: String(snap.get('stageModel') || '') === 'v2', customers, members, fieldMap, trashedCount };
}

/** Super-admin: read a client's lead-capture webhook token (to show/copy the URL). */
export async function portalWebhookToken(user: CrmUser, clientId: string): Promise<string | null> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return null;
  let token = String(snap.get('webhookToken') || '');
  if (!token) { token = randomBytes(16).toString('hex'); await ref.set({ webhookToken: token }, { merge: true }).catch(() => {}); }
  return token;
}

/** Super-admin: switch a client's pipeline to the 5-stage model ('v2') or back to legacy (''). */
// Form mapping: save a client's per-form field override (their field name → our field).
export async function setPortalFieldMap(user: CrmUser, clientId: string, fieldMap: unknown): Promise<boolean> {
  const STD = ['name', 'phone', 'email', 'address', 'message', 'company', 'city', 'source'];
  const src = (fieldMap && typeof fieldMap === 'object') ? (fieldMap as Record<string, unknown>) : {};
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) {
    const key = String(k || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);
    const target = String(v || '').toLowerCase();
    if (key && STD.includes(target)) clean[key] = target;
    if (Object.keys(clean).length >= 30) break;
  }
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return false;
  await ref.update({ fieldMap: clean });
  return true;
}

export async function setStageModel(user: CrmUser, clientId: string, model: unknown): Promise<boolean> {
  const value = String(model || '') === 'v2' ? 'v2' : '';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return false;
  await ref.update({ stageModel: value });
  return true;
}

/** #4 Lead powers (leadPowersV1): save the admin's per-role power overrides on the
 *  portal client doc. Sanitised to known roles + boolean perm keys only. An empty map
 *  means "use the role presets" — the login merge then changes nothing. */
export async function setPortalRolePerms(user: CrmUser, clientId: string, rolePerms: unknown): Promise<boolean> {
  const ROLE_KEYS = ['manager', 'sales', 'reception', 'siteteam'];
  const PERM_KEYS = ['view', 'add', 'edit', 'del', 'download', 'changeStage', 'markLost', 'markVisit', 'seeFullPhone', 'settings', 'assign', 'import'];
  const src = (rolePerms && typeof rolePerms === 'object') ? (rolePerms as Record<string, unknown>) : {};
  const clean: Record<string, Record<string, boolean>> = {};
  for (const role of ROLE_KEYS) {
    const ov = src[role];
    if (ov && typeof ov === 'object') {
      const o: Record<string, boolean> = {};
      for (const k of PERM_KEYS) if (typeof (ov as Record<string, unknown>)[k] === 'boolean') o[k] = (ov as Record<string, boolean>)[k];
      if (Object.keys(o).length) clean[role] = o;
    }
  }
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return false;
  await ref.update({ rolePerms: clean });
  return true;
}

/** #4 Stage 2 (leadPowersV1): save the admin's per-role allowed stage ids on the portal
 *  client doc. Sanitised to known roles + the 5 canonical stage ids. An empty list for a
 *  role means "all stages" — the login filter then changes nothing for that role. */
export async function setPortalRoleStages(user: CrmUser, clientId: string, roleStages: unknown): Promise<boolean> {
  const ROLE_KEYS = ['manager', 'sales', 'reception', 'siteteam'];
  const STAGE_IDS = ['new', 'contacted', 'interested', 'converted', 'lost'];
  const src = (roleStages && typeof roleStages === 'object') ? (roleStages as Record<string, unknown>) : {};
  const clean: Record<string, string[]> = {};
  for (const role of ROLE_KEYS) {
    const arr = src[role];
    if (Array.isArray(arr)) {
      const ids = arr.filter((x): x is string => typeof x === 'string' && STAGE_IDS.includes(x));
      if (ids.length) clean[role] = Array.from(new Set(ids));
    }
  }
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('uid') !== user.uid) return false;
  await ref.update({ roleStages: clean });
  return true;
}

export async function portalStatus(user: CrmUser): Promise<PortalSetup[]> {
  const docs = await crmDb().collection(PORTALS).where('uid', '==', user.uid).get();
  return docs.docs.map((d) => {
    const members = Array.isArray(d.get('members')) ? (d.get('members') as Array<{ name?: string; phone?: string }>) : [];
    return { clientId: d.id, enabled: !!d.get('enabled'), phone: String(d.get('phone') || ''), syncedAt: Number(d.get('syncedAt') || 0), hasPassword: !!d.get('passHash'), team: members.map((m) => ({ name: String(m?.name || ''), phone: String(m?.phone || '') })), features: Array.isArray(d.get('features')) ? (d.get('features') as unknown[]).map((f) => String(f)) : ['leads'] };
  });
}

export type PortalAction = { id: string; clientId: string; planId: string; action: 'approve' | 'change'; comment: string; at: number; leadId?: string; leadStatus?: string; leadNote?: string; leadNew?: boolean; leadName?: string; leadPhone?: string; leadNextFollowUp?: string; leadActivityType?: string; leadActivityNote?: string; leadActivityBy?: string };

export async function pullActions(user: CrmUser): Promise<PortalAction[]> {
  const docs = await crmDb().collection(PORTAL_ACTIONS).where('uid', '==', user.uid).get();
  return docs.docs
    // contentCalendarV1: content actions (cact) and imported-post markers (planNew) are
    // handled by the content-review feed + sync replay — never by the lead/approve pull,
    // so they are not acked/deleted here.
    .filter((d) => !d.get('cact') && !d.get('planNew'))
    .map((d) => ({ id: d.id, clientId: String(d.get('clientId')), planId: String(d.get('planId') || ''), action: d.get('action') === 'change' ? ('change' as const) : ('approve' as const), comment: String(d.get('comment') || ''), at: Number(d.get('at') || 0), ...(d.get('leadId') ? { leadId: String(d.get('leadId')), leadStatus: String(d.get('leadStatus') || ''), leadNote: String(d.get('leadNote') || ''), leadNextFollowUp: String(d.get('leadNextFollowUp') || ''), leadActivityType: String(d.get('leadActivityType') || ''), leadActivityNote: String(d.get('leadActivityNote') || ''), leadActivityBy: String(d.get('leadActivityBy') || ''), ...(d.get('leadNew') ? { leadNew: true, leadName: String(d.get('leadName') || ''), leadPhone: String(d.get('leadPhone') || '') } : {}) } : {}) }))
    .sort((a, b) => a.at - b.at);
}

export async function ackActions(user: CrmUser, ids: unknown): Promise<void> {
  const list = (Array.isArray(ids) ? ids : []).filter((x): x is string => typeof x === 'string' && /^[\w-]{1,40}$/.test(x)).slice(0, 200);
  const col = crmDb().collection(PORTAL_ACTIONS);
  await Promise.all(
    list.map(async (id) => {
      const ref = col.doc(id);
      const snap = await ref.get();
      if (snap.exists && snap.get('uid') === user.uid) await ref.delete();
    }),
  );
}

// contentCalendarV1 Stage 5: the "Needs my attention" feed — content approvals, change
// requests and edits by clients. READ-ONLY (does not delete), so the actions stay for
// sync replay until the agency marks them reviewed.
export type ContentReview = { id: string; clientId: string; planId: string; cact: 'approve' | 'change' | 'edit' | 'comment' | 'suggest'; field?: string; topic: string; format: string; comment?: string; by: string; at: number };
export async function pullContentReviews(user: CrmUser): Promise<ContentReview[]> {
  const docs = await crmDb().collection(PORTAL_ACTIONS).where('uid', '==', user.uid).get();
  const kinds = ['approve', 'change', 'edit', 'comment', 'suggest'];
  return docs.docs
    .filter((d) => d.get('cact') && kinds.includes(String(d.get('cact'))))
    // Agency's own replies aren't "needs my attention" — only the client's actions are.
    .filter((d) => !(d.get('cact') === 'comment' && d.get('commentSide') === 'agency'))
    .map((d) => ({ id: d.id, clientId: String(d.get('clientId')), planId: String(d.get('planId') || ''), cact: String(d.get('cact')) as ContentReview['cact'], field: String(d.get('field') || ''), topic: String(d.get('topic') || ''), format: String(d.get('format') || ''), comment: String(d.get('cact') === 'comment' ? d.get('commentText') || '' : d.get('comment') || ''), by: String(d.get('by') || ''), at: Number(d.get('at') || 0) }))
    .sort((a, b) => b.at - a.at);
}
// consentRecordV1 Stage 2: append a tamper-proof consent record into the agency's own
// store (users/{agencyUid}/consentRecords). Append-only: only ever creates a new doc.
// Holds proof fields only — never a password, OTP, token or lead data.
function consentHashServer(parts: (string | number)[]): string {
  const s = parts.join('|'); let h = 0; for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; } return 'h' + (h >>> 0).toString(36);
}
export async function clientConsent(clientId: string, action: 'consent given' | 'consent withdrawn', version: string, permissions: string[], device: string, by: string): Promise<'ok' | 'bad'> {
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists) return 'bad';
  const uid = String(snap.get('uid') || '');
  if (!uid) return 'bad';
  const perms = (Array.isArray(permissions) ? permissions : []).map((p) => String(p).slice(0, 30)).slice(0, 20);
  const dev = String(device || '').slice(0, 200);
  const clientTime = Date.now();
  const who = String(by || '').slice(0, 120) || 'Client user';
  const hash = consentHashServer([who, 'client', clientId, perms.join(','), version, action, dev, clientTime]);
  try {
    await crmDb().collection('users').doc(uid).collection('consentRecords').add({
      action, version: String(version || '').slice(0, 40), permissions: perms, who, role: 'client', clientId, device: dev, source: 'portal', clientTime, at: FieldValue.serverTimestamp(), hash,
    });
  } catch { return 'bad'; }
  return 'ok';
}

// errorLogV1 Stage 3: a portal user reports a problem — lands in the agency's own Error
// Log (users/{agencyUid}/errorLogs), marked "reported by user". No lead data is added.
export async function clientReportProblem(clientId: string, note: string, screenshot: string, page: string, by: string): Promise<'ok' | 'bad'> {
  const n = String(note || '').trim().slice(0, 500);
  if (!n) return 'bad';
  const ref = crmDb().collection(PORTALS).doc(clientId);
  const snap = await ref.get();
  if (!snap.exists) return 'bad';
  const uid = String(snap.get('uid') || '');
  if (!uid) return 'bad';
  const business = cleanSnapshot(snap.get('snapshot')).business || '';
  const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const sc = typeof screenshot === 'string' && screenshot.startsWith('data:image') ? screenshot.slice(0, 900000) : '';
  try {
    await crmDb().collection('users').doc(uid).collection('errorLogs').doc(id).set({
      page: String(page || 'portal').slice(0, 120), action: 'user report (portal)', message: n.slice(0, 120), note: n,
      role: 'client', clientId, device: 'client portal', reported: true, count: 1,
      firstAt: FieldValue.serverTimestamp(), lastAt: FieldValue.serverTimestamp(), resolved: false,
      ...(sc ? { screenshot: sc } : {}),
    });
  } catch { return 'bad'; }
  await send({ title: `🛟 ${business || 'Client'} reported a problem`, body: n.slice(0, 80), path: '/', tag: `portal-report-${clientId}` }).catch(() => 0);
  return 'ok';
}

// errorLogV1 Stage 2: email the agency on a SERIOUS error, grouped + rate-limited.
// Same error → at most one email an hour; at most 8 alert emails an hour overall, so
// a storm never floods the inbox. State lives in the agency's own Firestore.
export async function adminErrorAlert(user: CrmUser, payload: { sig?: string; message?: string; page?: string; action?: string; count?: number }): Promise<'sent' | 'skipped'> {
  const sig = String(payload.sig || '').slice(0, 40);
  if (!sig) return 'skipped';
  const ref = crmDb().collection('users').doc(user.uid).collection('meta').doc('errorAlerts');
  const now = Date.now(); const HOUR = 3600e3; const CAP = 8;
  let decision: 'sent' | 'skipped' = 'skipped';
  try {
    await crmDb().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const d = (snap.exists ? snap.data() : {}) as { windowStart?: number; sent?: number; perSig?: Record<string, number> };
      let windowStart = Number(d.windowStart || 0); let sent = Number(d.sent || 0);
      if (now - windowStart > HOUR) { windowStart = now; sent = 0; }
      const perSig = { ...(d.perSig || {}) };
      if (perSig[sig] && now - perSig[sig] < HOUR) return;   // same error already emailed this hour
      if (sent >= CAP) return;                                // hourly flood cap
      perSig[sig] = now; sent += 1;
      for (const k of Object.keys(perSig)) if (now - perSig[k] > 2 * HOUR) delete perSig[k];
      tx.set(ref, { windowStart, sent, perSig }, { merge: true });
      decision = 'sent';
    });
  } catch { return 'skipped'; }
  if ((decision as string) !== 'sent') return 'skipped';
  const esc = (s: string) => String(s || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
  const subject = `⚠️ CRM error: ${String(payload.message || 'A problem occurred').slice(0, 80)}`;
  const html = emailShell('A serious error happened in your CRM', `<p style="font-weight:bold">${esc(String(payload.message || ''))}</p><p>Page: ${esc(String(payload.page || '—'))}<br>Action: ${esc(String(payload.action || '—'))}<br>Seen: ${Number(payload.count || 1)} time(s)</p><p>Open your CRM → Settings → Error Log for full details. (Server errors are in Vercel.)</p>`);
  const r = await sendEmail(user.email, subject, html).catch(() => ({ ok: false }));
  return r.ok ? 'sent' : 'skipped';
}

export async function markContentReviewed(user: CrmUser, ids: unknown): Promise<void> {
  const list = (Array.isArray(ids) ? ids : []).filter((x): x is string => typeof x === 'string' && /^[\w-]{1,40}$/.test(x)).slice(0, 300);
  const col = crmDb().collection(PORTAL_ACTIONS);
  await Promise.all(list.map(async (id) => {
    const ref = col.doc(id); const snap = await ref.get();
    if (snap.exists && snap.get('uid') === user.uid && snap.get('cact')) await ref.delete();
  }));
}
