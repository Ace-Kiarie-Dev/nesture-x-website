// Calendar dates in Africa/Nairobi, whatever timezone the server or browser runs in.

const FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Nairobi',
  year:     'numeric',
  month:    '2-digit',
  day:      '2-digit',
});

/** The Nairobi calendar date as YYYY-MM-DD. */
export function nairobiDate(at: Date = new Date()): string {
  const parts = FORMAT.formatToParts(at);
  const get   = (type: 'year' | 'month' | 'day') => parts.find(p => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** The Nairobi calendar year, used for document numbering. */
export function nairobiYear(at: Date = new Date()): number {
  return Number(nairobiDate(at).slice(0, 4));
}
