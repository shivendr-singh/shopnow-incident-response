const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
let workflow;
let byName;
let teams;
let history;

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  const [header, ...body] = rows;
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

before(() => {
  execFileSync('node', [path.join(root, 'scripts', 'build_workflow.js')]);
  workflow = JSON.parse(fs.readFileSync(path.join(root, 'workflow', 'shopnow_incident_routing.json'), 'utf8'));
  byName = Object.fromEntries(workflow.nodes.map((n) => [n.name, n]));
  teams = parseCsv(fs.readFileSync(path.join(root, 'data', 'team_directory.csv'), 'utf8'));
  history = parseCsv(fs.readFileSync(path.join(root, 'data', 'incident_history.csv'), 'utf8'));
});

// Minimal stand-in for the n8n Code node environment.
function makeRunner(agentReplies) {
  const runs = {};
  const record = (name, items) => { (runs[name] ||= []).push(items); };
  const lastRun = (name) => {
    const all = runs[name];
    if (!all) throw new Error(`Node ${name} has not run`);
    return all[all.length - 1];
  };
  const dollar = (name) => ({
    first: () => lastRun(name)[0],
    last: () => lastRun(name).at(-1),
    all: () => lastRun(name),
  });
  const execute = (name, inputItems) => {
    const fn = new Function('$input', '$', byName[name].parameters.jsCode);
    const out = fn({ first: () => inputItems[0], all: () => inputItems }, dollar);
    record(name, out);
    return out;
  };
  let agentCalls = 0;
  const prompts = [];
  const runAgent = (items) => {
    prompts.push(items[0].json.prompt);
    const reply = agentReplies[agentCalls];
    agentCalls += 1;
    const out = [{ json: reply instanceof Error ? { error: reply.message } : { output: reply } }];
    record('Incident Routing Agent', out);
    return out;
  };

  return {
    prompts,
    get agentCalls() { return agentCalls; },
    run(input) {
      let items = [{ json: input }];
      record('Incident Input', items);
      items = execute('Redact Sensitive Text', items);
      items = execute('Enrich Context', items);
      record('Read Team Directory', teams.map((json) => ({ json })));
      record('Read Incident History', history.map((json) => ({ json })));
      items = execute('Build Context', history.map((json) => ({ json })));
      for (let guard = 0; guard < 10; guard += 1) {
        items = execute('Prepare Prompt', items);
        items = runAgent(items);
        items = execute('Check Output', items);
        const next = items[0].json.route;
        if (next === 'retry') continue;
        if (next === 'manual') return execute('Manual Routing Message', items)[0].json;
        items = execute('Validate Decision', items);
        return execute('Final Summary', items)[0].json;
      }
      throw new Error('Loop did not stop');
    },
  };
}

const good = (overrides = {}) => JSON.stringify({
  primary_team: 'Payments backend',
  on_call_contact: 'payments-oncall@shopnow.example',
  escalation_channel: '#payments-oncall',
  matched_incident_id: 'INC-101',
  first_action: 'Contact the Payments backend on-call now and tell them checkout shows "Something went wrong".',
  tone: 'firm',
  reasoning: 'Matches INC-101.',
  ...overrides,
});

const checkoutIncident = {
  error_summary: 'Checkout failing. Customer jane.smith@example.com phoned 415-555-0132, card 4111 1111 1111 1111.',
  specific_error: 'Something went wrong',
  users_affected: 150,
  minutes_since_start: 20,
};

test('workflow has the required steps in order', () => {
  const names = workflow.nodes.map((n) => n.name);
  for (const step of ['Manual Trigger', 'Incident Input', 'Redact Sensitive Text', 'Enrich Context', 'Incident Routing Agent', 'Check Output', 'Validate Decision', 'Final Summary']) {
    assert.ok(names.includes(step), step);
  }
  assert.equal(workflow.nodes[0].type, 'n8n-nodes-base.manualTrigger');
});

test('every connection points at an existing node', () => {
  for (const [from, kinds] of Object.entries(workflow.connections)) {
    assert.ok(byName[from], `source ${from}`);
    for (const targets of Object.values(kinds)) {
      for (const group of targets) for (const t of group) assert.ok(byName[t.node], `target ${t.node}`);
    }
  }
});

test('the agent has a model and exactly the two sheet tools with distinct descriptions', () => {
  const into = (kind) => Object.entries(workflow.connections)
    .filter(([, c]) => c[kind]?.[0]?.some((t) => t.node === 'Incident Routing Agent')).map(([n]) => n);
  assert.deepEqual(into('ai_languageModel'), ['Groq Chat Model']);
  assert.deepEqual(into('ai_tool').sort(), ['Incident History Tool', 'Team Directory Tool']);
  assert.notEqual(byName['Team Directory Tool'].parameters.toolDescription, byName['Incident History Tool'].parameters.toolDescription);
  assert.equal(byName['Team Directory Tool'].type, 'n8n-nodes-base.googleSheets');
  assert.equal(byName['Incident History Tool'].typeVersion, 4.7);
  assert.equal(byName['Team Directory Tool'].parameters.operation, 'read');
});

test('the export contains no credentials or fake ids', () => {
  const text = JSON.stringify(workflow);
  assert.doesNotMatch(text, /gsk_[A-Za-z0-9]{10,}/);
  assert.doesNotMatch(text, /REPLACE_ME|REPLACE_WITH/);
  assert.ok(workflow.nodes.every((node) => !node.credentials));
});

test('every Code node compiles', () => {
  for (const node of workflow.nodes.filter((n) => n.type === 'n8n-nodes-base.code')) {
    assert.doesNotThrow(() => new Function('$input', '$', node.parameters.jsCode), node.name);
  }
});

test('happy path: redacts, enriches, and the agent never sees personal details', () => {
  const sim = makeRunner([good()]);
  const out = sim.run(checkoutIncident);
  assert.equal(sim.agentCalls, 1);
  assert.doesNotMatch(sim.prompts[0], /jane\.smith|415-555|4111/);
  assert.match(sim.prompts[0], /\[EMAIL\]/);
  assert.match(sim.prompts[0], /Severity hint: high/);
  assert.match(sim.prompts[0], /Urgency: ongoing/);
  assert.equal(out.status, 'Ready to act');
  assert.match(out.summary, /payments-oncall@shopnow\.example/);
  assert.match(out.summary, /INC-101 was resolved by Payments backend/);
});

test('a bad answer is sent back with the reason, then a corrected one is accepted', () => {
  const sim = makeRunner([good({ primary_team: 'Payments' }), good()]);
  const out = sim.run(checkoutIncident);
  assert.equal(sim.agentCalls, 2);
  assert.match(sim.prompts[1], /rejected/);
  assert.match(sim.prompts[1], /primary_team "Payments" is not an exact team name/);
  assert.equal(out.status, 'Ready to act');
});

test('after two retries it stops and asks for manual routing', () => {
  const bad = good({ matched_incident_id: 'INC-999' });
  const sim = makeRunner([bad, bad, bad, good()]);
  const out = sim.run(checkoutIncident);
  assert.equal(sim.agentCalls, 3);
  assert.equal(out.status, 'Manual routing needed');
  assert.match(out.summary, /INC-999/);
});

test('an agent error is retried like any other failure', () => {
  const sim = makeRunner([new Error('model timeout'), good()]);
  assert.equal(sim.run(checkoutIncident).status, 'Ready to act');
  assert.equal(sim.agentCalls, 2);
});

test('different input gives a different team (search outage, no past match)', () => {
  const sim = makeRunner([JSON.stringify({
    primary_team: 'Catalog and search',
    on_call_contact: 'x',
    escalation_channel: 'x',
    matched_incident_id: 'None',
    first_action: 'Notify the Catalog and search team now and tell them search returns nothing.',
    tone: 'calm',
    reasoning: 'Search symptoms belong to Catalog and search.',
  })]);
  const out = sim.run({ error_summary: 'Search returns nothing for every query', specific_error: '', users_affected: 5, minutes_since_start: 5 });
  assert.match(out.summary, /Send this to: Catalog and search/);
  assert.match(out.summary, /catalog-oncall@shopnow\.example/);
  assert.match(out.summary, /no matching past incident/);
});
