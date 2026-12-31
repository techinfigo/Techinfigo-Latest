import { NextResponse } from 'next/server';
import { verifyCrmUser } from '../../../lib/crm-push';
import { isCrmConfigured } from '../../../lib/crm';
import { sendEmail, emailShell } from '../../../lib/email';
import { clientKey, rateLimit } from '../../../lib/rate-limit';
import { ackActions, adminClientExtras, adminEmptyTrash, adminSetLeadStage, adminListBugs, adminAddBug, adminSetBugStatus, generatePortalReport, isClientId, markLeadsDeleted, restoreLeadsDeleted, portalStatus, portalWebhookToken, pullActions, pullContentReviews, markContentReviewed, adminContentReply, adminAcceptSuggestion, adminReturnSuggestion, adminErrorAlert, setPortalAutomations, setPortalFeatures, setPortalFieldMap, setPortalLimits, setPortalRolePerms, setPortalRoleStages, setPortalTeam, setStageModel, setupPortal, syncPortal } from '../../../lib/portal';
import { readBackupStatus, runDailyBackup } from '../../../lib/backup';
import { allowOrigin } from '../../../lib/cors';

/**
 * Client portal, CRM side (another domain: CORS; signed in with the CRM
 * user's Firebase ID token, no cookies).
 *  setup  { clientId, phone, password?, enabled }   create / update access
 *  sync   { clientId, snapshot }                      latest calendar, invoices…
 *  status {}                                          which clients have access
 *  pull   {}                                          client approvals / change requests
 *  ack    { ids }                                     remove pulled actions
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function cors(request: Request): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  const origin = allowOrigin(request); // I8: only the CRM's own origin, not any origin
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: cors(request) });
}

export async function POST(request: Request) {
  const headers = cors(request);
  const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status, headers });
  if (!isCrmConfigured()) return bad('Not set up.', 503);
  if (!rateLimit(`portaladmin:${clientKey(request)}`, 600, 60 * 60 * 1000).allowed) return bad('Too many requests.', 429);
  const text = await request.text().catch(() => '');
  if (!text || text.length > 400_000) return bad('Bad request.');
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    return bad('Bad request.');
  }
  const user = await verifyCrmUser(body.idToken);
  if (!user) return bad('Please sign in to the CRM again.', 401);

  try {
    switch (body.action) {
      case 'setup': {
        const r = await setupPortal(user, body);
        return typeof r === 'string' ? bad(r) : NextResponse.json({ ok: true, portal: r }, { headers });
      }
      case 'team': {
        const r = await setPortalTeam(user, body);
        return typeof r === 'string' ? bad(r) : NextResponse.json({ ok: true, ...r }, { headers });
      }
      case 'sync':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return (await syncPortal(user, body.clientId, body.snapshot)) ? NextResponse.json({ ok: true }, { headers }) : bad('No portal for this client.', 404);
      case 'deleteLead':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        await markLeadsDeleted(user, body.clientId, body.leadIds ?? body.leadId);
        return NextResponse.json({ ok: true }, { headers });
      case 'restoreLead':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        await restoreLeadsDeleted(user, body.clientId, body.leadIds ?? body.leadId);
        return NextResponse.json({ ok: true }, { headers });
      case 'emptyTrash': {
        if (!isClientId(body.clientId)) return bad('Bad client.');
        const r = await adminEmptyTrash(user, body.clientId);
        return r === false ? bad('No portal for this client.', 404) : NextResponse.json({ ok: true, emptied: r.emptied }, { headers });
      }
      case 'features':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return (await setPortalFeatures(user, body.clientId, body.features)) ? NextResponse.json({ ok: true }, { headers }) : bad('No portal for this client.', 404);
      case 'stageModel':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return (await setStageModel(user, body.clientId, body.model)) ? NextResponse.json({ ok: true }, { headers }) : bad('No portal for this client.', 404);
      case 'limits':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return (await setPortalLimits(user, body.clientId, body.limits)) ? NextResponse.json({ ok: true }, { headers }) : bad('No portal for this client.', 404);
      case 'rolePerms':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return (await setPortalRolePerms(user, body.clientId, body.rolePerms)) ? NextResponse.json({ ok: true }, { headers }) : bad('No portal for this client.', 404);
      case 'fieldMap':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return (await setPortalFieldMap(user, body.clientId, body.fieldMap)) ? NextResponse.json({ ok: true }, { headers }) : bad('No portal for this client.', 404);
      case 'roleStages':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return (await setPortalRoleStages(user, body.clientId, body.roleStages)) ? NextResponse.json({ ok: true }, { headers }) : bad('No portal for this client.', 404);
      case 'testEmail': {
        const to = typeof body.to === 'string' ? body.to.trim() : '';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return bad('Enter a valid email address.');
        const r = await sendEmail(to, 'Techinfigo test email ✅', emailShell('Email is working', '<p>This is a test email from your Techinfigo CRM. If you received it, email sending is set up correctly and OTP codes will work.</p>'));
        return r.ok ? NextResponse.json({ ok: true }, { headers }) : bad(r.error || 'Could not send.', 502);
      }
      case 'automations':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return (await setPortalAutomations(user, body.clientId, (body.automations || {}) as Record<string, unknown>)) ? NextResponse.json({ ok: true }, { headers }) : bad('No portal for this client.', 404);
      case 'generateReport': {
        if (!isClientId(body.clientId)) return bad('Bad client.');
        const r = await generatePortalReport(body.clientId, typeof body.month === 'string' ? body.month : undefined);
        return r === 'ok' ? NextResponse.json({ ok: true }, { headers }) : bad('Could not generate the report.', 500);
      }
      case 'webhookInfo': {
        if (!isClientId(body.clientId)) return bad('Bad client.');
        const token = await portalWebhookToken(user, body.clientId);
        return token ? NextResponse.json({ ok: true, token }, { headers }) : bad('No portal for this client.', 404);
      }
      case 'clientExtras': {
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return NextResponse.json({ ok: true, ...(await adminClientExtras(user, body.clientId)) }, { headers });
      }
      case 'bugList':
        return NextResponse.json({ ok: true, bugs: await adminListBugs(user) }, { headers });
      case 'bugAdd': {
        const r = await adminAddBug(user, typeof body.text === 'string' ? body.text : '');
        return r === 'ok' ? NextResponse.json({ ok: true }, { headers }) : bad('Please enter the problem.');
      }
      case 'bugStatus': {
        const bugId = typeof body.bugId === 'string' ? body.bugId : '';
        const status = body.status === 'fixed' ? 'fixed' : 'open';
        return (await adminSetBugStatus(user, bugId, status)) ? NextResponse.json({ ok: true }, { headers }) : bad('Not found.', 404);
      }
      case 'adminSetStage': {
        if (!isClientId(body.clientId) || typeof body.leadId !== 'string' || typeof body.stage !== 'string') return bad('Bad request.');
        let convert: { amount: number; date: string; item?: string } | undefined;
        if (body.convert && typeof body.convert === 'object') {
          const c = body.convert as Record<string, unknown>;
          const amount = Math.max(0, Math.round(Number(c.amount) || 0));
          const date = typeof c.date === 'string' ? c.date.slice(0, 10) : '';
          if (amount > 0 && date) convert = { amount, date, item: typeof c.item === 'string' ? c.item.slice(0, 120) : '' };
        }
        const r = await adminSetLeadStage(user, body.clientId, body.leadId.slice(0, 80), body.stage.slice(0, 60), typeof body.reason === 'string' ? body.reason : undefined, convert);
        return r === 'ok' ? NextResponse.json({ ok: true }, { headers }) : bad('Could not change the stage.', 409);
      }
      case 'backupStatus':
        return NextResponse.json({ ok: true, backup: await readBackupStatus() }, { headers });
      case 'runBackupNow': {
        const r = await runDailyBackup(Date.now(), true);
        return r.ok ? NextResponse.json({ ok: true, backup: r }, { headers }) : bad('Backup failed.', 500);
      }
      case 'status':
        return NextResponse.json({ ok: true, portals: await portalStatus(user) }, { headers });
      case 'pull':
        return NextResponse.json({ ok: true, actions: await pullActions(user) }, { headers });
      case 'ack':
        await ackActions(user, body.ids);
        return NextResponse.json({ ok: true }, { headers });
      case 'contentReviews':
        return NextResponse.json({ ok: true, reviews: await pullContentReviews(user) }, { headers });
      case 'contentReviewed':
        await markContentReviewed(user, body.ids);
        return NextResponse.json({ ok: true }, { headers });
      case 'errorAlert': {
        const r = await adminErrorAlert(user, { sig: String(body.sig || ''), message: String(body.message || ''), page: String(body.page || ''), action: String(body.action || ''), count: Number(body.count || 1) });
        return NextResponse.json({ ok: true, alert: r }, { headers });
      }
      case 'contentReply':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return (await adminContentReply(user, body.clientId, String(body.planId || ''), String(body.text || ''))) ? NextResponse.json({ ok: true }, { headers }) : bad('Could not reply.', 409);
      case 'acceptSuggestion':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return (await adminAcceptSuggestion(user, body.clientId, String(body.planId || ''))) ? NextResponse.json({ ok: true }, { headers }) : bad('Could not accept.', 409);
      case 'returnSuggestion':
        if (!isClientId(body.clientId)) return bad('Bad client.');
        return (await adminReturnSuggestion(user, body.clientId, String(body.planId || ''), String(body.reason || ''))) ? NextResponse.json({ ok: true }, { headers }) : bad('Could not return.', 409);
      default:
        return bad('Bad request.');
    }
  } catch (error) {
    console.error('[portal-admin]', error);
    return bad('Something went wrong. Try again.', 500);
  }
}
