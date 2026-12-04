// Derives severity_hint and urgency from the cleaned report.
const LEVELS = ['low', 'medium', 'high'];

// Payment, checkout and wide-outage wording raises severity one level.
const HIGH_IMPACT =
  /\b(?:pay(?:ment|ments|ing)?|checkout|check\s?out|charged|card|refunds?|orders?\s+(?:fail\w*|stuck|not\s+\w+)|(?:cannot|can't|can not|unable to)\s+(?:buy|pay|order|check\s?out)|outage|site\s+is\s+down|all\s+customers|everyone)\b/i;

function parseCount(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.round(value));
  const match = String(value ?? '').match(/\d[\d,]*/);
  return match ? Number(match[0].replace(/,/g, '')) : null;
}

function parseMinutes(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, value);
  const text = String(value ?? '').toLowerCase();
  const hours = text.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/);
  const minutes = text.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/);
  if (hours || minutes) {
    return (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0);
  }
  const plain = text.match(/\d+(?:\.\d+)?/);
  return plain ? Number(plain[0]) : null;
}

function run(input) {
  const notes = [];
  const parsedUsers = parseCount(input.users_affected);
  const parsedMinutes = parseMinutes(input.minutes_since_start);
  if (parsedUsers === null) notes.push('Customers affected was not a number, so it was treated as 0.');
  if (parsedMinutes === null) notes.push('Minutes since start was not a number, so it was treated as 0.');
  const users = parsedUsers ?? 0;
  const minutes = parsedMinutes ?? 0;

  // 100+ customers is high, 10+ is medium, fewer is low.
  let level = users >= 100 ? 2 : users >= 10 ? 1 : 0;
  const text = `${input.error_summary ?? ''} ${input.specific_error ?? ''}`;
  if (level < 2 && HIGH_IMPACT.test(text)) {
    level += 1;
    notes.push('Severity raised one level: the report mentions payments, checkout or a wide outage.');
  }

  // Under 15 minutes is new, under an hour is ongoing, an hour or more is prolonged.
  const urgency = minutes < 15 ? 'new' : minutes < 60 ? 'ongoing' : 'prolonged';

  return {
    ...input,
    users_affected: users,
    minutes_since_start: minutes,
    severity_hint: LEVELS[level],
    urgency,
    enrichment_notes: notes,
  };
}
