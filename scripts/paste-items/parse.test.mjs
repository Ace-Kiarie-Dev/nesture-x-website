// Tests for the Paste Items parser and the empty-price totals.
//
//   npm run test:paste-items      (Node's built-in runner, no dependencies)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseItems } from '../../src/lib/parseItems.ts';
import { subtotal, grandTotal, lineTotal, fmtNumber, emptyPriceLines, zeroPriceLines } from '../../src/types/quote.ts';

const one = text => {
  const items = parseItems(text);
  assert.equal(items.length, 1, `expected one row, got ${JSON.stringify(items)}`);
  return items[0];
};
const brief = text => parseItems(text).map(i => [i.description, i.qty, i.unitPrice, i.include]);

function item(text, description, qty, unitPrice = null) {
  test(JSON.stringify(text), () => {
    assert.deepEqual(one(text), { description, qty, unitPrice, include: true, review: '' });
  });
}
/** Unsure: quantity 1, full text kept, flagged. */
function unsure(text, description = text) {
  test(`unsure: ${JSON.stringify(text)}`, () => {
    const i = one(text);
    assert.deepEqual([i.description, i.qty, i.include], [description, 1, true]);
    assert.notEqual(i.review, '');
  });
}
function notItem(text, description = text) {
  test(`not an item: ${JSON.stringify(text)}`, () => {
    const i = one(text);
    assert.deepEqual([i.description, i.include], [description, false]);
  });
}

// ── Quantity patterns from the brief ────────────────────────────────────────
item('20 t-shirts', 't-shirts', 20);
item('t-shirts x20', 't-shirts', 20);
item('20x t-shirts', 't-shirts', 20);
item('Business cards - 500', 'Business cards', 500);
item('Mugs: 12', 'Mugs', 12);
item('Caps (15 pcs)', 'Caps', 15);

// Close variants
item('t-shirts x 20', 't-shirts', 20);
item('20 x t-shirts', 't-shirts', 20);
item('Flyers - 1,000', 'Flyers', 1000);
item('2000 flyers', 'flyers', 2000);
item('20 pcs of mugs', 'mugs', 20);
item('Caps 15 pcs', 'Caps', 15);
item('Logo design', 'Logo design', 1);
item('20 A5 flyers', 'A5 flyers', 20);
item('A5 flyers x100', 'A5 flyers', 100);
item('Thank you cards: 50', 'Thank you cards', 50);

// ── Sizes and specs stay in the description ─────────────────────────────────
unsure('A5 flyers');
unsure('2x3m banner');
unsure('300gsm cards');
unsure('iPhone 15 cover');
unsure('2 x 3m banner');
unsure('300 gsm cards');
unsure('Banner 2 x 3');
unsure('32 GB flash disk');
unsure('3 in 1 charger');
unsure('Vivo X20');
unsure('2026 calendars');
unsure('2 dozen mugs');
unsure('20 t-shirts and 10 caps');
unsure('20 t-shirts x 3');
unsure('1- Mugs');
unsure('Mugs: 0');
unsure('Two banners');
unsure('Mugs - KES 500');
unsure('I need 20 t-shirts');

// ── Lists ───────────────────────────────────────────────────────────────────
test('list numbering is not a quantity', () => {
  assert.deepEqual(brief('1. Mugs\n2) Caps\n3. 20 t-shirts\n4) Business cards - 500\n(5) Banner stand'), [
    ['Mugs', 1, null, true], ['Caps', 1, null, true], ['t-shirts', 20, null, true],
    ['Business cards', 500, null, true], ['Banner stand', 1, null, true],
  ]);
  assert.ok(parseItems('1. Mugs\n2) Caps').every(i => i.review === ''));
});
test('bullets', () => {
  assert.deepEqual(brief('- 20 t-shirts\n• Mugs: 12\n* Caps x5\n– Logo design\n✅ 3 banners\n*10 pens*'), [
    ['t-shirts', 20, null, true], ['Mugs', 12, null, true], ['Caps', 5, null, true],
    ['Logo design', 1, null, true], ['banners', 3, null, true], ['pens', 10, null, true],
  ]);
});
test('blank lines and Windows line endings', () => {
  assert.deepEqual(brief('20 t-shirts\r\n\r\n  \r\nMugs: 12\r\n'), [['t-shirts', 20, null, true], ['Mugs', 12, null, true]]);
});
test('empty paste', () => assert.deepEqual(parseItems(' \n \n'), []));

// ── "@ 500" prices ──────────────────────────────────────────────────────────
item('20 t-shirts @ 500', 't-shirts', 20, 500);
item('Mugs x12 @350', 'Mugs', 12, 350);
item('Business cards - 500 @ KES 1,250.50', 'Business cards', 500, 1250.5);
item('10 caps @ 300/= each', 'caps', 10, 300);
item('20 t-shirts @ 500 = 10,000', 't-shirts', 20, 500);
item('Website @ 45k', 'Website', 1, 45000);
item('Delivery @ 0', 'Delivery', 1, 0);
test('a spec with a clear price keeps the price and is flagged for quantity', () => {
  assert.deepEqual(one('A5 flyers @ 20'), { description: 'A5 flyers', qty: 1, unitPrice: 20, include: true, review: 'Check the quantity' });
});
for (const text of ['Photoshoot @ 5pm', 'Setup @ 10:30', 'Meeting @ 12/3', 'Pens @ 5 and caps @ 7', 'Mugs @ 1,50']) {
  test(`unclear price left blank and flagged: ${text}`, () => {
    const i = one(text);
    assert.equal(i.unitPrice, null);
    assert.match(i.review, /Check the price/);
  });
}

// ── WhatsApp ────────────────────────────────────────────────────────────────
test('WhatsApp Web / desktop copy', () => {
  assert.deepEqual(brief('[14:05, 12/03/2026] Mary W: Hi Peter\n[14:06, 12/03/2026] Mary W: 20 t-shirts\n[14:06, 12/03/2026] +254 712 345 678: Mugs: 12'), [
    ['Hi Peter', 1, null, false], ['t-shirts', 20, null, true], ['Mugs', 12, null, true],
  ]);
});
test('iPhone export with hidden marks and 12 hour time', () => {
  assert.deepEqual(brief('‎[12/03/2026, 2:05:33 PM] ~ Mary: Business cards - 500'), [['Business cards', 500, null, true]]);
});
test('Android export, multi line message, system notices', () => {
  assert.deepEqual(brief('12/03/2026, 14:04 - Messages and calls are end-to-end encrypted.\n12/03/2026, 14:05 - Mary: Please quote:\n- Caps (15 pcs)\nt-shirts x20 @ 500\n12/03/2026, 14:07 - Mary: <Media omitted>\n12/03/26, 2:08 pm - Mary: Thanks'), [
    ['Messages and calls are end-to-end encrypted.', 1, null, false], ['Please quote:', 1, null, false],
    ['Caps', 15, null, true], ['t-shirts', 20, 500, true], ['<Media omitted>', 1, null, false], ['Thanks', 1, null, false],
  ]);
});

// ── Not items: shown, unticked ──────────────────────────────────────────────
notItem('Hello Peter');
notItem('Good morning, hope you are well');
notItem('Habari yako');
notItem('Please send me a quote for these');
notItem('Kind regards');
notItem('Can you deliver?');
notItem('Items needed:');
notItem('Total: 15,000');
notItem('Call me on 0712 345 678 please'.replace('Call me', 'Please call me'));
notItem('https://example.com/design');
notItem('--------', '--------');

// ── Excel and Google Sheets ─────────────────────────────────────────────────
test('header row is skipped; labelled quantity and price columns are used', () => {
  assert.deepEqual(brief('Item\tQty\tUnit Price (KES)\tTotal\nT-shirts\t20\t500\t10,000\nBusiness cards\t500\t"1,250.50"\t625,250\nA5 flyers\t100\t\t'), [
    ['T-shirts', 20, 500, true], ['Business cards', 500, 1250.5, true], ['A5 flyers', 100, null, true],
  ]);
});
test('any column order, row numbers, and a total row left unticked', () => {
  assert.deepEqual(brief('No.\tQuantity\tDescription\tRate\n1\t12\tMugs\t350\n2\t15 pcs\tCaps\tKES 300\n\t\tTotal\t8,700'), [
    ['Mugs', 12, 350, true], ['Caps', 15, 300, true], ['Total 8,700', 1, null, false],
  ]);
});
test('amount and total columns are not unit prices', () => {
  assert.deepEqual(brief('Description\tQty\tAmount\nMugs\t12\t4200'), [['Mugs', 12, null, true]]);
});
test('a size in a labelled description column stays there', () => {
  assert.deepEqual(brief('Item\tQty\n2x3m banner\t4\niPhone 15 cover\t30'), [['2x3m banner', 4, null, true], ['iPhone 15 cover', 30, null, true]]);
});
test('blank or odd quantities are flagged as 1', () => {
  const items = parseItems('Item\tQty\tPrice\nMugs\t\t350\nCaps\tmany\tTBC');
  assert.deepEqual(items.map(i => [i.qty, i.unitPrice, i.review]), [[1, 350, 'Check the quantity'], [1, null, 'Check the quantity. Check the price']]);
});
test('no header: text and one number is a quantity, prices are never guessed', () => {
  assert.deepEqual(parseItems('Mugs\t12\nCaps\t15').map(i => [i.description, i.qty, i.unitPrice, i.review]), [['Mugs', 12, null, ''], ['Caps', 15, null, '']]);
  const [row] = parseItems('Mugs\t12\t350');
  assert.deepEqual([row.description, row.qty, row.unitPrice, row.review], ['Mugs 12 350', 1, null, 'Check the quantity']);
});
test('no header, numbered rows: 1, 2, 3 is not a quantity', () => {
  assert.deepEqual(parseItems('1\tMugs\t12\n2\tCaps\t15').map(i => [i.description, i.qty]), [['Mugs', 12], ['Caps', 15]]);
});
test('Excel cell with a line break inside quotes stays one row', () => {
  assert.deepEqual(brief('Item\tQty\n"T-shirts\nblack"\t20'), [['T-shirts black', 20, null, true]]);
});

// ── Totals with empty prices, and documents saved before this change ────────
test('empty prices count as nothing; saved number prices total exactly as before', () => {
  const old = [{ id: '1', description: 'A', qty: 2, unitPrice: 500 }, { id: '2', description: 'Free', qty: 1, unitPrice: 0 }, { id: '3', description: 'C', qty: 3, unitPrice: 99.5 }];
  assert.equal(subtotal(old), old.reduce((s, l) => s + l.qty * l.unitPrice, 0));
  assert.equal(grandTotal(old, 'percent', 10), 1298.5 - 129.85);
  assert.equal(grandTotal(old, 'flat', 200), 1098.5);
  assert.deepEqual([emptyPriceLines(old), zeroPriceLines(old)], [[], [2]]);

  const mixed = [...old, { id: '4', description: 'D', qty: 5, unitPrice: null }];
  assert.equal(subtotal(mixed), subtotal(old));
  assert.deepEqual([lineTotal(mixed[3]), lineTotal(mixed[1]), lineTotal(mixed[0])], [null, 0, 1000]);
  assert.deepEqual([fmtNumber(null), fmtNumber(0), fmtNumber(1500)], ['—', '0', '1,500']);
  assert.deepEqual([emptyPriceLines(mixed), zeroPriceLines(mixed)], [[4], [2]]);
  assert.equal(grandTotal([{ id: '1', description: 'A', qty: 1, unitPrice: null }], 'percent', 0), 0);
});
