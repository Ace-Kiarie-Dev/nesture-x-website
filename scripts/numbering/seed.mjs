// Seeds the quote and invoice counters from the highest saved numbers and adds
// the unique indexes. It only touches `counters` and the indexes: saved quotes
// and invoices are never changed. Safe to run again: counters are only ever raised.
//
//   Dry run (reads only, the default):
//     node --env-file=.env.local scripts/numbering/seed.mjs --min-quote=NX-2026-150
//   Write:
//     node --env-file=.env.local scripts/numbering/seed.mjs --min-quote=NX-2026-150 --apply --allow-remote
//
// --min-quote=NX-YYYY-NNN  highest quote number ever sent to a client, saved or
//                          not; the counter starts from the higher of this and
//                          the highest saved number.
// --apply                  write. Refused while any saved number is duplicated.
// --allow-remote           needed with --apply for anything but a local MongoDB.

import { MongoClient } from 'mongodb';

const DB_NAME = 'nesture-x'; // same as src/lib/mongodb.ts

// Same series as src/services/quoteService.ts and invoiceService.ts.
const SERIES = [
  { collection: 'quotes',   field: 'quoteNumber',    counter: 'quote',   pattern: /^NX-(\d{4})-(\d+)$/ },
  { collection: 'invoices', field: 'documentNumber', counter: 'invoice', pattern: /^NX-INV-(\d{4})-(\d+)$/ },
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

const args        = process.argv.slice(2);
const apply       = args.includes('--apply');
const allowRemote = args.includes('--allow-remote');
const minQuote    = args.find(a => a.startsWith('--min-quote='))?.slice('--min-quote='.length);
const unknown     = args.filter(a => a !== '--apply' && a !== '--allow-remote' && !a.startsWith('--min-quote='));
if (unknown.length) fail(`Unknown option: ${unknown.join(' ')}`);

const minMatch = minQuote === undefined ? null : SERIES[0].pattern.exec(minQuote);
if (minQuote !== undefined && !minMatch) fail(`--min-quote must look like NX-2026-146, got "${minQuote}".`);

const uri = process.env.MONGODB_URI;
if (!uri) fail('Missing MONGODB_URI.');
const host    = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/.exec(uri)?.[1] ?? '';
const isLocal = !uri.startsWith('mongodb+srv:')
  && host.split(',').every(h => ['127.0.0.1', 'localhost', '[::1]'].includes(h.replace(/:\d+$/, '')));
if (apply && !isLocal && !allowRemote) fail(`Refusing to write to ${host} without --allow-remote.`);

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
try {
  await client.connect();
  const db = client.db(DB_NAME);
  console.log(`${apply ? 'APPLY' : 'DRY RUN (nothing is written)'} on ${host}/${DB_NAME}\n`);

  const seeds = [];
  let duplicates = 0;

  for (const s of SERIES) {
    const docs    = await db.collection(s.collection).find({}, { projection: { [s.field]: 1 } }).toArray();
    const ids     = new Map(); // number -> document ids
    const highest = new Map(); // year -> highest saved sequence
    const odd     = [];

    for (const d of docs) {
      const number = d[s.field];
      ids.set(number, [...(ids.get(number) ?? []), String(d._id)]);
      const m = typeof number === 'string' ? s.pattern.exec(number) : null;
      if (m) highest.set(m[1], Math.max(highest.get(m[1]) ?? 0, Number(m[2])));
      else odd.push(`${JSON.stringify(number) ?? '(missing)'} on ${d._id}`);
    }
    if (s.counter === 'quote' && minMatch) {
      highest.set(minMatch[1], Math.max(highest.get(minMatch[1]) ?? 0, Number(minMatch[2])));
    }

    console.log(`${s.collection}: ${docs.length} saved`);
    for (const [number, list] of ids) {
      if (typeof number === 'string' && list.length > 1) {
        duplicates += 1;
        console.log(`  DUPLICATE ${number}: ${list.join(', ')}`);
      }
    }
    for (const o of odd) console.log(`  not in the standard format (ignored for seeding): ${o}`);
    for (const [year, seq] of [...highest].sort()) {
      const key     = `${s.counter}-${year}`;
      const current = (await db.collection('counters').findOne({ _id: key }))?.seq ?? null;
      console.log(`  counter ${key}: now ${current ?? 'missing'}, will be ${Math.max(current ?? 0, seq)}`);
      seeds.push({ key, seq });
    }
    console.log(`  unique index ${s.field}_unique on ${s.collection}.${s.field}\n`);
  }

  if (duplicates) {
    console.error(`${duplicates} duplicated number(s) found. Nothing was written.`);
    process.exitCode = 1;
  } else if (apply) {
    // Seed first, so a number handed out right after this can't hit an index.
    for (const { key, seq } of seeds) {
      await db.collection('counters').updateOne({ _id: key }, { $max: { seq } }, { upsert: true });
    }
    for (const s of SERIES) {
      await db.collection(s.collection).createIndex(
        { [s.field]: 1 },
        { unique: true, name: `${s.field}_unique`, partialFilterExpression: { [s.field]: { $type: 'string' } } },
      );
    }
    console.log('Done.');
  } else {
    console.log('Dry run finished. Add --apply to write.');
  }
} finally {
  await client.close();
}
