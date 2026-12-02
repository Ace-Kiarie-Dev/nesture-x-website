// Turns pasted text (typed lists, WhatsApp copies, Excel / Google Sheets rows) into
// line items for the quote and invoice editor. Pure and dependency free: it runs in
// the browser and is tested by scripts/paste-items/parse.test.mjs.
//
// Rule of thumb: never guess. If a quantity isn't clear it stays 1, the whole text
// stays in the description and the row is flagged. Nothing is dropped except blank
// lines and a spreadsheet's header row.

export interface ParsedItem {
  description: string;
  qty:         number;
  unitPrice:   number | null; // null: no clear price in the text
  include:     boolean;       // false: shown unticked (greeting, total, ...)
  review:      string;        // why the row needs a look, '' when it is clear
}

const CHECK_QTY   = 'Check the quantity';
const CHECK_PRICE = 'Check the price';
const NOT_ITEM    = 'Does not look like an item';

// ── Numbers ───────────────────────────────────────────────────────────────────

const INT  = String.raw`(\d{1,3}(?:,\d{3})+|\d{1,6})`;
const UNIT = String.raw`(?:pcs?|pieces?|units?|copies|nos)\.?`;

function toInt(s: string): number {
  return Number(s.replace(/,/g, ''));
}

/** "1,500", "KES 1,500.00", "500/=", "1.5k" → number; anything else → null. */
function parseMoney(raw: string): number | null {
  const s = raw.trim()
    .replace(/^(?:kes|kshs?|shs?)\.?\s*/i, '')
    .replace(/\s*(?:\/[=-]|kes|kshs?|bob)\.?$/i, '')
    .trim();
  const m = /^(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(k)?$/i.exec(s);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return m[2] ? Math.round(n * 100000) / 100 : n;
}

// ── Cleaning one line ─────────────────────────────────────────────────────────

function normalise(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[​-‏‪-‮⁠-⁩﻿]/g, '')
    .replace(/[  ]/g, ' ');
}

const DATE = String.raw`\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}`;
const TIME = String.raw`\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s?[ap]\.?\s?m\.?)?`;
const WA_BRACKET = new RegExp(String.raw`^\[\s*(?:${DATE},?\s+${TIME}|${TIME},?\s+${DATE})\s*\]\s*`, 'i');
const WA_DASH    = new RegExp(String.raw`^${DATE},?\s+${TIME}\s+[-–—]\s+`, 'i');

/** Removes a WhatsApp timestamp and sender. `system` marks a notice with no sender. */
function stripWhatsApp(line: string): { text: string; system: boolean } {
  const bracket = WA_BRACKET.exec(line);
  const dash    = bracket ? null : WA_DASH.exec(line);
  const prefix  = bracket ?? dash;
  if (!prefix) return { text: line, system: false };
  const rest   = line.slice(prefix[0].length);
  const sender = /^[^:]{1,60}:(?:\s+|$)/.exec(rest);
  if (sender) return { text: rest.slice(sender[0].length), system: false };
  return { text: rest, system: !!dash };
}

/** Removes bullets, checkboxes, list numbering and paired WhatsApp bold/italic marks. */
function stripListMarks(line: string): string {
  let s = line.trim().replace(/\s*<This message was edited>$/i, '');
  s = s.replace(/^>+\s*/, '');
  s = s.replace(/^[•·▪◦●○‣➤►✓✔☑✅→]️?\s*/u, '').replace(/^\*\s+/, '').replace(/^[-–—]+\s*(?=\S)/, '');
  s = s.replace(/^\[[ xX]?\]\s*/, '');
  s = s.replace(/^([*_~])(\S.*\S|\S)\1$/, '$2');
  s = s.replace(/^\d️?⃣\s*/u, '');          // keycap emoji
  s = s.replace(/^\(\d{1,3}\)\s*|^\d{1,3}\s?[.)](?!\d)\s*|^[a-z]\)\s+/i, '');
  s = s.replace(/^([*_~])(\S.*\S|\S)\1$/, '$2');
  return s.trim();
}

// ── Lines that are not items ──────────────────────────────────────────────────

const GREETING = /^(?:hi|hey|hello|hallo|good\s+(?:morning|afternoon|evening|day)|morning|greetings|habari|sasa|niaje|mambo|jambo|dear|salaam|thanks|thank\s+you|thanx|asante|(?:kind|best|warm)\s+regards|regards|sawa|ok|okay|noted|welcome|karibu|cheers)\b(?!\s+(?:cards?|notes?|tags?|stickers?|banners?|signs?|gifts?|packs?|letters?|mugs?|kitty)\b)/i;
const REQUEST  = /^(?:please|kindly|can\s+(?:you|i|we)|could\s+you|(?:i|we)\s+(?:need|want|would\s+like)|(?:i|we)['’]d\s+like|need|send\s+me|here\s+(?:is|are)|here['’]s|below\s+(?:is|are)|find\s+(?:below|attached)|the\s+following|let\s+me\s+know|how\s+much|quote\s+me|as\s+discussed)\b/i;
const CHAT     = /^(?:<?media omitted>?|(?:image|video|audio|sticker|document|gif) omitted|this message was deleted|you deleted this message|missed (?:voice|video) call|null)\.?$/i;
const SUMMARY  = /^(?:sub[\s-]?total|grand\s+total|total(?:\s+(?:due|amount|cost|price))?|vat|discount|balance(?:\s+due)?|amount\s+due|deposit|budget|paybill|till(?:\s+(?:no|number))?|account(?:\s+(?:no|number))?|tel|phone|date|deadline)\b\.?\s*(?:[:=-]\s*)?(?:kes|kshs?)?\.?\s*[\d.,/=%-]*\s*$/i;
const HEADING  = /^[^\d]*:$/;
const PHONE    = /(?:\+?254|\b0)[\s-]?[17]\d{2}[\s-]?\d{3}[\s-]?\d{3}\b/;
const URL_ONLY = /^(?:https?:\/\/|www\.)\S+$/i;
const HAS_WORD = /\p{L}/u;

// ── Quantities ────────────────────────────────────────────────────────────────

// After a number these make it a size or spec ("300 gsm cards"), not a count.
const MEASURE = /^(?:gsm|grams?|g|kgs?|mm|cm|m|mtrs?|met(?:re|er)s?|ft|feet|foot|in|inch(?:es)?|oz|ml|l|lit(?:re|er)s?|gb|tb|mb|mbps|w|watts?|v|volts?|mah|px|dpi|mp|hrs?|hours?|mins?|minutes?|days?|weeks?|months?|years?|yrs?|pages?|ply|dozens?|sqm|sq|sqft|x|by|colou?rs?|seaters?|percent|k)\b/i;
// A bare number or measure right before "x 3" or "- 3" reads as a size or range.
const ENDS_IN_NUMBER = /(?:^|\s)\d+(?:\.\d+)?\s*(?:mm|cm|m|ft|in|inch|"|')?$/i;
const NUMBER_WORD    = /^(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|(?:a|half\s+a)\s+dozen|dozen)\b/i;
const SECOND_ITEM    = new RegExp(String.raw`(?:,|;|\+|&|\band\b)\s*${INT}\s*(?:[x×]\s+)?\p{L}{2,}`, 'iu');

interface Found { qty: number; description: string }

const TRAILING: { re: RegExp; guardNumber: boolean }[] = [
  // Caps (15 pcs) · Caps (x15) · Caps (qty: 15)
  { re: new RegExp(String.raw`^(.+?)\s*\(\s*${INT}\s*${UNIT}\s*\)$`, 'i'),                          guardNumber: false },
  { re: new RegExp(String.raw`^(.+?)\s*\(\s*(?:[x×]|qty|quantity)\s*[:=]?\s*${INT}\s*\)$`, 'i'),    guardNumber: false },
  // t-shirts x20 · t-shirts x 20 · t-shirts X 20 (but not "Vivo X20")
  { re: new RegExp(String.raw`^(.+?)\s+(?:[x×]\s*|X\s+)${INT}(?:\s*${UNIT})?$`),                    guardNumber: true },
  // Business cards - 500
  { re: new RegExp(String.raw`^(.+?)(?:\s+[-–—]\s*|[-–—]\s+)${INT}(?:\s*${UNIT})?$`, 'i'),          guardNumber: true },
  // Mugs: 12 · Mugs = 12
  { re: new RegExp(String.raw`^(.+?)\s*[:=]\s*${INT}(?:\s*${UNIT})?$`, 'i'),                        guardNumber: true },
  // Caps, qty 15 · Caps 15 pcs
  { re: new RegExp(String.raw`^(.+?)[\s,]+(?:qty|quantity)\s*[:=.]?\s*${INT}$`, 'i'),               guardNumber: false },
  { re: new RegExp(String.raw`^(.+?)\s+${INT}\s*${UNIT}$`, 'i'),                                    guardNumber: false },
];

// 20x t-shirts · 20 x t-shirts, then 20 t-shirts · 20 pcs of t-shirts
const LEADING_X = new RegExp(String.raw`^${INT}\s*[x×]\s+(.+)$`, 'i');
const LEADING   = new RegExp(String.raw`^${INT}\s+(?:${UNIT}\s+(?:of\s+)?)?(.+)$`, 'i');

function findTrailing(s: string): Found | null {
  for (const { re, guardNumber } of TRAILING) {
    const m = re.exec(s);
    if (!m) continue;
    const description = m[1].trim();
    if (guardNumber && ENDS_IN_NUMBER.test(description)) return null;
    return { qty: toInt(m[2]), description };
  }
  return null;
}

function findLeading(s: string): Found | null {
  const m = LEADING_X.exec(s) ?? LEADING.exec(s);
  if (!m) return null;
  const qty         = toInt(m[1]);
  const description = m[2].trim();
  if (!/^\p{L}/u.test(description) || MEASURE.test(description)) return null;
  if (qty >= 2020 && qty <= 2039 && !m[1].includes(',')) return null; // "2026 calendars"
  return { qty, description };
}

function findQty(s: string): Found | null {
  if (SECOND_ITEM.test(s)) return null;
  const trailing = findTrailing(s);
  const leading  = findLeading(s);
  if (trailing && leading) return null; // two counts on one line
  const found = trailing ?? leading;
  if (!found) return null;
  const description = found.description.replace(/[\s,;:–—-]+$/, '');
  if (found.qty < 1 || !HAS_WORD.test(description)) return null;
  return { qty: found.qty, description };
}

// ── "@ 500" prices ────────────────────────────────────────────────────────────

const AT_PRICE = /\s*@\s*((?:(?:kes|kshs?|shs?)\.?\s*)?\d[\d,]*(?:\.\d{1,2})?k?)(?![\d\p{L}:%.]|\/\d|\s*[ap]\.?m\b)(?:\s*(?:\/[=-]|kes\b|kshs?\b|bob\b))?(?:\s*(?:each|per\s+(?:pc|piece|unit|item)|\/\s?(?:pc|piece|unit))\b)?(?:\s*=\s*(?:kes|kshs?)?\.?\s*[\d,.]+(?:\/[=-])?)?/iu;

function takeAtPrice(s: string): { text: string; unitPrice: number | null; unclear: boolean } {
  if (!s.includes('@')) return { text: s, unitPrice: null, unclear: false };
  const m = AT_PRICE.exec(s);
  const price = m ? parseMoney(m[1]) : null;
  const text  = m ? `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').replace(/[\s,;]+$/, '').trim() : s;
  if (price === null || s.split('@').length > 2 || !HAS_WORD.test(text)) return { text: s, unitPrice: null, unclear: true };
  return { text, unitPrice: price, unclear: false };
}

// ── One plain line ────────────────────────────────────────────────────────────

function skipped(description: string): ParsedItem {
  return { description, qty: 1, unitPrice: null, include: false, review: NOT_ITEM };
}

function parseLine(rawLine: string): ParsedItem | null {
  const { text: message, system } = stripWhatsApp(rawLine.trim());
  if (!HAS_WORD.test(message)) return message.trim() ? skipped(message.trim()) : null;
  const line = stripListMarks(message);

  if (system || CHAT.test(line) || SUMMARY.test(line) || HEADING.test(line) || URL_ONLY.test(line)) {
    return skipped(line);
  }

  const priced = takeAtPrice(line);
  const found  = findQty(priced.text);
  const chatty = GREETING.test(line) || REQUEST.test(line);

  if (chatty && !found) {
    // "I need 20 t-shirts": probably an item, but too loose to split.
    if (!/\d/.test(line) || PHONE.test(line)) return skipped(line);
    return { description: line, qty: 1, unitPrice: null, include: true, review: CHECK_QTY };
  }
  if (!found && line.endsWith('?')) return skipped(line);

  const reviews: string[] = [];
  if (found ? chatty : /\d/.test(priced.text) || NUMBER_WORD.test(line)) reviews.push(CHECK_QTY);
  if (priced.unclear) reviews.push(CHECK_PRICE);
  return {
    description: found?.description ?? priced.text,
    qty:         found?.qty ?? 1,
    unitPrice:   priced.unitPrice,
    include:     true,
    review:      reviews.join('. '),
  };
}

// ── Spreadsheet rows (tab separated) ──────────────────────────────────────────

/** Splits tab separated text into rows of cells, honouring Excel's quoted cells. */
function splitRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let pos = 0;
  while (pos <= text.length) {
    const quoted = /^"((?:[^"]|"")*)"(?=\t|\n|$)/.exec(text.slice(pos));
    let cell: string;
    if (quoted) {
      cell = quoted[1].replace(/""/g, '"');
      pos += quoted[0].length;
    } else {
      const end = text.slice(pos).search(/[\t\n]/);
      cell = end < 0 ? text.slice(pos) : text.slice(pos, pos + end);
      pos += cell.length;
    }
    row.push(cell.replace(/\s+/g, ' ').trim());
    if (text[pos] !== '\t') { rows.push(row); row = []; }
    pos += 1;
  }
  return rows;
}

type Column = 'description' | 'qty' | 'unitPrice' | 'price' | 'ignored';

function headerColumn(cell: string): Column | null {
  const h = cell.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\b(?:kes|kshs?|in)\b/g, ' ').replace(/[^a-z#@/]+/g, ' ').trim();
  if (/^(?:item|items|item name|item description|description|product|products|product name|service|services|particulars|details|name)$/.test(h)) return 'description';
  if (/^(?:qty|quantity|quantities|pcs|pieces|units|no of (?:pcs|pieces|units|items)|count)$/.test(h)) return 'qty';
  if (/^(?:unit price|price each|price per (?:unit|piece|pc|item)|price\/unit|unit rate|unit cost|rate|@)$/.test(h)) return 'unitPrice';
  if (/^price$/.test(h)) return 'price';
  if (/^(?:#|no|s\/n|sn|item no|total|total price|total cost|line total|amount|cost|unit)$/.test(h)) return 'ignored';
  return null;
}

/** Column types when `row` is a header: it names the description and a quantity or price. */
function readHeader(row: string[]): (Column | null)[] | null {
  const cols = row.map(headerColumn);
  const has  = (c: Column) => cols.includes(c);
  const named = has('description') && (has('qty') || has('unitPrice') || has('price') || has('ignored'));
  return named && row.every(c => !/^\d/.test(c)) ? cols : null;
}

const COUNT_CELL = new RegExp(String.raw`^${INT}(?:\s*${UNIT})?$`, 'i');

function parseHeaderRow(row: string[], cols: (Column | null)[]): ParsedItem {
  const at    = (c: Column) => { const i = cols.indexOf(c); return i < 0 ? undefined : row[i] ?? ''; };
  const full  = row.filter(Boolean).join(' ');
  const description = at('description') ?? '';
  if (!HAS_WORD.test(description) || SUMMARY.test(description)) return skipped(full);

  const reviews: string[] = [];
  const qtyCell = at('qty');
  const qtyNum  = qtyCell === undefined ? null : COUNT_CELL.exec(qtyCell.replace(/\.0+$/, ''));
  const qty     = qtyNum ? toInt(qtyNum[1]) : 0;
  if (qty < 1) reviews.push(CHECK_QTY);

  const priceCell = cols.includes('unitPrice') ? at('unitPrice') : at('price');
  const unitPrice = priceCell ? parseMoney(priceCell) : null;
  if (priceCell && unitPrice === null) reviews.push(CHECK_PRICE);

  return { description, qty: qty >= 1 ? qty : 1, unitPrice, include: true, review: reviews.join('. ') };
}

/** A row with no header: only an obvious "text + one count" is split. */
function parseBareRow(row: string[], numbered: boolean): ParsedItem | null {
  const all   = row.filter(Boolean);
  const cells = numbered ? all.slice(1) : all;
  if (cells.length < 2) {
    const item = parseLine(cells[0] ?? '');
    // "1 <tab> Mugs": the 1, 2, 3 column might have been quantities.
    if (item && numbered && item.include) return { ...item, review: item.review || CHECK_QTY };
    return item;
  }
  const full    = cells.join(' ');
  const texts   = cells.filter(c => HAS_WORD.test(c) && !COUNT_CELL.test(c));
  const numbers = cells.filter(c => COUNT_CELL.test(c));
  if (texts.length === 0 || SUMMARY.test(texts[0]) || SUMMARY.test(full)) return skipped(full);
  if (texts.length === 1 && cells.length === 2 && numbers.length === 1) {
    const qty = toInt(COUNT_CELL.exec(numbers[0])![1]);
    if (qty >= 1) return { description: texts[0], qty, unitPrice: null, include: true, review: '' };
  }
  return { description: full, qty: 1, unitPrice: null, include: true, review: CHECK_QTY };
}

function parseRows(text: string): ParsedItem[] {
  const rows  = splitRows(text).filter(r => r.some(Boolean));
  const wide  = rows.filter(r => r.filter(Boolean).length > 1 && !readHeader(r));
  // A first column running 1, 2, 3 is row numbering, not quantities.
  const numbered = wide.length > 1 && wide.every((r, i) => r.filter(Boolean)[0] === String(i + 1));

  const items: ParsedItem[] = [];
  let cols: (Column | null)[] | null = null;
  for (const row of rows) {
    const header = readHeader(row);
    if (header) { cols = header; continue; }
    const isWide = row.filter(Boolean).length > 1;
    const item = !isWide ? parseLine(row.find(Boolean) ?? '')
      : cols ? parseHeaderRow(row, cols)
      : parseBareRow(row, numbered);
    if (item) items.push(item);
  }
  return items;
}

// ── Entry point ───────────────────────────────────────────────────────────────

export function parseItems(text: string): ParsedItem[] {
  const clean = normalise(text);
  if (clean.includes('\t')) return parseRows(clean.replace(/\n+$/, ''));
  return clean.split('\n').map(parseLine).filter((i): i is ParsedItem => i !== null);
}
