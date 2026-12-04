// Checks that the first action fits the severity and the tone fits the urgency.
const ESCALATION_VERB = /\b(?:contact|call|phone|page|notify|alert|escalate|message|ping|post|raise|inform)\b/i;
const OVER_REACTION = /\b(?:emergency|immediately|right now|urgent(?:ly)?|page everyone|all hands)\b/i;

function allowedTones(severity, urgency) {
  if (urgency === 'prolonged') return ['urgent'];
  if (urgency === 'ongoing') return ['firm', 'urgent'];
  return severity === 'high' ? ['firm', 'urgent'] : ['calm', 'firm'];
}

function run({ parsed, severity, urgency }) {
  const notes = [];
  const action = String(parsed.first_action ?? '');

  if (severity === 'high' || severity === 'medium') {
    if (!ESCALATION_VERB.test(action)) {
      notes.push(`The first action does not contact or notify anyone, which is too weak for ${severity} severity.`);
    }
  } else if (OVER_REACTION.test(action)) {
    notes.push('The first action sounds like an emergency response, which is too strong for low severity.');
  }

  const tone = String(parsed.tone ?? '').toLowerCase();
  const allowed = allowedTones(severity, urgency);
  if (!allowed.includes(tone)) {
    notes.push(`The tone "${parsed.tone}" does not match ${urgency} urgency; expected ${allowed.join(' or ')}.`);
  }

  return { passed: notes.length === 0, notes };
}
