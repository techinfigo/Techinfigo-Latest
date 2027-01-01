import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { rateLimit } from '../../../../lib/rate-limit';
import { PORTAL_COOKIE, clientAction, clientLeadAction, clientLeadFollowUp, clientSetBusiness, clientSetLeadStage, clientSetPriority, clientEditLead, clientDeleteLead, clientDeleteLeads, clientRestoreTrashed, clientSetLeadTag, clientAddTag, clientRemoveTag, clientAddLead, clientImportLeads, clientUndoImport, clientImportContent, clientUndoContentImport, clientContentApprove, clientContentChange, clientContentUnlock, clientContentApproveMonth, clientContentEdit, clientContentRestore, clientAddComment, clientSuggestPost, clientReportProblem, clientConsent, clientSetSettings, clientMarkVisit, clientAddCustomerPurchase, clientReportBug, readPortal } from '../../../../lib/portal';

/** Signed-in client approves a post, or asks for a change. */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Sanitise the business-template field values from the client. */
function parseDetails(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 25)) {
    const key = String(k).slice(0, 40);
    const value = typeof val === 'string' ? val.trim().slice(0, 200) : '';
    if (key && value) out[key] = value;
  }
  return out;
}

export async function POST(request: Request) {
  const H = { 'Cache-Control': 'no-store' };
  const session = await readPortal((await cookies()).get(PORTAL_COOKIE)?.value);
  if (!session) return NextResponse.json({ ok: false, error: 'Please log in again.' }, { status: 401, headers: H });
  if (!rateLimit(`portalact:${session.clientId}`, 120, 60 * 60 * 1000).allowed) return NextResponse.json({ ok: false, error: 'Please try again shortly.' }, { status: 429, headers: H });
  const raw = (await request.json().catch(() => null)) as Record<string, unknown> | null;

  // Phase 5a: enforce the member's role permissions on the SERVER (not just the screen).
  // The owner (no memberName) can always act. A team member is checked against their perms.
  const isOwner = !session.memberName;
  const perms = session.memberPerms as Record<string, boolean | string> | null | undefined;
  const can = (p: 'add' | 'edit' | 'del' | 'download' | 'changeStage' | 'markLost' | 'settings'): boolean =>
    isOwner || (perms ? perms[p] === true : false); // I1: fail-CLOSED — missing perms = no access
  const denied = NextResponse.json({ ok: false, error: "You don't have permission for this. Ask the owner." }, { status: 403, headers: H });
  // Phase 5b: an 'assigned'-scope member can only act on leads they can see
  // (their own or unassigned). session.snapshot is already scoped for them.
  const scoped = !isOwner && !!perms && perms.leadScope === 'assigned';
  const notMine = NextResponse.json({ ok: false, error: 'This lead is assigned to someone else.' }, { status: 403, headers: H });
  const canTouch = (leadId: string): boolean => !scoped || session.snapshot.leads.some((l) => l.id === leadId);

  // New lead added by the client (walk-in / phone call).
  if (raw && raw.newLead && typeof raw.newLead === 'object') {
    if (!can('add')) return denied;
    const nl = raw.newLead as Record<string, unknown>;
    const name = typeof nl.name === 'string' ? nl.name.trim().slice(0, 120) : '';
    const phone = typeof nl.phone === 'string' ? nl.phone.trim().slice(0, 20) : '';
    const note = typeof nl.note === 'string' ? nl.note.trim().slice(0, 500) : '';
    const address = typeof nl.address === 'string' ? nl.address.trim().slice(0, 160) : '';
    const details = parseDetails(nl.details);
    const spoke = typeof nl.spoke === 'boolean' ? nl.spoke : undefined;
    if (!name && !phone) return NextResponse.json({ ok: false, error: 'Enter a name or phone number.' }, { status: 400, headers: H });
    const ar = await clientAddLead(session.clientId, name, phone, note, address, details, spoke, session.memberName || undefined).catch((e) => { console.error('[portal add lead]', e); return 'bad' as const; });
    if (ar === 'dup') return NextResponse.json({ ok: true, duplicate: true, message: 'Already a lead — your note was added to it.' }, { headers: H });
    return ar === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // leadImportExcelV1 Stage 4: bulk import leads from Excel/CSV, as one undoable batch.
  if (raw && Array.isArray(raw.importLeads)) {
    if (!can('add')) return denied;
    const batchId = typeof raw.batchId === 'string' ? raw.batchId : '';
    const leads = (raw.importLeads as unknown[]).slice(0, 1000).map((x) => {
      const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      const details = parseDetails(r.details);
      return {
        name: typeof r.name === 'string' ? r.name : '',
        phone: typeof r.phone === 'string' ? r.phone : '',
        note: typeof r.note === 'string' ? r.note : '',
        address: typeof r.address === 'string' ? r.address : '',
        source: typeof r.source === 'string' ? r.source : '',
        date: typeof r.date === 'string' ? r.date : '',
        details,
      };
    });
    const ir = await clientImportLeads(session.clientId, leads, batchId).catch((e) => { console.error('[portal importLeads]', e); return 'bad' as const; });
    return ir === 'bad' ? NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H }) : NextResponse.json({ ok: true, ...ir }, { headers: H });
  }

  // leadImportExcelV1 Stage 4: undo a whole import batch.
  if (raw && typeof raw.undoImport === 'string') {
    if (!can('add')) return denied;
    const ur = await clientUndoImport(session.clientId, raw.undoImport).catch((e) => { console.error('[portal undoImport]', e); return 'bad' as const; });
    return ur === 'bad' ? NextResponse.json({ ok: false, error: 'Could not undo. Please refresh and try again.' }, { status: 409, headers: H }) : NextResponse.json({ ok: true, ...ur }, { headers: H });
  }

  // contentCalendarV1 Stage 2: bulk upload content posts.
  if (raw && Array.isArray(raw.importContent)) {
    if (!can('add')) return denied;
    const batchId = typeof raw.batchId === 'string' ? raw.batchId : '';
    const posts = (raw.importContent as unknown[]).slice(0, 500).map((x) => {
      const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : '');
      return { date: s('date'), format: s('format'), topic: s('topic'), hook: s('hook'), script: s('script'), caption: s('caption'), cta: s('cta'), time: s('time') };
    });
    const cr = await clientImportContent(session.clientId, posts, batchId).catch((e) => { console.error('[portal importContent]', e); return 'bad' as const; });
    return cr === 'bad' ? NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H }) : NextResponse.json({ ok: true, ...cr }, { headers: H });
  }

  // contentCalendarV1 Stage 2: undo a content upload.
  if (raw && typeof raw.undoContent === 'string') {
    if (!can('add')) return denied;
    const ur = await clientUndoContentImport(session.clientId, raw.undoContent).catch((e) => { console.error('[portal undoContent]', e); return 'bad' as const; });
    return ur === 'bad' ? NextResponse.json({ ok: false, error: 'Could not undo. Please refresh and try again.' }, { status: 409, headers: H }) : NextResponse.json({ ok: true, ...ur }, { headers: H });
  }

  // contentCalendarV1 Stage 3: approve a post (locks it).
  if (raw && typeof raw.contentApprove === 'string') {
    if (!can('changeStage')) return denied;
    const r = await clientContentApprove(session.clientId, raw.contentApprove, session.memberName || '').catch((e) => { console.error('[portal contentApprove]', e); return 'bad' as const; });
    return r === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }
  // contentCalendarV1 Stage 3: request a change (one-line note).
  if (raw && raw.contentChange && typeof raw.contentChange === 'object') {
    if (!can('changeStage')) return denied;
    const cc = raw.contentChange as Record<string, unknown>;
    const planId = typeof cc.planId === 'string' ? cc.planId : '';
    const comment = typeof cc.comment === 'string' ? cc.comment.trim().slice(0, 500) : '';
    if (!comment) return NextResponse.json({ ok: false, error: 'Please write what to change.' }, { status: 400, headers: H });
    const r = await clientContentChange(session.clientId, planId, comment, session.memberName || '').catch((e) => { console.error('[portal contentChange]', e); return 'bad' as const; });
    return r === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }
  // contentCalendarV1 Stage 3: unlock an approved post (reopens to review).
  if (raw && typeof raw.contentUnlock === 'string') {
    if (!can('changeStage')) return denied;
    const r = await clientContentUnlock(session.clientId, raw.contentUnlock, session.memberName || '').catch((e) => { console.error('[portal contentUnlock]', e); return 'bad' as const; });
    return r === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }
  // contentCalendarV1 Stage 3: approve the whole month.
  if (raw && typeof raw.contentApproveAll === 'string') {
    if (!can('changeStage')) return denied;
    const r = await clientContentApproveMonth(session.clientId, raw.contentApproveAll, session.memberName || '').catch((e) => { console.error('[portal contentApproveAll]', e); return 'bad' as const; });
    return r === 'bad' ? NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H }) : NextResponse.json({ ok: true, ...r }, { headers: H });
  }

  // contentCalendarV1 Stage 4: client edits the script / caption (keeps history).
  if (raw && raw.contentEdit && typeof raw.contentEdit === 'object') {
    if (!can('edit')) return denied;
    const ce = raw.contentEdit as Record<string, unknown>;
    const planId = typeof ce.planId === 'string' ? ce.planId : '';
    const field = ce.field === 'caption' ? 'caption' : 'script';
    const text = typeof ce.text === 'string' ? ce.text : '';
    const r = await clientContentEdit(session.clientId, planId, field, text, session.memberName || '').catch((e) => { console.error('[portal contentEdit]', e); return 'bad' as const; });
    if (r === 'locked') return NextResponse.json({ ok: false, error: 'This post is approved and locked. Unlock it first to edit.' }, { status: 409, headers: H });
    return r === 'bad' ? NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H }) : NextResponse.json({ ok: true }, { headers: H });
  }
  // contentCalendarV1 Stage 4: restore the agency's previous version.
  if (raw && raw.contentRestore && typeof raw.contentRestore === 'object') {
    if (!can('edit')) return denied;
    const cr = raw.contentRestore as Record<string, unknown>;
    const planId = typeof cr.planId === 'string' ? cr.planId : '';
    const field = cr.field === 'caption' ? 'caption' : 'script';
    const r = await clientContentRestore(session.clientId, planId, field, session.memberName || '').catch((e) => { console.error('[portal contentRestore]', e); return 'bad' as const; });
    return r === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'Nothing to restore.' }, { status: 409, headers: H });
  }
  // contentCalendarV1 Stage 6 (Part F): client adds a comment to a post.
  if (raw && raw.contentComment && typeof raw.contentComment === 'object') {
    const cc = raw.contentComment as Record<string, unknown>;
    const planId = typeof cc.planId === 'string' ? cc.planId : '';
    const text = typeof cc.text === 'string' ? cc.text.trim().slice(0, 1000) : '';
    if (!text) return NextResponse.json({ ok: false, error: 'Write a comment first.' }, { status: 400, headers: H });
    const r = await clientAddComment(session.clientId, planId, text, session.memberName || '').catch((e) => { console.error('[portal contentComment]', e); return 'bad' as const; });
    return r === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }
  // consentRecordV1: record a consent given / withdrawn (tamper-proof, agency store).
  if (raw && raw.consent && typeof raw.consent === 'object') {
    const cn = raw.consent as Record<string, unknown>;
    const action = cn.action === 'consent withdrawn' ? 'consent withdrawn' : 'consent given';
    const version = typeof cn.version === 'string' ? cn.version : '';
    const permissions = Array.isArray(cn.permissions) ? (cn.permissions as unknown[]).map(String) : [];
    const device = typeof cn.device === 'string' ? cn.device : '';
    const r = await clientConsent(session.clientId, action, version, permissions, device, session.memberName || '').catch((e) => { console.error('[portal consent]', e); return 'bad' as const; });
    return r === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'Could not record consent. Please try again.' }, { status: 500, headers: H });
  }

  // errorLogV1 Stage 3: a portal user reports a problem (into the agency's Error Log).
  if (raw && raw.reportProblem && typeof raw.reportProblem === 'object') {
    const rp = raw.reportProblem as Record<string, unknown>;
    const note = typeof rp.note === 'string' ? rp.note : '';
    const screenshot = typeof rp.screenshot === 'string' ? rp.screenshot : '';
    const page = typeof rp.page === 'string' ? rp.page : 'portal';
    if (!note.trim()) return NextResponse.json({ ok: false, error: 'Please describe the problem.' }, { status: 400, headers: H });
    const r = await clientReportProblem(session.clientId, note, screenshot, page, session.memberName || '').catch((e) => { console.error('[portal reportProblem]', e); return 'bad' as const; });
    return r === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'Could not send. Please try again.' }, { status: 500, headers: H });
  }

  // contentCalendarV1 Stage 6 (Part G): client suggests a post.
  if (raw && raw.suggestPost && typeof raw.suggestPost === 'object') {
    if (!can('add')) return denied;
    const sp = raw.suggestPost as Record<string, unknown>;
    const date = typeof sp.date === 'string' ? sp.date : '';
    const topic = typeof sp.topic === 'string' ? sp.topic : '';
    const script = typeof sp.script === 'string' ? sp.script : '';
    if (!date || !topic.trim()) return NextResponse.json({ ok: false, error: 'Pick a date and add a topic.' }, { status: 400, headers: H });
    const r = await clientSuggestPost(session.clientId, date, topic, script, session.memberName || '').catch((e) => { console.error('[portal suggestPost]', e); return 'bad' as const; });
    return r === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Phase 11b: report a problem (any logged-in portal user).
  if (raw && typeof raw.reportBug === 'string') {
    const t = raw.reportBug.trim();
    if (!t) return NextResponse.json({ ok: false, error: 'Please describe the problem.' }, { status: 400, headers: H });
    const r = await clientReportBug(session.clientId, t, session.memberName || 'Client owner').catch((e) => { console.error('[portal reportBug]', e); return 'bad' as const; });
    return r === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'Could not send. Please try again.' }, { status: 500, headers: H });
  }

  // Phase 7a: add a repeat sale to an existing customer.
  if (raw && raw.addSale && typeof raw.addSale === 'object') {
    if (!can('changeStage')) return denied;
    const sa = raw.addSale as Record<string, unknown>;
    const customerId = typeof sa.customerId === 'string' ? sa.customerId.slice(0, 80) : '';
    const amount = Math.max(0, Math.round(Number(sa.amount) || 0));
    const date = typeof sa.date === 'string' ? sa.date.slice(0, 10) : '';
    const item = typeof sa.item === 'string' ? sa.item.slice(0, 120) : '';
    if (!customerId || !amount || !date) return NextResponse.json({ ok: false, error: 'Enter an amount and date.' }, { status: 400, headers: H });
    const sr = await clientAddCustomerPurchase(session.clientId, customerId, { amount, date, item }).catch((e) => { console.error('[portal add sale]', e); return 'bad' as const; });
    return sr === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Owner (Client Admin) changes their own settings (Layer 2). Team members can't.
  if (raw && raw.settings && typeof raw.settings === 'object') {
    if (session.memberName) return NextResponse.json({ ok: false, error: 'Only the owner can change settings.' }, { status: 403, headers: H });
    const sr = await clientSetSettings(session.clientId, raw.settings as Record<string, unknown>).catch((e) => { console.error('[portal settings]', e); return 'bad' as const; });
    return sr === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Client picks their business-type pipeline. (Owner-only, like settings.)
  if (raw && typeof raw.setBusiness === 'string') {
    if (!isOwner) return NextResponse.json({ ok: false, error: 'Only the owner can change the business type.' }, { status: 403, headers: H });
    const br = await clientSetBusiness(session.clientId, raw.setBusiness.slice(0, 40)).catch((e) => { console.error('[portal set business]', e); return 'bad' as const; });
    return br === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Client marks a lead Hot / Warm / Cold.
  if (raw && typeof raw.leadId === 'string' && typeof raw.priority === 'string') {
    if (!canTouch(raw.leadId)) return notMine;
    const pr = ['Hot', 'Warm', 'Cold', ''].includes(raw.priority) ? (raw.priority as 'Hot' | 'Warm' | 'Cold' | '') : '';
    const pres = await clientSetPriority(session.clientId, raw.leadId.slice(0, 80), pr).catch((e) => { console.error('[portal priority]', e); return 'bad' as const; });
    return pres === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Set which tag(s) a lead belongs to (which property / service / course).
  if (raw && typeof raw.leadId === 'string' && raw.setTag !== undefined) {
    if (!can('edit')) return denied;
    if (!canTouch(raw.leadId)) return notMine;
    const ids = Array.isArray(raw.setTag) ? (raw.setTag as unknown[]).filter((x): x is string => typeof x === 'string') : (typeof raw.setTag === 'string' ? [raw.setTag] : []);
    const tr = await clientSetLeadTag(session.clientId, raw.leadId.slice(0, 80), ids).catch((e) => { console.error('[portal setTag]', e); return false; });
    return tr ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Client adds a tag to their own list (e.g. a new property). Owner / member with settings.
  if (raw && typeof raw.addTag === 'string') {
    if (!can('settings')) return denied;
    const tag = await clientAddTag(session.clientId, raw.addTag).catch((e) => { console.error('[portal addTag]', e); return null; });
    return tag ? NextResponse.json({ ok: true, tag }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Client removes a tag from their list.
  if (raw && typeof raw.removeTag === 'string') {
    if (!can('settings')) return denied;
    const rr = await clientRemoveTag(session.clientId, raw.removeTag).catch((e) => { console.error('[portal removeTag]', e); return false; });
    return rr ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Client edits a lead's details (name / phone / brand / note).
  if (raw && typeof raw.leadId === 'string' && raw.edit && typeof raw.edit === 'object') {
    if (!can('edit')) return denied;
    if (!canTouch(raw.leadId)) return notMine;
    const e = raw.edit as Record<string, unknown>;
    const fields = {
      name: typeof e.name === 'string' ? e.name.trim().slice(0, 120) : undefined,
      phone: typeof e.phone === 'string' ? e.phone.trim().slice(0, 20) : undefined,
      company: typeof e.company === 'string' ? e.company.trim().slice(0, 120) : undefined,
      note: typeof e.note === 'string' ? e.note.trim().slice(0, 500) : undefined,
      address: typeof e.address === 'string' ? e.address.trim().slice(0, 160) : undefined,
      owner: typeof e.owner === 'string' ? e.owner.trim().slice(0, 80) : undefined,
      details: e.details !== undefined ? parseDetails(e.details) : undefined,
    };
    const er = await clientEditLead(session.clientId, raw.leadId.slice(0, 80), fields).catch((e2) => { console.error('[portal edit lead]', e2); return 'bad' as const; });
    return er === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Bulk delete (→ Trash). Owner / member with 'del'.
  if (raw && Array.isArray(raw.deleteLeads) && raw.deleteLeads.length) {
    if (!can('del')) return denied;
    const ids = (raw.deleteLeads as unknown[]).filter((x): x is string => typeof x === 'string');
    if (!ids.every((id) => canTouch(id))) return notMine;
    const br = await clientDeleteLeads(session.clientId, ids).catch((e2) => { console.error('[portal bulk delete]', e2); return 'bad' as const; });
    return br !== 'bad' ? NextResponse.json({ ok: true, deleted: br.deleted }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Restore leads from Trash. Owner / member with 'del'.
  if (raw && Array.isArray(raw.restoreLeads) && raw.restoreLeads.length) {
    if (!can('del')) return denied;
    const ids = (raw.restoreLeads as unknown[]).filter((x): x is string => typeof x === 'string');
    const rr = await clientRestoreTrashed(session.clientId, ids).catch((e2) => { console.error('[portal restore]', e2); return 'bad' as const; });
    return rr !== 'bad' ? NextResponse.json({ ok: true, restored: rr.restored }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Owner / permitted member deletes a lead from the portal (→ Trash).
  if (raw && typeof raw.leadId === 'string' && raw.deleteLead === true) {
    if (!can('del')) return denied;
    if (!canTouch(raw.leadId)) return notMine;
    const dr = await clientDeleteLead(session.clientId, raw.leadId.slice(0, 80)).catch((e2) => { console.error('[portal delete lead]', e2); return 'bad' as const; });
    return dr === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Site Team marks a visit outcome (Step 6).
  if (raw && typeof raw.leadId === 'string' && raw.visit && typeof raw.visit === 'object') {
    const v = raw.visit as Record<string, unknown>;
    // L2: marking a visit is its own permission. Back-compat: members created before
    // this flag had no markVisit field and could always mark — so only an explicit
    // false denies. The owner (isOwner) is always allowed.
    if (!isOwner && perms && perms.markVisit === false) return denied;
    if (!canTouch(raw.leadId)) return notMine;
    const outcome = (v.outcome === 'visited' || v.outcome === 'noshow' || v.outcome === 'rescheduled') ? v.outcome : null;
    if (!outcome) return NextResponse.json({ ok: false, error: 'Bad request.' }, { status: 400, headers: H });
    if (outcome === 'rescheduled' && !(typeof v.newDate === 'string' && v.newDate)) return NextResponse.json({ ok: false, error: 'Pick the new visit date.' }, { status: 400, headers: H });
    const vr = await clientMarkVisit(session.clientId, raw.leadId.slice(0, 80), outcome, { feedback: typeof v.feedback === 'string' ? v.feedback : '', note: typeof v.note === 'string' ? v.note : '', newDate: typeof v.newDate === 'string' ? v.newDate : '', by: session.memberName || '' }).catch((e) => { console.error('[portal visit]', e); return 'bad' as const; });
    return vr === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Client moves a lead to one of their own pipeline stages.
  if (raw && typeof raw.leadId === 'string' && typeof raw.stage === 'string') {
    if (!can('changeStage')) return denied;
    if (!canTouch(raw.leadId)) return notMine;
    // Moving to Lost (a reason, and not a conversion) needs the markLost permission too.
    if (typeof raw.reason === 'string' && raw.reason && !raw.convert && !can('markLost')) return denied;
    const reason = typeof raw.reason === 'string' ? raw.reason.slice(0, 60) : undefined;
    let convert: { amount: number; date: string; item?: string } | undefined;
    if (raw.convert && typeof raw.convert === 'object') {
      const c = raw.convert as Record<string, unknown>;
      const amount = Math.max(0, Math.round(Number(c.amount) || 0));
      const date = typeof c.date === 'string' ? c.date.slice(0, 10) : '';
      if (amount > 0 && date) convert = { amount, date, item: typeof c.item === 'string' ? c.item.slice(0, 120) : '' };
    }
    const sr = await clientSetLeadStage(session.clientId, raw.leadId.slice(0, 80), raw.stage.slice(0, 60), reason, convert, { by: session.memberName || 'Owner', auto: raw.auto === true }).catch((e) => { console.error('[portal set stage]', e); return 'bad' as const; });
    return sr === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Lead follow-up: log an activity and/or set the next follow-up date.
  if (raw && typeof raw.leadId === 'string' && raw.followUp && typeof raw.followUp === 'object') {
    if (!canTouch(raw.leadId)) return notMine;
    const leadId = raw.leadId.slice(0, 80);
    const fu = raw.followUp as Record<string, unknown>;
    const next = typeof fu.next === 'string' ? fu.next.slice(0, 40) : '';
    const type = typeof fu.type === 'string' ? fu.type.slice(0, 20) : '';
    const note = typeof fu.note === 'string' ? fu.note.trim().slice(0, 500) : '';
    if (!next && !note) return NextResponse.json({ ok: false, error: 'Bad request.' }, { status: 400, headers: H });
    const fr = await clientLeadFollowUp(session.clientId, leadId, next, type, note, session.memberName || '').catch((e) => {
      console.error('[portal lead followup]', e);
      return 'bad' as const;
    });
    return fr === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  // Lead update (status / note) — kept separate from calendar actions.
  if (raw && typeof raw.leadId === 'string') {
    if (!can('edit') && !can('changeStage')) return denied;
    if (!canTouch(raw.leadId)) return notMine;
    const leadId = raw.leadId.slice(0, 80);
    const status = typeof raw.status === 'string' ? raw.status : '';
    const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 500) : '';
    if (!['New Lead', 'Contacted', 'Proposal Sent', 'Negotiation', 'Closed Won', 'Closed Lost'].includes(status) && !note) {
      return NextResponse.json({ ok: false, error: 'Bad request.' }, { status: 400, headers: H });
    }
    const lr = await clientLeadAction(session.clientId, leadId, status, note).catch((e) => {
      console.error('[portal lead act]', e);
      return 'bad' as const;
    });
    return lr === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh and try again.' }, { status: 409, headers: H });
  }

  const body = raw as { planId?: unknown; action?: unknown; comment?: unknown } | null;
  const planId = typeof body?.planId === 'string' ? body.planId.slice(0, 80) : '';
  const action = body?.action === 'change' ? 'change' : body?.action === 'approve' ? 'approve' : null;
  const comment = typeof body?.comment === 'string' ? body.comment.trim().slice(0, 500) : '';
  if (!planId || !action) return NextResponse.json({ ok: false, error: 'Bad request.' }, { status: 400, headers: H });
  if (action === 'change' && !comment) return NextResponse.json({ ok: false, error: 'Please write what change you want.' }, { status: 400, headers: H });
  const r = await clientAction(session.clientId, planId, action, comment).catch((e) => {
    console.error('[portal act]', e);
    return 'bad' as const;
  });
  return r === 'ok' ? NextResponse.json({ ok: true }, { headers: H }) : NextResponse.json({ ok: false, error: 'That did not work. Please refresh the page and try again.' }, { status: 409, headers: H });
}
