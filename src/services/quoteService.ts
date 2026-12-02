import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import { insertNumbered, type NumberSeries } from '@/lib/counters';
import type { Quote } from '@/types/quote';
import { sanitizeContact } from '@/types/contact';
import { getDefaultContactSnapshot } from '@/services/contactProfileService';

export type QuoteStatus = 'draft' | 'sent' | 'approved' | 'declined' | 'expired';

export interface SavedQuote extends Quote {
  _id:       string;
  status:    QuoteStatus;
  createdAt: string; // ISO datetime
  updatedAt: string; // ISO datetime
}

const COLLECTION = 'quotes';

// NX-YYYY-NNN. Independent of the invoice numbering sequence.
const NUMBERING: NumberSeries = {
  collection: COLLECTION,
  field:      'quoteNumber',
  counter:    'quote',
  prefix:     'NX',
};

// ── helpers ───────────────────────────────────────────────────────────────────

function now(): string {
  return new Date().toISOString();
}

/** Strip undefined fields MongoDB would reject and cast _id to string. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toSaved(doc: any): SavedQuote {
  const { _id, ...rest } = doc;
  return { _id: _id.toString(), ...rest } as SavedQuote;
}

// ── CRUD ──────────────────────────────────────────────────────────────────────

/** Creates a new quote, allocating its quoteNumber server-side. */
export async function createSavedQuote(
  quote: Omit<Quote, 'quoteNumber'>,
  status: QuoteStatus = 'draft',
): Promise<SavedQuote> {
  const ts = now();
  // Snapshot rule: the contact is copied onto the quote, never referenced by id.
  const contact = sanitizeContact(quote.contact) ?? await getDefaultContactSnapshot();
  return toSaved(await insertNumbered(NUMBERING, { ...quote, contact, status, createdAt: ts, updatedAt: ts }));
}

export async function getSavedQuotes(): Promise<SavedQuote[]> {
  const db   = await getDb();
  const docs = await db
    .collection(COLLECTION)
    .find({})
    .sort({ createdAt: -1 })
    .toArray();
  return docs.map(toSaved);
}

export async function getSavedQuoteById(id: string): Promise<SavedQuote | null> {
  if (!ObjectId.isValid(id)) return null;
  const db  = await getDb();
  const doc = await db.collection(COLLECTION).findOne({ _id: new ObjectId(id) });
  return doc ? toSaved(doc) : null;
}

export async function updateSavedQuote(
  id:      string,
  updates: Partial<Quote & { status: QuoteStatus }>,
): Promise<SavedQuote | null> {
  if (!ObjectId.isValid(id)) return null;
  const db  = await getDb();
  // quoteNumber is immutable once allocated — never let a client overwrite it.
  const { quoteNumber: _ignored, contact: rawContact, ...rest } = updates;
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

export async function deleteSavedQuote(id: string): Promise<boolean> {
  if (!ObjectId.isValid(id)) return false;
  const db  = await getDb();
  const res = await db.collection(COLLECTION).deleteOne({ _id: new ObjectId(id) });
  return res.deletedCount === 1;
}
