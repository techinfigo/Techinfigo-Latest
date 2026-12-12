import { crmDb, isCrmConfigured } from './crm';
import type { Firestore, DocumentReference } from 'firebase-admin/firestore';

/**
 * Step 1c — automatic server-side daily backup.
 *
 * Runs from the existing daily cron (no extra infrastructure). Each night it
 * snapshots ALL CRM data the server can reach — every user's app data
 * (users/{uid}/appData/*) and every client's portal record (portals/{clientId})
 * — into a dated, read-only backup kept in a separate collection:
 *
 *   crmBackups/{YYYY-MM-DD}            → manifest { at, ok, docCount, bytes, kind }
 *   crmBackups/{YYYY-MM-DD}/items/*    → one document per source document
 *   crmBackupMeta/latest               → the newest run, for the Backup card
 *
 * Retention: the 30 most recent days, plus the 1st-of-month copy for 12 months.
 * Firestore caps a document at ~1 MB, so any source document bigger than ~0.9 MB
 * is split across item docs by its top-level fields (and a field still too big is
 * recorded as a note, never silently dropped).
 *
 * This is a safety net that survives even if nobody opens the app. The gold-standard
 * off-site copy (Firestore managed export to a private bucket) is a separate, optional
 * hardening step done in the Firebase console.
 */

const BACKUPS = 'crmBackups';
const BACKUP_META = 'crmBackupMeta';
const DAILY_KEEP = 30;
const MONTHLY_KEEP = 12;
const MAX_DOC_BYTES = 900_000; // stay safely under Firestore's ~1 MB limit

export type BackupStatus = {
  configured: boolean;
  lastAt: number | null; // ms epoch of last successful automatic backup
  dateKey: string | null;
  docCount: number;
  bytes: number;
  ok: boolean;
  stale: boolean; // true when the last good backup is older than 26 hours
};

function istDateKey(nowMs: number): { dateKey: string; isFirstOfMonth: boolean } {
  const ist = new Date(nowMs + 5.5 * 3600_000);
  const dateKey = ist.toISOString().slice(0, 10);
  return { dateKey, isFirstOfMonth: ist.getUTCDate() === 1 };
}

/** Write one source document into the backup, splitting it if it is too large. */
async function writeItem(
  itemsCol: FirebaseFirestore.CollectionReference,
  itemId: string,
  meta: Record<string, unknown>,
  data: Record<string, unknown>,
): Promise<number> {
  const json = JSON.stringify(data ?? {});
  if (json.length <= MAX_DOC_BYTES) {
    await itemsCol.doc(itemId).set({ ...meta, data });
    return json.length;
  }
  // Too big for one document — split by top-level field.
  let bytes = 0;
  const fields = Object.keys(data || {});
  await itemsCol.doc(itemId).set({ ...meta, split: true, fields });
  for (const f of fields) {
    const fieldJson = JSON.stringify((data as Record<string, unknown>)[f] ?? null);
    bytes += fieldJson.length;
    const fieldId = `${itemId}__${f}`.slice(0, 1400);
    if (fieldJson.length > MAX_DOC_BYTES) {
      await itemsCol.doc(fieldId).set({ ...meta, field: f, tooLarge: true, bytes: fieldJson.length });
    } else {
      await itemsCol.doc(fieldId).set({ ...meta, field: f, data: (data as Record<string, unknown>)[f] ?? null });
    }
  }
  return bytes;
}

/** Delete a manifest and its items subcollection (no recursiveDelete dependency). */
async function deleteBackup(db: Firestore, ref: DocumentReference): Promise<void> {
  const items = await ref.collection('items').listDocuments();
  for (let i = 0; i < items.length; i += 400) {
    const batch = db.batch();
    for (const it of items.slice(i, i + 400)) batch.delete(it);
    await batch.commit();
  }
  await ref.delete();
}

/** Keep the 30 newest days + the 1st-of-month copy for 12 months; delete the rest. */
async function prune(db: Firestore): Promise<void> {
  const snap = await db.collection(BACKUPS).get();
  const manifests = snap.docs
    .map((d) => ({ id: d.id, kind: (d.get('kind') as string) || 'daily' }))
    .sort((a, b) => b.id.localeCompare(a.id)); // newest first

  const keep = new Set<string>();
  manifests.slice(0, DAILY_KEEP).forEach((m) => keep.add(m.id));
  manifests.filter((m) => m.kind === 'monthly').slice(0, MONTHLY_KEEP).forEach((m) => keep.add(m.id));

  for (const m of manifests) {
    if (!keep.has(m.id)) await deleteBackup(db, db.collection(BACKUPS).doc(m.id));
  }
}

/**
 * Take one backup for today. Safe to call any time: if today's backup already
 * succeeded it does nothing, so a retry never duplicates work.
 */
export async function runDailyBackup(nowMs = Date.now(), force = false): Promise<{ ok: boolean; dateKey?: string; docCount?: number; bytes?: number; skipped?: string }> {
  if (!isCrmConfigured()) return { ok: false, skipped: 'crm not configured' };
  const db = crmDb();
  const { dateKey, isFirstOfMonth } = istDateKey(nowMs);
  const manifestRef = db.collection(BACKUPS).doc(dateKey);

  if (!force) {
    const existing = await manifestRef.get();
    if (existing.exists && existing.get('ok')) {
      return { ok: true, dateKey, docCount: existing.get('docCount') || 0, bytes: existing.get('bytes') || 0, skipped: 'already backed up today' };
    }
  }

  // Fresh items collection for today.
  await deleteBackup(db, manifestRef).catch(() => {});
  const itemsCol = manifestRef.collection('items');
  let docCount = 0;
  let bytes = 0;

  try {
    // 1) Every user's CRM app data.
    const users = await db.collection('users').listDocuments();
    for (const u of users) {
      const appData = await u.collection('appData').get();
      for (const d of appData.docs) {
        bytes += await writeItem(itemsCol, `user__${u.id}__${d.id}`, { type: 'user-appData', uid: u.id, key: d.id }, d.data());
        docCount++;
      }
    }
    // 2) Every client's portal record.
    const portals = await db.collection('portals').get();
    for (const p of portals.docs) {
      bytes += await writeItem(itemsCol, `portal__${p.id}`, { type: 'portal', clientId: p.id }, p.data());
      docCount++;
    }

    await manifestRef.set({ dateKey, at: nowMs, ok: true, docCount, bytes, kind: isFirstOfMonth ? 'monthly' : 'daily' });
    await db.collection(BACKUP_META).doc('latest').set({ dateKey, at: nowMs, ok: true, docCount, bytes });
    await prune(db).catch(() => {});
    return { ok: true, dateKey, docCount, bytes };
  } catch (e) {
    await manifestRef.set({ dateKey, at: nowMs, ok: false, docCount, bytes, error: String((e as Error)?.message || e) }, { merge: true });
    await db.collection(BACKUP_META).doc('latest').set({ dateKey, at: nowMs, ok: false, docCount, bytes }, { merge: true });
    return { ok: false, dateKey, docCount, bytes, skipped: 'backup failed' };
  }
}

/** Read the last automatic-backup status for the Backup & Safety card. */
export async function readBackupStatus(): Promise<BackupStatus> {
  if (!isCrmConfigured()) return { configured: false, lastAt: null, dateKey: null, docCount: 0, bytes: 0, ok: false, stale: true };
  const snap = await crmDb().collection(BACKUP_META).doc('latest').get();
  if (!snap.exists) return { configured: true, lastAt: null, dateKey: null, docCount: 0, bytes: 0, ok: false, stale: true };
  const at = (snap.get('at') as number) || null;
  const ok = !!snap.get('ok');
  const stale = !at || Date.now() - at > 26 * 3600_000;
  return {
    configured: true,
    lastAt: at,
    dateKey: (snap.get('dateKey') as string) || null,
    docCount: (snap.get('docCount') as number) || 0,
    bytes: (snap.get('bytes') as number) || 0,
    ok,
    stale,
  };
}
