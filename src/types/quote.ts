import type { ContactSnapshot } from './contact';

export interface QuoteLine {
  id:          string;
  description: string;
  qty:         number;
  unitPrice:   number | null; // null = no price entered yet, 0 = deliberately free
}

export type DiscountType = 'percent' | 'flat';

export interface Quote {
  quoteNumber:  string;
  date:         string;   // ISO date string YYYY-MM-DD
  expiryDate:   string;   // ISO date string YYYY-MM-DD
  // Client
  clientName:    string;
  clientCompany: string;
  clientEmail:   string;
  clientPhone:   string;
  // Items
  lines:         QuoteLine[];
  // Discount
  discountType:  DiscountType;
  discountValue: number;
  // Extra
  notes:         string;
  paymentTerms:  string;
  // Contact details copied from the chosen profile at save time (see types/contact.ts).
  // Absent on quotes saved before contact profiles existed — render via resolveContact().
  contact?:      ContactSnapshot;
}

// ── Computed helpers ──────────────────────────────────────────────────────────

export function subtotal(lines: QuoteLine[]): number {
  return lines.reduce((sum, l) => sum + (lineTotal(l) ?? 0), 0);
}

/** Line amount, or null while the line has no price. */
export function lineTotal(line: QuoteLine): number | null {
  return line.unitPrice == null ? null : line.qty * line.unitPrice;
}

/** 1-based positions of lines with no price entered. */
export function emptyPriceLines(lines: QuoteLine[]): number[] {
  return lines.flatMap((l, i) => (l.unitPrice == null ? [i + 1] : []));
}

/** 1-based positions of lines priced at exactly 0. */
export function zeroPriceLines(lines: QuoteLine[]): number[] {
  return lines.flatMap((l, i) => (l.unitPrice === 0 ? [i + 1] : []));
}

export function discountAmount(sub: number, type: DiscountType, value: number): number {
  if (!value) return 0;
  return type === 'percent' ? (sub * value) / 100 : value;
}

export function grandTotal(lines: QuoteLine[], type: DiscountType, value: number): number {
  const sub = subtotal(lines);
  return sub - discountAmount(sub, type, value);
}

export function fmt(n: number): string {
  return `KES ${n.toLocaleString('en-KE', { minimumFractionDigits: 0 })}`;
}

/** A bare number for the line tables; a dash while there is no price. */
export function fmtNumber(n: number | null): string {
  return n == null ? '—' : n.toLocaleString('en-KE');
}

export function fmtDate(iso: string): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-GB', {
    day:   '2-digit',
    month: 'short',
    year:  'numeric',
  });
}
