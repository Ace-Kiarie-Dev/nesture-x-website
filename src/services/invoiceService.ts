import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import { insertNumbered, type NumberSeries } from '@/lib/counters';
import type { Invoice } from '@/types/invoice';
import { sanitizeContact } from '@/types/contact';
import { getDefaultContactSnapshot } from '@/services/contactProfileService';

const COLLECTION = 'invoices';

// NX-INV-YYYY-NNN. Independent of the quote numbering sequence.
const NUMBERING: NumberSeries = {
  collection: COLLECTION,
  field:      'documentNumber',
  counter:    'invoice',
  prefix:     'NX-INV',
};

export interface SavedInvoice extends Invoice {
  _id:       string;
  createdAt: string; // ISO datetime
  updatedAt: string; // ISO datetime
}

// ── helpers ───────────────────────────────────────────────────────────────────

function now(): string {
  return new Date().toISOString();
}

/** Strip undefined fields MongoDB would reject and cast _id to string. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toSaved(doc: any): SavedInvoice {
  const { _id, ...rest } = doc;
  return { _id: _id.toString(), ...rest } as SavedInvoice;
}

// ── CRUD ──────────────────────────────────────────────────────────────────────

/** Creates a new invoice, allocating its documentNumber server-side. */
export async function createSavedInvoice(
  invoice: Omit<Invoice, 'documentNumber'>,
): Promise<SavedInvoice> {
  const ts = now();
  // Snapshot rule: the contact is copied onto the invoice, never referenced by id.
  const contact = sanitizeContact(invoice.contact) ?? await getDefaultContactSnapshot();
  return toSaved(await insertNumbered(NUMBERING, { ...invoice, contact, createdAt: ts, updatedAt: ts }));
}

export async function getSavedInvoices(): Promise<SavedInvoice[]> {
  const db   = await getDb();
  const docs = await db
    .collection(COLLECTION)
    .find({})
    .sort({ createdAt: -1 })
    .toArray();
  return docs.map(toSaved);
}

export async function getSavedInvoiceById(id: string): Promise<SavedInvoice | null> {
  if (!ObjectId.isValid(id)) return null;
  const db  = await getDb();
  const doc = await db.collection(COLLECTION).findOne({ _id: new ObjectId(id) });
  return doc ? toSaved(doc) : null;
}

export async function updateSavedInvoice(
  id:      string,
  updates: Partial<Invoice>,
): Promise<SavedInvoice | null> {
  if (!ObjectId.isValid(id)) return null;
  const db  = await getDb();
  // documentNumber is immutable once allocated — never let a client overwrite it.
  const { documentNumber: _ignored, contact: rawContact, ...rest } = updates;
  // Only overwrite the snapshot when a valid one is sent — never wipe it.
  const contact     = sanitizeContact(rawContact);
  const safeUpdates = contact ? { ...rest, contact } : rest;
  const res = await db.collection(COLLECTION).findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: { ...safeUpdates, updatedAt: now() } },
    { returnDocument: 'after' },
  );
  return res ? toSaved(res) : null;
}

export async function deleteSavedInvoice(id: string): Promise<boolean> {
  if (!ObjectId.isValid(id)) return false;
  const db  = await getDb();
  const res = await db.collection(COLLECTION).deleteOne({ _id: new ObjectId(id) });
  return res.deletedCount === 1;
}
