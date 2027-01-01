/** Client portal data shapes. Pure types, safe for the browser. */

export type PortalPlan = {
  id: string;
  date: string;
  time?: string;
  kind: string;
  title: string;
  platforms: string[];
  status: 'Idea' | 'Making' | 'Approved' | 'Done';
  previewUrl?: string;
  postUrl?: string;                // link to the live post after publishing
  clientComment?: string;
  changeRequested?: boolean;
  // contentCalendarV1 (additive, optional — old plans simply don't have these):
  format?: string;                 // Reel / Carousel / Story / Post (falls back to kind)
  topic?: string;                  // falls back to title
  hook?: string;
  script?: string;
  caption?: string;
  cta?: string;
  cstatus?: ContentStatus;         // richer approval status for the calendar
  approvedBy?: string;
  approvedAt?: string;
  locked?: boolean;                // locked after approval
  suggestion?: boolean;            // a client "Suggest a post" entry, not live yet
  editHistory?: ContentEdit[];     // never overwrite silently — keep every version
  comments?: PortalComment[];      // Part F: the back-and-forth thread on this post
  returnReason?: string;           // Part G: why a suggestion was returned
};

// contentCalendarV1 (Part D): one recorded edit to a post's script/caption.
export type ContentEdit = { field: 'script' | 'caption'; before: string; after: string; by: string; at: string };
// contentCalendarV1 (Part F): one comment on a post.
export type PortalComment = { id: string; side: 'client' | 'agency'; by: string; text: string; at: string };

// contentCalendarV1 approval flow (Part C).
export type ContentStatus = 'Draft' | 'Sent for approval' | 'Approved' | 'Change requested' | 'Updated';
export type PortalPayment = { amount: number; date: string; mode: string };
export type PortalInvoice = { id: string; number: string; issueDate: string; dueDate: string; total: number; paid: number; due: number; status: string; gst?: boolean; taxRate?: number; paidDate?: string; payments?: PortalPayment[] };
export type PortalService = { name: string; cost: number; billingType: string };
export type PortalDoc = { title: string; url: string; date?: string };
export type PortalFollowUp = { type: string; note: string; at: string; by?: string };
// Same pipeline stages as the agency CRM, minus the internal "Audit" stage.
export type PortalLeadStatus = 'New Lead' | 'Contacted' | 'Proposal Sent' | 'Negotiation' | 'Closed Won' | 'Closed Lost';
export const PORTAL_STAGES: PortalLeadStatus[] = ['New Lead', 'Contacted', 'Proposal Sent', 'Negotiation', 'Closed Won', 'Closed Lost'];
export type PortalLead = {
  id: string;
  name: string;
  company?: string;
  phone?: string;
  email?: string;
  address?: string;            // area / city / address — where the lead is from
  source?: string;
  status: PortalLeadStatus;     // agency CRM roll-up status
  stage?: string;               // the client's own pipeline stage (per business type)
  note?: string;
  at?: string;                  // ISO datetime the lead was added
  stageAt?: string;             // ISO datetime the pipeline stage was last changed
  stageHistory?: { from: string; to: string; fromId: string; toId: string; by: string; at: string; where: string }[]; // Phase 3d
  visit?: { status?: string; feedback?: string; note?: string; by?: string; at?: string; done?: boolean }; // Step 6 site visit outcome
  nextFollowUp?: string;        // ISO datetime of the next planned call/visit
  activity?: PortalFollowUp[];  // recent logged activity, newest first
  priority?: 'Hot' | 'Warm' | 'Cold';  // how likely to convert — set by the client
  owner?: string;                       // team member assigned to this lead
  details?: Record<string, string>;    // business-specific fields (per lead template)
  interestTags?: string[];             // tag ids — which property/service/course this lead is for
};

/* A lead tag the client can organise leads by (their properties, services, courses…). */
export type PortalTag = { id: string; name: string; color?: string };

/* -------- Per-business lead-form templates (extra fields + suggestions) -------- */
export type LeadFieldKind = 'text' | 'number' | 'date' | 'select' | 'chips';
export type LeadField = { key: string; label: string; kind: LeadFieldKind; placeholder?: string; options?: string[] };
export const LEAD_SOURCES = ['Website', 'Call', 'Walk-in', 'Meta Ads', 'Google', 'IndiaMART', 'JustDial', 'WhatsApp', 'Referral', 'Other'];
// Only three templates for now; every other business type falls back to 'general'.
export const LEAD_TEMPLATES: Record<string, LeadField[]> = {
  general: [
    { key: 'service', label: 'Interested in', kind: 'text', placeholder: "e.g. what they're looking for" },
    { key: 'budget', label: 'Budget', kind: 'text', placeholder: 'e.g. their budget' },
    { key: 'email', label: 'Email', kind: 'text', placeholder: 'name@email.com' },
    { key: 'source', label: 'Source', kind: 'select', options: LEAD_SOURCES },
  ],
  clinic: [
    { key: 'treatment', label: 'Treatment interested', kind: 'select', options: ['Teeth cleaning', 'Braces', 'Root canal', 'Teeth whitening', 'Implant', 'Skin treatment', 'Hair treatment', 'Consultation', 'Other'] },
    { key: 'appointment', label: 'Appointment date & time', kind: 'date' },
    { key: 'budget', label: 'Budget', kind: 'text', placeholder: 'e.g. ₹8,000' },
    { key: 'age', label: 'Age', kind: 'number', placeholder: 'optional' },
    { key: 'email', label: 'Email', kind: 'text', placeholder: 'name@email.com' },
    { key: 'source', label: 'Source', kind: 'select', options: LEAD_SOURCES },
  ],
  realestate: [
    { key: 'intent', label: 'Looking to', kind: 'chips', options: ['Buy', 'Rent'] },
    { key: 'ptype', label: 'Property type', kind: 'select', options: ['Flat', 'Plot', 'Villa', 'Shop', 'Office', 'Commercial'] },
    { key: 'bhk', label: 'BHK', kind: 'chips', options: ['1', '2', '3', '4+'] },
    { key: 'budget', label: 'Budget', kind: 'text', placeholder: 'e.g. ₹50 Lakh' },
    { key: 'location', label: 'Preferred location', kind: 'text', placeholder: 'e.g. Sikandra, Kamla Nagar' },
    { key: 'sitevisit', label: 'Site visit date & time', kind: 'date' },
    { key: 'possession', label: 'Possession', kind: 'chips', options: ['Ready', 'Under construction'] },
    { key: 'source', label: 'Source', kind: 'select', options: LEAD_SOURCES },
  ],
  coaching: [
    { key: 'course', label: 'Course interested', kind: 'text', placeholder: 'e.g. NEET, Class 10, Spoken English' },
    { key: 'demo', label: 'Demo class date & time', kind: 'date' },
    { key: 'budget', label: 'Fees / Budget', kind: 'text', placeholder: 'e.g. ₹15,000' },
    { key: 'email', label: 'Email', kind: 'text', placeholder: 'name@email.com' },
    { key: 'source', label: 'Source', kind: 'select', options: LEAD_SOURCES },
  ],
};

/** The lead.details key that holds the stage-3 booking date for a business type
 * (clinic = appointment, real estate = site visit, coaching = demo class). */
export function stage3DateKey(businessType?: string): string {
  if (businessType === 'realestate') return 'sitevisit';
  if (businessType === 'coaching') return 'demo';
  return 'appointment';
}
export function leadTemplate(businessType?: string): LeadField[] {
  return LEAD_TEMPLATES[businessType || 'general'] || LEAD_TEMPLATES.general;
}
// The fields worth showing as a one-line summary on the lead card, per template.
export const DETAIL_HIGHLIGHTS: Record<string, string[]> = {
  general: ['service', 'budget'],
  clinic: ['treatment', 'appointment', 'budget'],
  realestate: ['bhk', 'intent', 'ptype', 'budget', 'location'],
  coaching: ['course', 'demo', 'budget'],
};
export function leadDetailSummary(details: Record<string, string> | undefined, businessType?: string): string {
  if (!details) return '';
  const keys = DETAIL_HIGHLIGHTS[businessType || 'general'] || DETAIL_HIGHLIGHTS.general;
  const parts: string[] = [];
  for (const k of keys) {
    const v = (details[k] || '').trim();
    if (!v) continue;
    if (k === 'bhk') parts.push(`${v}BHK`);
    else if (k === 'appointment' || k === 'sitevisit' || k === 'demo') { const d = new Date(v); const pre = k === 'sitevisit' ? 'Visit' : k === 'demo' ? 'Demo' : 'Appt'; parts.push(isNaN(d.getTime()) ? v : `${pre} ${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`); }
    else parts.push(v);
  }
  return parts.join(' · ');
}
/* -------- Per-business pipelines: each client picks stages that fit them -------- */
export type PortalStage = { name: string; kind: 'open' | 'won' | 'lost'; id?: string };
export const BUSINESS_TEMPLATES: Record<string, { label: string; stages: PortalStage[] }> = {
  general: { label: 'General / Sales', stages: [
    { name: 'New Lead', kind: 'open' }, { name: 'Contacted', kind: 'open' }, { name: 'Proposal Sent', kind: 'open' }, { name: 'Negotiation', kind: 'open' }, { name: 'Closed Won', kind: 'won' }, { name: 'Closed Lost', kind: 'lost' },
  ] },
  clinic: { label: 'Clinic / Healthcare', stages: [
    { name: 'Enquiry', kind: 'open' }, { name: 'Appointment Booked', kind: 'open' }, { name: 'Visited', kind: 'open' }, { name: 'Treatment Done', kind: 'won' }, { name: 'Not Interested', kind: 'lost' },
  ] },
  realestate: { label: 'Real Estate', stages: [
    { name: 'Enquiry', kind: 'open' }, { name: 'Site Visit', kind: 'open' }, { name: 'Negotiation', kind: 'open' }, { name: 'Booked', kind: 'won' }, { name: 'Lost', kind: 'lost' },
  ] },
  coaching: { label: 'Coaching / Education', stages: [
    { name: 'Enquiry', kind: 'open' }, { name: 'Demo Class', kind: 'open' }, { name: 'Enrolled', kind: 'won' }, { name: 'Dropped', kind: 'lost' },
  ] },
  restaurant: { label: 'Restaurant / Food', stages: [
    { name: 'Enquiry', kind: 'open' }, { name: 'Reserved / Order', kind: 'open' }, { name: 'Served', kind: 'won' }, { name: 'Lost', kind: 'lost' },
  ] },
  retail: { label: 'Shop / Showroom', stages: [
    { name: 'Enquiry', kind: 'open' }, { name: 'Visited', kind: 'open' }, { name: 'Purchased', kind: 'won' }, { name: 'Lost', kind: 'lost' },
  ] },
  hotel: { label: 'Hotel / Travel', stages: [
    { name: 'Enquiry', kind: 'open' }, { name: 'Quote Sent', kind: 'open' }, { name: 'Booked', kind: 'won' }, { name: 'Lost', kind: 'lost' },
  ] },
  d2c: { label: 'D2C / Online Store', stages: [
    { name: 'Lead', kind: 'open' }, { name: 'Cart', kind: 'open' }, { name: 'Ordered', kind: 'won' }, { name: 'Lost', kind: 'lost' },
  ] },
};
export const DEFAULT_BUSINESS = 'general';
export function stagesForType(type?: string): PortalStage[] {
  return (type && BUSINESS_TEMPLATES[type]?.stages) || BUSINESS_TEMPLATES.general.stages;
}
/** Map a client stage back to the agency CRM's status enum, for roll-up reporting. */
export function stageToStatus(stage: PortalStage, index: number): PortalLeadStatus {
  if (stage.kind === 'won') return 'Closed Won';
  if (stage.kind === 'lost') return 'Closed Lost';
  return index === 0 ? 'New Lead' : 'Contacted';
}
/** Pick the client stage name that best fits a lead's existing status (for leads with no explicit stage yet). */
export function deriveStageName(status: PortalLeadStatus, stages: PortalStage[]): string {
  const exact = stages.find((s) => s.name === status);
  if (exact) return exact.name;
  if (status === 'Closed Won') return (stages.find((s) => s.kind === 'won') || stages[0]).name;
  if (status === 'Closed Lost') return (stages.find((s) => s.kind === 'lost') || stages[0]).name;
  if (status === 'New Lead') return stages[0].name;
  return (stages.find((s, i) => s.kind === 'open' && i > 0) || stages[0]).name;
}

/** Accepts legacy 4-stage values and CRM values; returns a valid portal stage. */
export function normalizeStage(v: unknown): PortalLeadStatus {
  const s = String(v);
  if (s === 'New' || s === 'New Lead') return 'New Lead';
  if (s === 'Contacted' || s === 'Audit in Progress') return 'Contacted';
  if (s === 'Converted' || s === 'Closed Won') return 'Closed Won';
  if (s === 'Lost' || s === 'Closed Lost') return 'Closed Lost';
  if (s === 'Proposal Sent') return 'Proposal Sent';
  if (s === 'Negotiation') return 'Negotiation';
  return 'New Lead';
}
/* ===================== STEP 2: 5 FIXED CLIENT STAGES =====================
 * Every client lead uses the SAME 5 internal stage ids; only the display label
 * changes per business type. The portal always sends the internal id to the CRM,
 * so the CRM always understands it (no more "unknown stage dropped / jumps back").
 * This is used only when a client's portal doc has stageModel === 'v2'; otherwise
 * the legacy BUSINESS_TEMPLATES above are used, so nothing changes until enabled.
 */
export type ClientStageId = 'new' | 'contacted' | 'interested' | 'converted' | 'lost';
export const CLIENT_STAGE_IDS: ClientStageId[] = ['new', 'contacted', 'interested', 'converted', 'lost'];
export const CLIENT_STAGE_KIND: Record<ClientStageId, 'open' | 'won' | 'lost'> = {
  new: 'open', contacted: 'open', interested: 'open', converted: 'won', lost: 'lost',
};
export const CLIENT_STAGE_LABELS: Record<string, Record<ClientStageId, string>> = {
  general: { new: 'New Lead', contacted: 'Contacted', interested: 'Interested', converted: 'Converted', lost: 'Lost' },
  clinic: { new: 'New Enquiry', contacted: 'Contacted', interested: 'Appointment Booked', converted: 'Patient Visited', lost: 'Lost' },
  realestate: { new: 'New Lead', contacted: 'Contacted', interested: 'Site Visit Scheduled', converted: 'Booking Done', lost: 'Lost' },
  coaching: { new: 'New Enquiry', contacted: 'Contacted', interested: 'Demo Scheduled', converted: 'Admission Done', lost: 'Lost' },
};
/** Reasons required when a client lead is marked Lost. */
export const LOST_REASONS = ['Not Interested', 'Junk / Wrong Lead', 'Too Expensive', 'Bought Elsewhere', 'No Response'];

export function clientStageLabel(type: string | undefined, id: ClientStageId): string {
  const map = (type && CLIENT_STAGE_LABELS[type]) ? CLIENT_STAGE_LABELS[type] : CLIENT_STAGE_LABELS.general;
  return map[id] || CLIENT_STAGE_LABELS.general[id];
}
/** The 5 stages for a business type, as PortalStage objects carrying their id. */
export function clientStagesV2(type?: string): PortalStage[] {
  return CLIENT_STAGE_IDS.map((id) => ({ name: clientStageLabel(type, id), kind: CLIENT_STAGE_KIND[id], id }));
}
/** Map ANY incoming value (a v2 label, a legacy stage name, or an agency status) to an internal id. */
export function toClientStageId(value: unknown, type?: string): ClientStageId {
  const low = String(value || '').trim().toLowerCase();
  if ((CLIENT_STAGE_IDS as string[]).includes(low)) return low as ClientStageId;
  // A v2 display label, in this type or any known type.
  for (const t of Object.keys(CLIENT_STAGE_LABELS)) {
    const map = CLIENT_STAGE_LABELS[t];
    for (const id of CLIENT_STAGE_IDS) if (map[id].toLowerCase() === low) return id;
  }
  // Agency roll-up statuses (migration table in the spec).
  if (low === 'new lead' || low === 'new') return 'new';
  if (low === 'contacted' || low === 'audit in progress') return 'contacted';
  if (low === 'proposal sent' || low === 'negotiation' || low === 'interested') return 'interested';
  if (low === 'closed won' || low === 'converted') return 'converted';
  if (low === 'closed lost' || low === 'lost') return 'lost';
  // Legacy per-business stage names.
  const legacy: Record<string, ClientStageId> = {
    enquiry: 'new', lead: 'new',
    called: 'contacted',
    'appointment booked': 'interested', 'site visit': 'interested', 'demo class': 'interested',
    'quote sent': 'interested', 'reserved / order': 'interested', cart: 'interested', visited: 'interested',
    'treatment done': 'converted', booked: 'converted', 'booking done': 'converted', enrolled: 'converted',
    served: 'converted', purchased: 'converted', ordered: 'converted', 'patient visited': 'converted',
    'not interested': 'lost', dropped: 'lost',
  };
  return legacy[low] || 'new';
}
/** Map an internal id to the agency CRM's 6-value status (for agency-side roll-up / reports). */
export function clientStageToAgencyStatus(id: ClientStageId): PortalLeadStatus {
  if (id === 'converted') return 'Closed Won';
  if (id === 'lost') return 'Closed Lost';
  if (id === 'new') return 'New Lead';
  if (id === 'interested') return 'Negotiation';
  return 'Contacted';
}

/* ===================== STEP 3: ROLES, FEATURES & PERMISSIONS =====================
 * One single source of truth. Three layers, resolved by ONE shared function
 * (resolveAccess) used by both the CRM and the portal:
 *   final access = (Super Admin gave the module) AND (Client Admin switched it on)
 *                  AND (team member has the permission).
 */

/** Layer 1 — modules the Super Admin can grant per client. `built` = usable today. */
export const PORTAL_MODULES: { id: string; label: string; built: boolean }[] = [
  { id: 'leads', label: 'Leads', built: true },
  { id: 'customers', label: 'Customers', built: false },     // Step 5
  { id: 'bookings', label: 'Bookings calendar', built: false }, // Step 9
  { id: 'siteteam', label: 'Site Team', built: false },      // Step 6
  { id: 'integrations', label: 'Lead sources', built: false }, // Step 7
  { id: 'autostage', label: 'Automatic stage changes', built: false }, // Step 4
  { id: 'alert24', label: '24-hour not-contacted alert', built: false }, // Step 4
  { id: 'whatsapp', label: 'WhatsApp alerts', built: false }, // Step 10
  { id: 'reports', label: 'Reports', built: false },
];

/** Layer 1 — numeric limits the Super Admin sets per client. */
export type PortalLimits = { maxTeam: number; maxSiteTeam: number; callNumbers: number };
export const PORTAL_LIMITS_DEFAULT: PortalLimits = { maxTeam: 5, maxSiteTeam: 3, callNumbers: 0 };

/** Layer 2 — switches the Client Admin can flip (within what the Super Admin gave). */
export type ClientSettings = { whatsappAlerts: boolean; notContactedAlert: boolean; autoStage: boolean };
export const CLIENT_SETTINGS_DEFAULT: ClientSettings = { whatsappAlerts: false, notContactedAlert: true, autoStage: true };

/** Layer 3 — a team member's permissions. */
export type MemberPerms = {
  // Per the modules the client has; kept simple: the common CRUD + export.
  view: boolean; add: boolean; edit: boolean; del: boolean; download: boolean;
  // Lead-specific.
  leadScope: 'assigned' | 'team' | 'all';
  changeStage: boolean;
  markLost: boolean;
  markVisit: boolean; // L2: marking a site visit is its own permission (any role can be given it)
  seeFullPhone: boolean;
  settings: boolean; // team members never get this by default
  // leadPowersV1 (A): two more powers. Optional so existing perms stay valid.
  assign?: boolean; // hand a lead to another member
  import?: boolean; // import leads (dangerous, default off)
  // leadAccessV1: per-lead access toggles. Optional → undefined means "allowed"
  // (so existing members are never suddenly blocked). New roles get secure defaults.
  canCall?: boolean;      // show the Call button
  canWhatsapp?: boolean;  // show the WhatsApp button
  copyNumber?: boolean;   // allow copying the number (off = safest, stops lead theft)
  seeEmail?: boolean;     // see the email / address
  seeSource?: boolean;    // see where the lead came from + ad info (admin-level)
};
export type MemberRole = 'manager' | 'sales' | 'reception' | 'siteteam' | 'custom';

/** Ready-made roles (the Client Admin picks one, then can fine-tune). */
export const ROLE_PRESETS: Record<Exclude<MemberRole, 'custom'>, MemberPerms> = {
  manager:   { view: true, add: true, edit: true, del: false, download: false, leadScope: 'all', changeStage: true, markLost: true, markVisit: true, seeFullPhone: true, settings: false, assign: true, import: false, canCall: true, canWhatsapp: true, copyNumber: true, seeEmail: true, seeSource: true },
  sales:     { view: true, add: true, edit: true, del: false, download: false, leadScope: 'assigned', changeStage: true, markLost: true, markVisit: false, seeFullPhone: false, settings: false, assign: false, import: false, canCall: true, canWhatsapp: true, copyNumber: false, seeEmail: true, seeSource: false },
  reception: { view: true, add: true, edit: false, del: false, download: false, leadScope: 'all', changeStage: true, markLost: false, markVisit: true, seeFullPhone: true, settings: false, assign: true, import: false, canCall: true, canWhatsapp: true, copyNumber: true, seeEmail: true, seeSource: false },
  // L2: Site Team can now add walk-in leads (add:true) and mark visits by default.
  siteteam:  { view: true, add: true, edit: false, del: false, download: false, leadScope: 'assigned', changeStage: false, markLost: false, markVisit: true, seeFullPhone: false, settings: false, assign: false, import: false, canCall: true, canWhatsapp: true, copyNumber: false, seeEmail: false, seeSource: false },
};
export function permsForRole(role: MemberRole, custom?: Partial<MemberPerms>): MemberPerms {
  if (role === 'custom') return { ...ROLE_PRESETS.sales, ...(custom || {}) };
  return { ...ROLE_PRESETS[role], ...(custom || {}) };
}

/**
 * THE shared access function — the single place both CRM and portal decide access.
 * A module is usable only if the Super Admin granted it, the Client Admin kept it on,
 * and (for a team member) the member is allowed. The Client Admin (owner) is not a
 * team member and is only bound by the first two layers.
 */
export function resolveAccess(opts: {
  module: string;
  superGranted: string[];                 // Layer 1 (modules the client has)
  clientSettings?: Partial<ClientSettings>; // Layer 2 (owner switches)
  member?: MemberPerms | null;            // Layer 3 (null = the owner)
  action?: 'view' | 'add' | 'edit' | 'del' | 'download';
}): boolean {
  const { module, superGranted, clientSettings, member, action = 'view' } = opts;
  // Leads is always granted.
  const granted = module === 'leads' || superGranted.includes(module);
  if (!granted) return false;
  // Layer 2: a few modules are also gated by an owner switch.
  if (module === 'whatsapp' && clientSettings?.whatsappAlerts === false) return false;
  if (module === 'alert24' && clientSettings?.notContactedAlert === false) return false;
  if (module === 'autostage' && clientSettings?.autoStage === false) return false;
  // Layer 3: the owner (no member) passes; a team member needs the action.
  if (!member) return true;
  return !!member[action];
}

/* ===================== STEP 10: OPTIONAL AUTOMATIONS ===================== */
export type ClientAutomations = { whatsappWelcome: boolean; sourceSummary: boolean; monthlyReport: boolean };
export const AUTOMATIONS_DEFAULT: ClientAutomations = { whatsappWelcome: false, sourceSummary: false, monthlyReport: false };
/** A stored monthly report (real numbers only; "—" where data is missing). */
export type PortalReport = { id: string; month: string; createdAt: string; leads: number; bySource: { source: string; count: number }[]; conversions: number; sales: number; posts: number };

/* ===================== STEP 5: CUSTOMERS (converted leads) ===================== */
export type CustomerPurchase = { amount: number; date: string; item?: string; leadId: string; at: string };
export type PortalCustomer = { id: string; leadId: string; name: string; phone: string; purchases: CustomerPurchase[]; total: number; firstAt: string; repeat?: boolean };
/** Per-business label for the customers list. */
export const CUSTOMER_LABELS: Record<string, { one: string; many: string }> = {
  general: { one: 'Customer', many: 'Customers' },
  clinic: { one: 'Patient', many: 'Patients' },
  realestate: { one: 'Buyer', many: 'Buyers' },
  coaching: { one: 'Student', many: 'Students' },
  restaurant: { one: 'Guest', many: 'Guests' },
  retail: { one: 'Customer', many: 'Customers' },
  hotel: { one: 'Guest', many: 'Guests' },
};
export function customerLabel(type?: string, many = true): string {
  const l = (type && CUSTOMER_LABELS[type]) ? CUSTOMER_LABELS[type] : CUSTOMER_LABELS.general;
  return many ? l.many : l.one;
}

export type PortalSnapshot = {
  business: string;
  person: string;
  plans: PortalPlan[];
  invoices: PortalInvoice[];
  services: PortalService[];
  docs: PortalDoc[];
  leads: PortalLead[];
  // Soft-deleted leads (in Trash). Only the super-admin can empty them for good.
  trashed?: { id: string; name: string; phone?: string; source?: string; at?: string; trashedAt?: number }[];
  upiId: string;
  contactName: string;
  contactPhone: string;
  interestTagDefs?: PortalTag[];   // seed tag list from the Client CRM (client can add more)
};

