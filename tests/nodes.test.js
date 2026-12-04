const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function load(name) {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'nodes', `${name}.js`), 'utf8');
  return new Function(`${code}\nreturn run;`)();
}

const redact = load('redact');
const enrich = load('enrich');
const preparePrompt = load('prepare_prompt');
const checkOutput = load('check_output');
const validateDecision = load('validate_decision');
const finalSummary = load('final_summary');
const manualMessage = load('manual_message');

const teams = [
  { team: 'Payments backend', on_call_contact: 'payments-oncall@shopnow.example', escalation_channel: '#payments-oncall' },
  { team: 'Catalog and search', on_call_contact: 'catalog-oncall@shopnow.example', escalation_channel: '#catalog-search' },
];
const history = [
  { incident_id: 'INC-101', resolving_team: 'Payments backend', root_cause: 'Payment configuration', resolution: 'Rolled back' },
  { incident_id: 'INC-087', resolving_team: 'Payments backend', root_cause: 'Duplicate requests', resolution: 'Fixed' },
];

const goodAnswer = {
  primary_team: 'Payments backend',
  on_call_contact: 'payments-oncall@shopnow.example',
  escalation_channel: '#payments-oncall',
  matched_incident_id: 'INC-101',
  first_action: 'Contact the Payments backend on-call now and share the error text.',
  tone: 'urgent',
  reasoning: 'Matches INC-101.',
};

const check = (answer, extra = {}) =>
  checkOutput({
    agentText: typeof answer === 'string' ? answer : JSON.stringify(answer),
    teams,
    history,
    severity: 'high',
    retryCount: 0,
    ...extra,
  });

// --- redaction ---

test('masks emails', () => {
  assert.equal(redact({ error_summary: 'Mail jo.doe@mail.com said it failed', specific_error: '' }).error_summary, 'Mail [EMAIL] said it failed');
});

test('masks phone numbers in several formats', () => {
  for (const phone of ['+1 415 555 0132', '9876543210', '(415) 555-0132', '+91 98765 43210']) {
    assert.equal(redact({ error_summary: `Call ${phone} please`, specific_error: '' }).error_summary, 'Call [PHONE] please', phone);
  }
});

test('masks card-length numbers', () => {
  assert.equal(redact({ error_summary: 'Card 4111 1111 1111 1111 declined', specific_error: '' }).error_summary, 'Card [NUMBER] declined');
  assert.equal(redact({ error_summary: 'Card 4111111111111111 declined', specific_error: '' }).error_summary, 'Card [NUMBER] declined');
});

test('masks access keys and token-like strings', () => {
  const masked = redact({
    error_summary: 'Key sk_live_abc123def456ghi789 and AKIAIOSFODNN7EXAMPLE and a1b2c3d4e5f6g7h8i9j0k1l2 leaked',
    specific_error: '',
  }).error_summary;
  assert.equal(masked, 'Key [TOKEN] and [TOKEN] and [TOKEN] leaked');
});

test('leaves ordinary numbers and words alone', () => {
  const text = 'Error 500 at 10:30 for order 12345 on 2026-11-30, checkout-service is slow';
  assert.equal(redact({ error_summary: text, specific_error: '' }).error_summary, text);
});

test('redacts the exact error field too and counts masks', () => {
  const out = redact({ error_summary: 'a@b.com', specific_error: 'token sk_live_abc123def456ghi789' });
  assert.equal(out.specific_error, 'token [TOKEN]');
  assert.equal(out.redactions_applied, 2);
});

test('handles a missing optional field', () => {
  assert.equal(redact({ error_summary: 'x', specific_error: undefined }).specific_error, '');
});

// --- enrichment ---

const enrichCase = (users, minutes, text = 'products show the wrong image') =>
  enrich({ error_summary: text, specific_error: '', users_affected: users, minutes_since_start: minutes });

test('severity follows the number of customers', () => {
  assert.equal(enrichCase(5, 5).severity_hint, 'low');
  assert.equal(enrichCase(10, 5).severity_hint, 'medium');
  assert.equal(enrichCase(99, 5).severity_hint, 'medium');
  assert.equal(enrichCase(100, 5).severity_hint, 'high');
});

test('payment or checkout wording raises severity one level', () => {
  assert.equal(enrichCase(5, 5, 'checkout fails at the payment step').severity_hint, 'medium');
  assert.equal(enrichCase(25, 5, 'customers charged twice').severity_hint, 'high');
  assert.equal(enrichCase(500, 5, 'checkout fails').severity_hint, 'high');
});

test('urgency thresholds', () => {
  assert.equal(enrichCase(5, 14).urgency, 'new');
  assert.equal(enrichCase(5, 15).urgency, 'ongoing');
  assert.equal(enrichCase(5, 59).urgency, 'ongoing');
  assert.equal(enrichCase(5, 60).urgency, 'prolonged');
});

test('understands plain-language counts and durations', () => {
  assert.equal(enrichCase('about 120 customers', '2 hours').severity_hint, 'high');
  assert.equal(enrichCase('about 120 customers', '2 hours').minutes_since_start, 120);
  assert.equal(enrichCase(5, '1h 30m').minutes_since_start, 90);
  assert.equal(enrichCase(5, '30 mins').minutes_since_start, 30);
  assert.equal(enrichCase('1,200', 5).users_affected, 1200);
});

test('non-numeric input falls back to zero and says so', () => {
  const out = enrichCase('a few', 'a while');
  assert.equal(out.users_affected, 0);
  assert.equal(out.minutes_since_start, 0);
  assert.equal(out.enrichment_notes.length, 2);
});

// --- prompt ---

test('prompt includes derived values and rejection reasons on a retry', () => {
  const incident = enrichCase(150, 20, 'checkout fails');
  const first = preparePrompt({ incident, feedback: [] }).prompt;
  assert.match(first, /Severity hint: high/);
  assert.match(first, /Urgency: ongoing/);
  assert.doesNotMatch(first, /rejected/);
  assert.match(preparePrompt({ incident, feedback: ['Bad team name.'] }).prompt, /rejected[\s\S]*Bad team name\./);
});

// --- output checks and bounded retry ---

test('accepts a valid answer', () => {
  const out = check(goodAnswer);
  assert.equal(out.route, 'ok');
  assert.deepEqual(out.problems, []);
});

test('accepts JSON wrapped in a code fence', () => {
  assert.equal(check('```json\n' + JSON.stringify(goodAnswer) + '\n```').route, 'ok');
});

test('rejects a team name that is not an exact match', () => {
  const out = check({ ...goodAnswer, primary_team: 'Payments' });
  assert.equal(out.route, 'retry');
  assert.match(out.problems[0], /Valid names: Payments backend, Catalog and search/);
});

test('rejects an invented incident id but accepts None', () => {
  assert.equal(check({ ...goodAnswer, matched_incident_id: 'INC-999' }).route, 'retry');
  assert.equal(check({ ...goodAnswer, matched_incident_id: 'None' }).route, 'ok');
});

test('rejects downplaying when severity is high', () => {
  for (const action of ['Just monitor the situation', 'Wait and see for ten minutes', 'Keep an eye on it']) {
    assert.equal(check({ ...goodAnswer, first_action: action }).route, 'retry', action);
  }
});

test('does not apply the downplay rule to lower severities', () => {
  const out = check({ ...goodAnswer, first_action: 'Monitor the channel for more reports.' }, { severity: 'low' });
  assert.equal(out.route, 'ok');
});

test('rejects replies that are not JSON', () => {
  assert.equal(check('I think it is payments').route, 'retry');
  assert.equal(checkOutput({ agentText: '', agentError: 'timeout', teams, history, severity: 'low', retryCount: 0 }).route, 'retry');
});

test('allows two retries, then asks for manual routing', () => {
  const bad = { ...goodAnswer, primary_team: 'Nobody' };
  const first = check(bad, { retryCount: 0 });
  const second = check(bad, { retryCount: first.retry_count });
  const third = check(bad, { retryCount: second.retry_count });
  assert.deepEqual([first.route, second.route, third.route], ['retry', 'retry', 'manual']);
  assert.deepEqual([first.retry_count, second.retry_count, third.retry_count], [1, 2, 2]);
});

// --- decision validation ---

test('validation passes a fitting action and tone', () => {
  assert.equal(validateDecision({ parsed: goodAnswer, severity: 'high', urgency: 'prolonged' }).passed, true);
});

test('validation flags a weak action for medium severity', () => {
  const out = validateDecision({ parsed: { ...goodAnswer, first_action: 'Note it down.' }, severity: 'medium', urgency: 'new' });
  assert.equal(out.passed, false);
});

test('validation flags a tone that does not match the urgency', () => {
  const out = validateDecision({ parsed: { ...goodAnswer, tone: 'calm' }, severity: 'low', urgency: 'prolonged' });
  assert.equal(out.passed, false);
  assert.match(out.notes[0], /prolonged/);
});

test('validation flags an over-reaction to a low severity incident', () => {
  const out = validateDecision({
    parsed: { ...goodAnswer, first_action: 'Page everyone immediately.', tone: 'calm' },
    severity: 'low',
    urgency: 'new',
  });
  assert.equal(out.passed, false);
});

// --- final messages ---

test('final summary takes contact details from the sheet, not the agent', () => {
  const incident = enrichCase(150, 20, 'checkout fails');
  const out = finalSummary({
    parsed: { ...goodAnswer, on_call_contact: 'made-up@example.com' },
    incident,
    teams,
    history,
    validation: { passed: true, notes: [] },
  });
  assert.match(out.summary, /payments-oncall@shopnow\.example/);
  assert.doesNotMatch(out.summary, /made-up/);
  assert.match(out.summary, /INC-101 was resolved by Payments backend/);
  assert.equal(out.status, 'Ready to act');
  assert.doesNotMatch(out.summary, /[{}]/);
});

test('final summary says plainly when there is no match', () => {
  const out = finalSummary({
    parsed: { ...goodAnswer, matched_incident_id: 'None' },
    incident: enrichCase(150, 20, 'checkout fails'),
    teams,
    history,
    validation: { passed: true, notes: [] },
  });
  assert.match(out.summary, /no matching past incident/);
});

test('manual message lists the problems', () => {
  const out = manualMessage({ incident: enrichCase(150, 20, 'checkout fails'), problems: ['Bad team.'], retries: 2 });
  assert.match(out.summary, /MANUAL ROUTING NEEDED/);
  assert.match(out.summary, /Bad team\./);
});
