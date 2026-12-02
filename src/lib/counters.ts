import type { Document, ObjectId, WithId } from 'mongodb';
import { getDb } from './mongodb';
import { nairobiYear } from './nairobi';

const COLLECTION = 'counters';

interface CounterDoc {
  _id: string;
  seq: number;
}

function isDuplicateKey(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}

/** Raises the counter to at least `min`, creating it if needed. Never lowers it. */
async function raiseSequence(key: string, min: number): Promise<void> {
  const db  = await getDb();
  const col = db.collection<CounterDoc>(COLLECTION);
  const run = () => col.updateOne({ _id: key }, { $max: { seq: min } }, { upsert: true });
  try {
    await run();
  } catch (err) {
    // Two requests racing to create the same counter: one wins, retry once.
    if (!isDuplicateKey(err)) throw err;
    await run();
  }
}

/**
 * Atomically increments and returns the next sequence value for `key`, so
 * concurrent saves never get the same number. The first time a key is used it
 * starts from `seed()`, the highest number already saved.
 */
async function getNextSequence(key: string, seed: () => Promise<number>): Promise<number> {
  const db        = await getDb();
  const increment = () => db.collection<CounterDoc>(COLLECTION).findOneAndUpdate(
    { _id: key },
    { $inc: { seq: 1 } },
    { returnDocument: 'after' },
  );
  let res = await increment();
  if (!res) {
    await raiseSequence(key, await seed());
    res = await increment();
  }
  if (!res) throw new Error(`Failed to allocate sequence for "${key}".`);
  return res.seq;
}

// ── Document numbers ──────────────────────────────────────────────────────────

export interface NumberSeries {
  collection: string; // where the documents are saved
  field:      string; // the field holding the number
  counter:    string; // counter key, per year: `${counter}-YYYY`
  prefix:     string; // printed number: `${prefix}-YYYY-NNN`
}

/** Highest sequence already saved under `base` ("NX-2026-"), or 0. */
async function highestSaved(series: NumberSeries, base: string): Promise<number> {
  const db   = await getDb();
  const docs = await db
    .collection(series.collection)
    .find({ [series.field]: { $regex: `^${base}\\d+$` } }, { projection: { [series.field]: 1 } })
    .toArray();
  return docs.reduce((max, d) => Math.max(max, Number(String(d[series.field]).slice(base.length))), 0);
}

/**
 * Inserts `doc` with the next number in its series, zero-padded and restarting
 * at 001 each Nairobi calendar year. Called only when a document is first
 * saved, so abandoned drafts don't burn numbers. If the number is somehow
 * already saved (unique index), the counter is raised past the highest saved
 * number and the insert is retried.
 */
export async function insertNumbered(series: NumberSeries, doc: Document): Promise<WithId<Document>> {
  const db   = await getDb();
  const year = nairobiYear();
  const key  = `${series.counter}-${year}`;
  const base = `${series.prefix}-${year}-`;

  for (let attempt = 1; ; attempt++) {
    const seq      = await getNextSequence(key, () => highestSaved(series, base));
    const numbered = { ...doc, [series.field]: `${base}${String(seq).padStart(3, '0')}` };
    try {
      const res = await db.collection(series.collection).insertOne(numbered);
      return { ...numbered, _id: res.insertedId as ObjectId };
    } catch (err) {
      if (!isDuplicateKey(err) || attempt >= 3) throw err;
      await raiseSequence(key, await highestSaved(series, base));
    }
  }
}
