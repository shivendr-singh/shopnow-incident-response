// Masks emails, phone numbers and long number or token-like strings before the agent sees the text.
function maskText(text) {
  if (typeof text !== 'string' || !text) return '';
  let out = text;
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]');
  // Known key prefixes, then any 20+ character string that mixes letters and digits.
  out = out.replace(/\b(?:sk|gsk|pk|rk|ghp|gho|xox[abps]|AKIA|ASIA)[-_]?[A-Za-z0-9_-]{8,}\b/g, '[TOKEN]');
  out = out.replace(/\b(?=[A-Za-z0-9_-]{20,}\b)(?=[A-Za-z_-]*\d)(?=[0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}\b/g, '[TOKEN]');
  // Digit runs: 13+ digits look like a card, 10-12 like a phone number, 9 plain digits like an account number.
  out = out.replace(/(?:\+|\()?\d[\d\s().-]{7,}\d/g, (match) => {
    const digits = match.replace(/\D/g, '').length;
    if (digits >= 13) return '[NUMBER]';
    if (digits >= 10) return '[PHONE]';
    if (digits >= 9 && !/[\s().-]/.test(match)) return '[NUMBER]';
    return match;
  });
  return out;
}

function countMasks(text) {
  return (String(text ?? '').match(/\[(?:EMAIL|PHONE|NUMBER|TOKEN)\]/g) || []).length;
}

function run(input) {
  const summary = maskText(input.error_summary);
  const specific = maskText(input.specific_error);
  const before = countMasks(input.error_summary) + countMasks(input.specific_error);
  const after = countMasks(summary) + countMasks(specific);
  return {
    ...input,
    error_summary: summary,
    specific_error: specific,
    redactions_applied: after - before,
  };
}
