// End-to-end checks for quote and invoice numbering, the seed script and the
// PDF route auth.
//
//   npm run build
//   docker run -d --rm --name nx-numbering-mongo -p 127.0.0.1:27019:27017 mongo:7
//   npm run test:numbering             # or: TEST_MONGODB_URI=mongodb://127.0.0.1:27019 node scripts/numbering/test.mjs
//
// Starts `next start` against a LOCAL MongoDB only (it refuses any other host),
// inside the form-guard network sandbox. It empties the test database's quotes,
// invoices and counters first. Never point it at production.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';
import { nairobiDate, nairobiYear } from '../../src/lib/nairobi.ts';

const ROOT     = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SANDBOX  = pathToFileURL(path.join(ROOT, 'scripts/form-guard/sandbox.mjs')).href;
const NEXT_BIN = path.join(ROOT, 'node_modules/next/dist/bin/next');
const SEED     = path.join(ROOT, 'scripts/numbering/seed.mjs');
const TEST_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27019';
const PORT     = 3202;
const BASE     = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'numbering-test-password';

const host = new URL(TEST_URI.replace(/^mongodb(\+srv)?:/, 'http:')).hostname;
if (TEST_URI.startsWith('mongodb+srv:') || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
  console.error(`Refusing to run: TEST_MONGODB_URI must be a local MongoDB, got host "${host}".`);
  process.exit(2);
}
if (!existsSync(path.join(ROOT, '.next/BUILD_ID'))) {
  console.error('No production build found. Run `npm run build` first.');
  process.exit(2);
}

// ── Harness ─────────────────────────────────────────────────────────────────

let server; let serverLog = ''; let cookie = '';

async function startServer() {
  server = spawn(process.execPath, [NEXT_BIN, 'start', '-p', String(PORT), '-H', '127.0.0.1'], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      MONGODB_URI: TEST_URI,
      RESEND_API_KEY: 're_sandbox_not_a_real_key',
      ADMIN_PASSWORD: PASSWORD,
      JWT_SECRET: 'numbering-test-secret',
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import ${SANDBOX}`.trim(),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', d => { serverLog += d; });
  server.stderr.on('data', d => { serverLog += d; });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/api/admin/auth`)).ok) return; } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error(`server did not start:\n${serverLog}`);
}

async function stopServer() {
  if (!server) return;
  const done = new Promise(r => server.once('exit', r));
  server.kill();
  await done;
  server = undefined;
}

async function call(method, route, body, { auth = true } = {}) {
  const res = await fetch(`${BASE}${route}`, {
    method,
    headers: { 'content-type': 'application/json', ...(auth ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try { json = JSON.parse(buf.toString('utf8')); } catch { /* not JSON */ }
  return { status: res.status, json, buf, setCookie: res.headers.get('set-cookie') };
}

function seed(...args) {
  const r = spawnSync(process.execPath, [SEED, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, MONGODB_URI: TEST_URI } });
  return { code: r.status, out: r.stdout + r.stderr };
}

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.message}`); }
}
function eq(actual, expected, what) {
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
}
function ok(cond, what) { if (!cond) throw new Error(what); }

// ── Fixtures ────────────────────────────────────────────────────────────────

const Y      = nairobiYear();
const shared = {
  clientName: 'Test Client', clientCompany: '', clientEmail: '', clientPhone: '',
  lines: [{ id: 'l1', description: 'Work', qty: 2, unitPrice: 500 }],
  discountType: 'percent', discountValue: 0, notes: '', paymentTerms: '',
};
const quoteDoc   = { quoteNumber: '', date: nairobiDate(), expiryDate: nairobiDate(), ...shared };
const invoiceDoc = {
  documentNumber: '', issueDate: nairobiDate(), dueDate: nairobiDate(), ...shared,
  paymentStatus: 'unpaid', amountPaid: 0, yourKraPin: '', buyerKraPin: '', etimsCompliant: false,
};
const newQuote   = (extra = {}) => call('POST', '/api/admin/quotes',   { quote: { ...quoteDoc, ...extra }, status: 'draft' });
const newInvoice = (extra = {}) => call('POST', '/api/admin/invoices', { invoice: { ...invoiceDoc, ...extra } });

const mongo = new MongoClient(TEST_URI, { serverSelectionTimeoutMS: 5000 });
await mongo.connect();
const db = mongo.db('nesture-x');

async function reset({ quotes = [], invoices = [], counters = [] } = {}) {
  for (const c of ['quotes', 'invoices', 'counters']) await db.collection(c).drop().catch(() => {});
  if (quotes.length)   await db.collection('quotes').insertMany(quotes.map(quoteNumber => ({ ...quoteDoc, quoteNumber, status: 'sent' })));
  if (invoices.length) await db.collection('invoices').insertMany(invoices.map(documentNumber => ({ ...invoiceDoc, documentNumber })));
  if (counters.length) await db.collection('counters').insertMany(counters);
}
const counter    = async key => (await db.collection('counters').findOne({ _id: key }))?.seq ?? null;
const indexNames = async c => (await db.collection(c).indexes().catch(() => [])).map(i => i.name);

// The numbers saved in production when this was written.
const LIVE = { quotes: [`NX-${Y}-002`, `NX-${Y}-146`], invoices: [`NX-INV-${Y}-001`], counters: [{ _id: `invoice-${Y}`, seq: 1 }] };

// ── Run ─────────────────────────────────────────────────────────────────────

try {
  console.log('Nairobi date');
  await test('1 Jan 00:30 in Nairobi is already the new year (still 31 Dec in UTC)', () => {
    const at = new Date('2026-12-31T21:30:00Z');
    eq([nairobiDate(at), nairobiYear(at)], ['2027-01-01', 2027], 'date');
  });
  await test('31 Dec 23:59 in Nairobi is still the old year', () => {
    eq(nairobiDate(new Date('2026-12-31T20:59:00Z')), '2026-12-31', 'date');
  });

  console.log('\nseed script');
  await test('dry run writes nothing', async () => {
    await reset(LIVE);
    const r = seed();
    eq(r.code, 0, 'exit code');
    eq([await counter(`quote-${Y}`), await indexNames('quotes')], [null, ['_id_']], 'state');
  });
  await test('--apply seeds from the highest saved number and adds both unique indexes', async () => {
    const r = seed('--apply');
    eq(r.code, 0, `exit code (${r.out})`);
    eq([await counter(`quote-${Y}`), await counter(`invoice-${Y}`)], [146, 1], 'counters');
    ok((await indexNames('quotes')).includes('quoteNumber_unique'), 'no quote index');
    ok((await indexNames('invoices')).includes('documentNumber_unique'), 'no invoice index');
  });
  await test('a lower --min-quote does not lower the counter; a higher one raises it', async () => {
    seed('--apply', `--min-quote=NX-${Y}-100`);
    eq(await counter(`quote-${Y}`), 146, 'after lower');
    seed('--apply', `--min-quote=NX-${Y}-150`);
    eq(await counter(`quote-${Y}`), 150, 'after higher');
  });
  await test('running it again changes nothing', async () => {
    eq(seed('--apply').code, 0, 'exit code');
    eq(await counter(`quote-${Y}`), 150, 'counter');
  });
  await test('saved documents are untouched', async () => {
    const docs = await db.collection('quotes').find().sort({ quoteNumber: 1 }).toArray();
    eq(docs.map(d => d.quoteNumber), LIVE.quotes, 'numbers');
    ok(docs.every(d => !('updatedAt' in d) && d.status === 'sent'), 'a document changed');
  });
  await test('duplicates are reported and nothing is written', async () => {
    await reset({ quotes: [`NX-${Y}-005`, `NX-${Y}-005`] });
    const r = seed('--apply');
    eq(r.code, 1, 'exit code');
    ok(r.out.includes(`DUPLICATE NX-${Y}-005`), r.out);
    eq([await counter(`quote-${Y}`), await indexNames('quotes')], [null, ['_id_']], 'state');
  });
  await test('--apply on a remote host is refused without --allow-remote', () => {
    const r = spawnSync(process.execPath, [SEED, '--apply'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, MONGODB_URI: 'mongodb+srv://u:p@cluster.invalid/' } });
    eq(r.status, 1, 'exit code');
    ok(/Refusing to write to cluster\.invalid/.test(r.stderr), r.stderr);
  });
  await test('a malformed --min-quote is refused', () => eq(seed('--min-quote=146').code, 1, 'exit code'));

  await startServer();

  console.log('\nauth');
  for (const [route, body] of [['/api/admin/quote/pdf', { ...quoteDoc, quoteNumber: 'NX-X' }], ['/api/admin/invoice/pdf', { ...invoiceDoc, documentNumber: 'NX-X' }]]) {
    await test(`${route}: 401 without a login`, async () => {
      const r = await call('POST', route, body, { auth: false });
      eq([r.status, r.json], [401, { error: 'Unauthorized.' }], 'response');
    });
  }
  await test('login', async () => {
    const r = await call('POST', '/api/admin/auth', { password: PASSWORD }, { auth: false });
    eq(r.status, 200, 'status');
    cookie = r.setCookie.split(';')[0];
  });
  for (const [route, body] of [['/api/admin/quote/pdf', { ...quoteDoc, quoteNumber: 'NX-X' }], ['/api/admin/invoice/pdf', { ...invoiceDoc, documentNumber: 'NX-X' }]]) {
    await test(`${route}: still returns a PDF when logged in`, async () => {
      const r = await call('POST', route, body);
      eq([r.status, r.buf.subarray(0, 4).toString()], [200, '%PDF'], 'response');
    });
  }

  console.log('\nnumbering (after the seed)');
  await reset(LIVE);
  seed('--apply');
  await test('first quote continues at 147, first invoice at 002', async () => {
    const [q, i] = [await newQuote(), await newInvoice()];
    eq([q.status, q.json?.quoteNumber], [201, `NX-${Y}-147`], 'quote');
    eq([i.status, i.json?.documentNumber], [201, `NX-INV-${Y}-002`], 'invoice');
  });
  await test('a number sent by the browser is ignored', async () => {
    eq((await newQuote({ quoteNumber: `NX-${Y}-001` })).json.quoteNumber, `NX-${Y}-148`, 'quote');
    eq((await newInvoice({ documentNumber: `NX-INV-${Y}-001` })).json.documentNumber, `NX-INV-${Y}-003`, 'invoice');
  });
  await test('a rejected save burns no number', async () => {
    eq([(await newQuote({ clientName: '' })).status, (await newInvoice({ clientName: '' })).status], [400, 400], 'status');
    eq([await counter(`quote-${Y}`), await counter(`invoice-${Y}`)], [148, 3], 'counters');
  });
  await test('editing a document cannot change its number', async () => {
    const q = (await newQuote()).json;
    const r = await call('PUT', `/api/admin/quotes/${q._id}`, { ...quoteDoc, quoteNumber: `NX-${Y}-999`, clientName: 'Renamed', status: 'sent' });
    eq([r.status, r.json.quoteNumber, r.json.clientName, r.json.status], [200, q.quoteNumber, 'Renamed', 'sent'], 'quote');
    const i = (await newInvoice()).json;
    const s = await call('PUT', `/api/admin/invoices/${i._id}`, { ...invoiceDoc, documentNumber: `NX-INV-${Y}-999`, clientName: 'Renamed' });
    eq([s.status, s.json.documentNumber, s.json.clientName], [200, i.documentNumber, 'Renamed'], 'invoice');
  });
  await test('deleting the newest document does not free its number', async () => {
    const q = (await newQuote()).json;
    await call('DELETE', `/api/admin/quotes/${q._id}`);
    const next = (await newQuote()).json.quoteNumber;
    eq(Number(next.split('-').pop()), Number(q.quoteNumber.split('-').pop()) + 1, 'next number');
  });
  await test('25 quotes and 25 invoices saved at once all get different, consecutive numbers', async () => {
    for (const [make, field] of [[newQuote, 'quoteNumber'], [newInvoice, 'documentNumber']]) {
      const res  = await Promise.all(Array.from({ length: 25 }, () => make()));
      ok(res.every(r => r.status === 201), `statuses: ${res.map(r => r.status)}`);
      const nums = res.map(r => Number(r.json[field].split('-').pop())).sort((a, b) => a - b);
      ok(nums.every((n, i) => i === 0 || n === nums[i - 1] + 1), `numbers: ${nums}`);
    }
  });
  await test('the unique indexes reject a repeated number', async () => {
    for (const [c, f, n] of [['quotes', 'quoteNumber', `NX-${Y}-146`], ['invoices', 'documentNumber', `NX-INV-${Y}-001`]]) {
      const code = await db.collection(c).insertOne({ [f]: n }).then(() => 0, e => e.code);
      eq(code, 11000, c);
    }
  });

  console.log('\nnumbering (recovery)');
  await test('no seed run yet: the counter starts from the highest saved number', async () => {
    await reset({ quotes: LIVE.quotes, invoices: [`NX-INV-${Y}-004`] });
    eq([(await newQuote()).json.quoteNumber, (await newInvoice()).json.documentNumber], [`NX-${Y}-147`, `NX-INV-${Y}-005`], 'numbers');
  });
  await test('no seed run yet, 10 at once: still no repeats', async () => {
    await reset({ quotes: LIVE.quotes });
    const res = await Promise.all(Array.from({ length: 10 }, () => newQuote()));
    eq(res.map(r => Number(r.json.quoteNumber.split('-').pop())).sort((a, b) => a - b), Array.from({ length: 10 }, (_, i) => 147 + i), 'numbers');
  });
  await test('counter behind a saved number: skips past it instead of failing', async () => {
    await reset({ quotes: [`NX-${Y}-147`, `NX-${Y}-150`], counters: [{ _id: `quote-${Y}`, seq: 146 }] });
    await db.collection('quotes').createIndex({ quoteNumber: 1 }, { unique: true });
    const r = await newQuote();
    eq([r.status, r.json?.quoteNumber], [201, `NX-${Y}-151`], 'quote');
  });
  await test('a year with nothing saved starts at 001 (last year does not count)', async () => {
    await reset({ quotes: [`NX-${Y - 1}-300`], invoices: [`NX-INV-${Y - 1}-300`], counters: [{ _id: `quote-${Y - 1}`, seq: 300 }, { _id: `invoice-${Y - 1}`, seq: 300 }] });
    eq([(await newQuote()).json.quoteNumber, (await newInvoice()).json.documentNumber], [`NX-${Y}-001`, `NX-INV-${Y}-001`], 'numbers');
  });
} finally {
  await stopServer();
  await mongo.close();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
