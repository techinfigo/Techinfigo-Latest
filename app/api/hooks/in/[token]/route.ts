import { NextResponse } from 'next/server';
import { findConnection } from '../../../../../lib/crm';
import { intakeExternalLead } from '../../../../../lib/lead-intake';
import { mapLead, readPayload } from '../../../../../lib/webhook-payload';
import { rateLimit } from '../../../../../lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Universal lead webhook: https://www.techinfigo.com/api/hooks/in/<token>
 *
 * Each connection made on the CRM's "Integrations & Webhooks" page gets its
 * own secret token. Any tool (Zapier, Make, Pabbly, IndiaMART, WordPress /
 * Elementor, Shopify flows, ...) can send a lead here as JSON, a normal form
 * post, or URL parameters. Common field names are recognised automatically
 * (name / phone / mobile / email / company / city / message, IndiaMART's
 * SENDER_* fields, nested objects, [{name, value}] lists); everything else is
 * kept as "Question: answer" lines so nothing is lost.
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: CORS });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/* --------------------------------- routes -------------------------------- */

async function handle(request: Request, token: string) {
  // Phase 10a: throttle abuse. Per-IP limit blocks token-guessing floods before the
  // lookup; per-token limit stops one connection being spammed. A real tool never
  // sends this fast, so genuine leads are never affected.
  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  if (!rateLimit(`hookin-ip:${ip}`, 300, 60 * 1000).allowed) return reply({ ok: false, error: 'Too many requests. Please slow down.' }, 429);
  if (!rateLimit(`hookin:${token.slice(0, 60)}`, 120, 60 * 1000).allowed) return reply({ ok: false, error: 'Too many requests for this connection.' }, 429);

  const connection = await findConnection(token, 'webhook').catch((error) => {
    console.error('[hooks/in] lookup failed:', error);
    return undefined;
  });
  if (connection === undefined) return reply({ ok: false, error: 'temporarily unavailable' }, 500);
  if (!connection) return reply({ ok: false, error: 'unknown connection' }, 404);
  if (!connection.enabled) return reply({ ok: false, error: 'connection paused' }, 403);

  const pairs = await readPayload(request);
  // General field mapping: one shared mapper for every client. `connection.fieldMap` is
  // the optional per-client override (their odd field name → our standard field).
  const m = mapLead(pairs, connection.fieldMap);
  // Optional explicit source (e.g. the app sends source=Google for GMB WhatsApp leads).
  const explicitSource = pairs
    .find((p) => ['source', 'leadsource'].includes(p.key.toLowerCase().replace(/[^a-z0-9]/g, '')))
    ?.value.trim().slice(0, 40);

  // A plain visit to the link (some tools check it before saving) stores nothing.
  if (!m.phone && !m.email && (!m.name || m.name === 'Unknown')) {
    return reply({ ok: true, connection: connection.name, stored: false, note: 'No name, phone or email received.' });
  }

  try {
    await intakeExternalLead({
      source: 'webhook',
      sourceName: explicitSource || connection.name,
      statsKey: connection.id,
      clientId: connection.clientId ?? null,
      name: m.name,
      phone: m.phone ?? null,
      email: m.email ?? null,
      businessName: null,
      city: null,
      address: m.address ?? null,
      website: null,
      note: m.note ?? null,
      details: m.details,
      requestedDate: m.bookingDate ?? null,
      answers: [],
      campaign: null,
      adName: null,
      isTest: m.isTest,
    });
  } catch (error) {
    console.error('[hooks/in] CRM write failed:', error);
    return reply({ ok: false }, 500);
  }
  return reply({ ok: true, connection: connection.name, stored: true });
}

type Ctx = { params: Promise<{ token: string }> };

export async function POST(request: Request, ctx: Ctx) {
  return handle(request, (await ctx.params).token);
}

export async function GET(request: Request, ctx: Ctx) {
  return handle(request, (await ctx.params).token);
}
