// Calendar dates are held as UTC midnights so adding days never crosses a DST change.

// The Monday the next post covers: today if it is Monday in the given timezone, otherwise the coming Monday.
export function weekStart(timezone, now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const monday = new Date(today + 'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() + (8 - monday.getUTCDay()) % 7);
  return monday;
}

// ['Monday 11/23', ..., 'Sunday 11/29']
export function dayHeadings(monday) {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', weekday: 'long', month: 'numeric', day: 'numeric',
  });
  return Array.from({ length: 7 }, (_, offset) => {
    const day = new Date(monday);
    day.setUTCDate(day.getUTCDate() + offset);
    return format.format(day).replace(',', '');
  });
}
