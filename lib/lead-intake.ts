import type { NewLead } from './leads-schema';
import { contentReasons } from './spam';
import { isCrmConfigured, recordReceived, sendToCrm } from './crm';

/**
 * Shared intake for leads that arrive from ad platforms rather than the
 * website's own forms. NODE RUNTIME ONLY.
 *
 * Each source maps its payload to these fields; the lead then gets the same
 * content checks and lands in the CRM's enquiries inbox, tagged with where it
 * came from.
 */
export type ExternalLead = {
  source: 'meta-lead-ads' | 'google-ads-lead-form' | 'webhook';
  /** For 'webhook': the connection's name from the CRM, e.g. "IndiaMART". */
  sourceName?: string | null;
  /** Integrations page counter key: 'meta', 'google-ads' or the connection id. */
  statsKey: string;
  website?: string | null;
  /** A free-text message from the sender, shown before the other answers. */
  note?: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  businessName: string | null;
  city: string | null;
  /** Answers to any extra questions on the ad form, as "Question: answer" lines. */
  answers: string[];
  campaign: string | null;
  adName: string | null;
  isTest: boolean;
  /** Which client this connection's leads belong to (client portal). */
  clientId?: string | null;
  // Form-to-CRM mapping (general field mapping): richer fields the mapper found.
  address?: string | null;
  /** Unmapped fields as a tidy label:value map (goes to "Form details"). */
  details?: Record<string, string> | null;
  /** Customer's requested appointment / visit / demo date (YYYY-MM-DD), if valid. */
  requestedDate?: string | null;
};

export async function intakeExternalLead(lead: ExternalLead): Promise<{ stored: boolean; id?: string }> {
  if (!isCrmConfigured()) return { stored: false };

  // General field mapping: the message box holds ONLY the real message now. City →
  // address, and every other unknown field → the Form details map (not dumped here).
  // Fallback (if no structured details came through) keeps the old behaviour so nothing
  // is lost: city + leftover answers still go into the message.
  const hasStructured = !!(lead.details && Object.keys(lead.details).length) || !!lead.address;
  const message = hasStructured
    ? (lead.note ?? null)
    : ([lead.note ?? '', lead.city ? `City: ${lead.city}` : '', ...lead.answers].filter(Boolean).join('\n') || null);
  const name = lead.isTest ? `[TEST] ${lead.name}` : lead.name;

  const asNewLead: NewLead = {
    name,
    email: lead.email ?? '',
    phone: lead.phone,
    brandName: lead.businessName,
    website: lead.website ?? null,
    monthlyRevenue: null,
    adSpend: null,
    message,
    sourceForm: lead.source,
    landingPage: null,
    submittedFrom: null,
    utmSource:
      lead.source === 'meta-lead-ads' ? 'facebook' : lead.source === 'google-ads-lead-form' ? 'google' : lead.sourceName ?? 'webhook',
    utmMedium: lead.source === 'webhook' ? 'webhook' : 'lead-form',
    utmCampaign: lead.campaign,
    utmContent: lead.adName,
    utmTerm: null,
    referrer: null,
  };

  const reasons = contentReasons({
    name: lead.name,
    phone: lead.phone,
    businessName: lead.businessName,
    message,
  });

  const id = await sendToCrm(asNewLead, {
    status: reasons.length ? 'spam' : 'new',
    spamReasons: reasons,
    needs: [],
    sourceName: lead.sourceName ?? null,
    clientId: lead.clientId ?? null,
    isTest: lead.isTest,
    address: lead.address ?? null,
    details: lead.details ?? null,
    requestedDate: lead.requestedDate ?? null,
  });
  if (!reasons.length || lead.isTest) await recordReceived(lead.statsKey, lead.isTest);
  return { stored: true, id };
}
