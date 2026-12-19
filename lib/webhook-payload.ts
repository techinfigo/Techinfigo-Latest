/**
 * Reads a lead from whatever a third-party tool sends (JSON, form post, URL
 * parameters) and recognises the usual field names. Used by the universal
 * webhook at /api/hooks/in/<token>.
 */

/* ---------------------------- payload reading ---------------------------- */

export type Pair = { key: string; value: string };

const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Turns any JSON shape into flat key/value pairs. */
function flatten(value: unknown, key: string, out: Pair[], depth = 0): void {
  if (depth > 6 || out.length > 200 || value == null) return;
  if (Array.isArray(value)) {
    // [{ name: 'phone', value: '98...' }] / [{ label, values: [...] }] lists
    const named = value.every(
      (v) => v && typeof v === 'object' && !Array.isArray(v) && ('name' in v || 'label' in v || 'key' in v || 'id' in v),
    );
    if (named && value.length) {
      for (const v of value as Record<string, unknown>[]) {
        const k = String(v.name ?? v.label ?? v.key ?? v.id ?? '');
        const val = v.value ?? v.values ?? v.answer ?? v.string_value;
        if (k) flatten(Array.isArray(val) ? val.join(', ') : val, k, out, depth + 1);
      }
      return;
    }
    if (value.every((v) => typeof v !== 'object')) {
      flatten(value.join(', '), key, out, depth + 1);
      return;
    }
    value.forEach((v, i) => flatten(v, `${key}${i}`, out, depth + 1));
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) flatten(v, k, out, depth + 1);
    return;
  }
  const text = String(value).trim();
  if (key && text && text.length <= 2000) out.push({ key, value: text });
}

export async function readPayload(request: Request): Promise<Pair[]> {
  const pairs: Pair[] = [];
  const url = new URL(request.url);
  url.searchParams.forEach((v, k) => flatten(v, k, pairs));
  if (request.method !== 'POST') return pairs;

  const type = request.headers.get('content-type') ?? '';
  const raw = await request.text();
  if (!raw) return pairs;
  if (type.includes('application/x-www-form-urlencoded')) {
    new URLSearchParams(raw).forEach((v, k) => {
      // Elementor style: fields[phone][value]
      const m = k.match(/^fields\[([^\]]+)\]\[(value|raw_value)\]$/);
      if (m) flatten(v, m[1], pairs);
      else if (!/^fields\[/.test(k)) flatten(v, k, pairs);
    });
    return pairs;
  }
  if (type.includes('multipart/form-data')) {
    const form = await new Response(raw, { headers: { 'content-type': type } }).formData().catch(() => null);
    form?.forEach((v, k) => typeof v === 'string' && flatten(v, k, pairs));
    return pairs;
  }
  try {
    flatten(JSON.parse(raw), '', pairs);
  } catch {
    flatten(raw, 'message', pairs);
  }
  return pairs;
}

/* ----------------------------- field matching ---------------------------- */

const ALIASES = {
  name: ['name', 'fullname', 'yourname', 'customername', 'sendername', 'contactname', 'leadname', 'clientname'],
  firstName: ['firstname', 'fname', 'givenname'],
  lastName: ['lastname', 'lname', 'surname', 'familyname'],
  phone: [
    'phone', 'phonenumber', 'phoneno', 'mobile', 'mobilenumber', 'mobileno', 'contact', 'contactnumber', 'contactno',
    'whatsapp', 'whatsappnumber', 'sendermobile', 'senderphone', 'tel', 'telephone', 'cell', 'number',
    // Contact Form 7 / common default field names
    'yourphone', 'yourmobile', 'yournumber', 'yourtel', 'yourcontact', 'yourwhatsapp',
  ],
  email: ['email', 'emailaddress', 'youremail', 'senderemail', 'workemail', 'mail', 'emailid'],
  company: ['company', 'companyname', 'business', 'businessname', 'brand', 'brandname', 'organisation', 'organization', 'sendercompany', 'firm', 'shopname', 'storename'],
  city: ['city', 'sendercity', 'location', 'town'],
  address: ['address', 'fulladdress', 'streetaddress', 'area', 'locality', 'pincode', 'pin', 'zipcode', 'zip', 'postalcode'],
  website: ['website', 'websiteurl', 'site', 'yourwebsite'],
  message: [
    'message', 'yourmessage', 'msg', 'query', 'querymessage', 'comments', 'comment', 'requirement', 'requirements',
    'enquiry', 'inquiry', 'description', 'notes', 'note', 'details',
  ],
} as const;

/** Technical fields tools add that are not about the person. */
const IGNORE = new Set([
  'token', 'key', 'googlekey', 'apikey', 'secret', 'code', 'status', 'formid', 'postid', 'formname', 'pageurl',
  'referer', 'referrer', 'useragent', 'remoteip', 'ip', 'time', 'date', 'timestamp', 'createdat', 'id', 'uniqueid',
  'istest', 'test', 'credit', 'uniquequeryid', 'querytype', 'querytime', 'gotcha', 'honeypot', 'recaptcha', 'grecaptcharesponse', 'action', 'nonce', 'source', 'leadsource',
]);

type Kind = keyof typeof ALIASES;

/* ------------------------------------------------------------------------ */
/* Form-to-CRM field mapping (works for every client; no per-client fields). */
/* ------------------------------------------------------------------------ */

// Keys that mean "the customer's requested appointment / visit / demo date".
const BOOKING_KEYS = [
  'appointmentdate', 'appointment', 'preferreddate', 'preferredtime', 'bookingdate', 'booking',
  'visitdate', 'sitevisitdate', 'sitevisit', 'demodate', 'demo', 'slot', 'slottime', 'preferredslot', 'schedule', 'scheduledate',
];
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

/** Parse DD/MM/YYYY, YYYY-MM-DD, "25 Dec 2026", "Dec 25 2026" → YYYY-MM-DD, else ''. */
export function parseBookingDate(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const ymd = s.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (ymd) return iso(+ymd[1], +ymd[2], +ymd[3]);
  const dmy = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (dmy) { let y = +dmy[3]; if (y < 100) y += 2000; return iso(y, +dmy[2], +dmy[1]); } // day-first (India)
  const txt = s.toLowerCase().match(/\b(\d{1,2})\s*(?:st|nd|rd|th)?\s*([a-z]{3,9})\s*(\d{4})\b/) || s.toLowerCase().match(/\b([a-z]{3,9})\s*(\d{1,2})\s*(\d{4})\b/);
  if (txt) {
    const mName = (txt[2] && isNaN(+txt[2])) ? txt[2] : txt[1];
    const dNum = (txt[2] && isNaN(+txt[2])) ? +txt[1] : +txt[2];
    const mo = MONTHS[(mName || '').slice(0, 4)] || MONTHS[(mName || '').slice(0, 3)];
    if (mo) return iso(+txt[3], mo, dNum);
  }
  return '';
}
function iso(y: number, m: number, d: number): string {
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return '';
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return ''; // reject 31 Feb etc.
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export type MappedLead = {
  name: string; phone?: string; email?: string; address?: string; source?: string;
  note?: string; details: Record<string, string>; bookingDate?: string; isTest: boolean;
};

/**
 * Map ANY incoming form/webhook to our standard fields. Message → Notes; a recognised
 * appointment/visit/demo date → bookingDate (valid only); every other unknown field →
 * the "details" map (Form details). Junk/spam-trap fields are dropped. `override` lets a
 * client remap one of their odd field names to a standard field once (their key → our kind).
 */
export function mapLead(pairs: Pair[], override?: Record<string, string>): MappedLead {
  const ov = override || {};
  // apply per-client override: rename matching incoming keys to a standard alias token
  const mapped: Pair[] = pairs.map((p) => { const target = ov[norm(p.key)]; return target ? { key: target, value: p.value } : p; });
  const { found, name, isTest } = pick(mapped);
  const used = new Set<string>();
  const stdKinds: Kind[] = ['name', 'firstname' as Kind, 'lastname' as Kind, 'phone', 'email', 'company', 'city', 'address', 'website', 'message'];
  // mark the pairs that pick() consumed as standard, plus booking + ignore, so the rest → details
  const details: Record<string, string> = {};
  let bookingDate = '';
  let bookingRaw = '';
  const SPAM_KEY = /(human|captcha|recaptcha|hcaptcha|robot|areyou|notabot|verifyhuman|antispam|spamcheck|security(question|answer|check)|mathquestion|whatis)/;
  for (const p of mapped) {
    const k = norm(p.key);
    if (IGNORE.has(k) || SPAM_KEY.test(k)) continue; // drop junk + security / spam-trap questions
    // standard field already captured by pick → skip from details
    const isStd = stdKinds.some((kind) => (ALIASES as Record<string, readonly string[]>)[kind as string]?.includes(k));
    if (isStd) { used.add(k); continue; }
    if (BOOKING_KEYS.includes(k) || /date|slot|appointment|visit|demo/.test(k)) {
      const parsed = parseBookingDate(p.value);
      if (parsed && !bookingDate) { bookingDate = parsed; bookingRaw = ''; continue; }
      if (!parsed && !bookingDate) { bookingRaw = p.value; /* keep raw in details below */ }
    }
    // leftover unknown field → Form details (tidy label: value)
    const label = p.key.replace(/[_-]+/g, ' ').trim().slice(0, 40);
    if (label && p.value) details[label] = p.value.slice(0, 200);
  }
  void used;
  return {
    name,
    phone: found.phone, email: found.email,
    address: found.address || found.city || undefined,
    note: found.message || undefined,
    details, bookingDate: bookingDate || undefined,
    isTest,
  };
}

export function pick(pairs: Pair[]) {
  const found: Partial<Record<Kind, string>> = {};
  const used = new Set<Pair>();
  for (const kind of Object.keys(ALIASES) as Kind[]) {
    const names: readonly string[] = ALIASES[kind];
    const hit = pairs.find((p) => !used.has(p) && names.includes(norm(p.key)));
    if (hit) {
      found[kind] = hit.value;
      used.add(hit);
    }
  }
  // A phone that is only digits/+/spaces; "Contact: email@x" is not a phone.
  if (found.phone && !/^[+\d][\d\s\-()]{6,}$/.test(found.phone)) found.phone = undefined;

  const isTest = pairs.some((p) => ['istest', 'test'].includes(norm(p.key)) && /^(1|true|yes)$/i.test(p.value));
  const answers = pairs
    .filter((p) => !used.has(p) && !IGNORE.has(norm(p.key)))
    .slice(0, 30)
    .map((p) => `${p.key.replace(/[_-]+/g, ' ').trim()}: ${p.value}`);

  const name =
    found.name ?? ([found.firstName, found.lastName].filter(Boolean).join(' ') || found.email || found.phone || 'Unknown');
  return { found, name, answers, isTest };
}
