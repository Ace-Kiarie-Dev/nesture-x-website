'use client';

import { useState } from 'react';
import { ArrowLeft, ClipboardPaste, Plus, X } from 'lucide-react';
import { ClayButton } from '@/components/redesign';
import { Notice } from '@/components/admin/ui';
import { parseItems } from '@/lib/parseItems';
import type { QuoteLine } from '@/types/quote';

// "Paste items" for the quote / invoice editor: paste text, check and edit the rows,
// add the ticked ones. Parsing runs in the browser (lib/parseItems.ts).

interface Row {
  include:     boolean;
  description: string;
  qty:         string; // as typed, checked before adding
  unitPrice:   string; // '' = no price
  review:      string;
}

const qtyOk   = (v: string) => Number.isFinite(Number(v)) && Number(v) > 0;
const priceOk = (v: string) => v.trim() === '' || (Number.isFinite(Number(v)) && Number(v) >= 0);

export default function PasteItems({ onAdd }: { onAdd: (lines: Omit<QuoteLine, 'id'>[]) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null); // null until previewed
  const [error, setError] = useState('');

  function close() {
    setOpen(false);
    setText('');
    setRows(null);
    setError('');
  }

  function preview() {
    const items = parseItems(text);
    if (items.length === 0) { setError('No lines found in that text.'); return; }
    setError('');
    setRows(items.map(i => ({
      include:     i.include,
      description: i.description,
      qty:         String(i.qty),
      unitPrice:   i.unitPrice === null ? '' : String(i.unitPrice),
      review:      i.review,
    })));
  }

  function edit(index: number, change: Partial<Row>) {
    setRows(prev => prev && prev.map((r, i) => (i === index ? { ...r, ...change } : r)));
  }

  const chosen = rows?.filter(r => r.include) ?? [];
  const valid  = chosen.length > 0 && chosen.every(r => r.description.trim() && qtyOk(r.qty) && priceOk(r.unitPrice));

  function add() {
    if (!valid) return;
    onAdd(chosen.map(r => ({
      description: r.description.trim(),
      qty:         Number(r.qty),
      unitPrice:   r.unitPrice.trim() === '' ? null : Number(r.unitPrice),
    })));
    close();
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="nxad-add-line">
        <ClipboardPaste size={16} aria-hidden /> Paste items
      </button>
    );
  }

  return (
    <div className="nxad-paste" role="group" aria-label="Paste items">
      {rows === null ? (
        <>
          <label className="nxad-field">
            <span className="nxad-label">Paste a list, WhatsApp messages or spreadsheet rows</span>
            <textarea
              value={text}
              onChange={e => setText(e.target.value)}
              rows={6}
              autoFocus
              placeholder={'20 t-shirts\nBusiness cards - 500\nMugs: 12 @ 350'}
              className="nx-input nx-textarea nxad-input"
            />
          </label>
          {error && <Notice>{error}</Notice>}
          <div className="nxad-form-actions">
            <ClayButton variant="ghost" onClick={close} className="nxad-btn">
              <X size={16} aria-hidden /> Cancel
            </ClayButton>
            <ClayButton onClick={preview} disabled={!text.trim()} className="nxad-btn">
              Preview items
            </ClayButton>
          </div>
        </>
      ) : (
        <>
          <div className="nxad-table-wrap">
            <table className="nxad-table nxad-table--stack nxad-paste-table">
              <thead>
                <tr>
                  <th scope="col">Add</th>
                  <th scope="col">Description</th>
                  <th scope="col">Qty</th>
                  <th scope="col">Unit Price (KES)</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td className="is-full">
                      <label className="nxad-check">
                        <input
                          type="checkbox"
                          checked={r.include}
                          onChange={e => edit(i, { include: e.target.checked })}
                          aria-label={`Add row ${i + 1}`}
                        />
                      </label>
                    </td>
                    <td className="is-full" data-label="Description">
                      <input
                        value={r.description}
                        onChange={e => edit(i, { description: e.target.value })}
                        aria-label={`Row ${i + 1} description`}
                        aria-invalid={(r.include && !r.description.trim()) || undefined}
                        className="nx-input nxad-input"
                      />
                      {r.review && <p className="nxad-hint nxad-hint--warn">{r.review}</p>}
                    </td>
                    <td data-label="Qty">
                      <input
                        type="number"
                        min={1}
                        value={r.qty}
                        onChange={e => edit(i, { qty: e.target.value })}
                        aria-label={`Row ${i + 1} quantity`}
                        aria-invalid={(r.include && !qtyOk(r.qty)) || undefined}
                        className="nx-input nxad-input"
                      />
                    </td>
                    <td data-label="Unit Price (KES)">
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={r.unitPrice}
                        onChange={e => edit(i, { unitPrice: e.target.value })}
                        placeholder="No price"
                        aria-label={`Row ${i + 1} unit price (KES)`}
                        aria-invalid={(r.include && !priceOk(r.unitPrice)) || undefined}
                        className="nx-input nxad-input"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {chosen.length > 0 && !valid && (
            <p className="nxad-hint nxad-hint--warn" role="status">
              Every ticked row needs a description, a quantity above 0 and a price that is blank or 0 and up.
            </p>
          )}
          <div className="nxad-form-actions">
            <ClayButton variant="ghost" onClick={close} className="nxad-btn">
              <X size={16} aria-hidden /> Cancel
            </ClayButton>
            <ClayButton variant="ghost" onClick={() => setRows(null)} className="nxad-btn">
              <ArrowLeft size={16} aria-hidden /> Back to text
            </ClayButton>
            <ClayButton onClick={add} disabled={!valid} className="nxad-btn">
              <Plus size={16} aria-hidden /> Add to document ({chosen.length})
            </ClayButton>
          </div>
        </>
      )}
    </div>
  );
}
