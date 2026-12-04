// Builds workflow/shopnow_incident_routing.json from the node sources in src/.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8').trim();
const nodeSource = (name) => read('src', 'nodes', `${name}.js`);

const sheetParams = (tab) => ({
  resource: 'sheet',
  operation: 'read',
  documentId: {
    __rl: true,
    mode: 'list',
    value: '',
    cachedResultName: 'ShopNow Support Data',
  },
  sheetName: { __rl: true, mode: 'list', value: '', cachedResultName: tab },
  options: {},
});

const codeNode = (id, name, position, source, wrapper) => ({
  parameters: { jsCode: `${source}\n\n${wrapper}` },
  id,
  name,
  type: 'n8n-nodes-base.code',
  typeVersion: 2,
  position,
});

const eq = (id, value) => ({
  id,
  leftValue: '={{ $json.route }}',
  rightValue: value,
  operator: { type: 'string', operation: 'equals' },
});
const route = (id, value) => ({
  conditions: {
    options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
    conditions: [eq(id, value)],
    combinator: 'and',
  },
  renameOutput: true,
  outputKey: value,
});

const nodes = [
  {
    parameters: {},
    id: 'a1000000-0000-4000-8000-000000000001',
    name: 'Manual Trigger',
    type: 'n8n-nodes-base.manualTrigger',
    typeVersion: 1,
    position: [0, 300],
  },
  {
    parameters: {
      assignments: {
        assignments: [
          {
            id: 'f1',
            name: 'error_summary',
            type: 'string',
            value:
              "Customers say checkout keeps failing at the payment step and they see 'Something went wrong'. One customer emailed jane.smith@example.com and phoned 415-555-0132 about card 4111 1111 1111 1111.",
          },
          { id: 'f2', name: 'specific_error', type: 'string', value: 'Something went wrong' },
          { id: 'f3', name: 'users_affected', type: 'number', value: 150 },
          { id: 'f4', name: 'minutes_since_start', type: 'number', value: 20 },
        ],
      },
      options: {},
    },
    id: 'a1000000-0000-4000-8000-000000000002',
    name: 'Incident Input',
    type: 'n8n-nodes-base.set',
    typeVersion: 3.4,
    position: [220, 300],
  },
  codeNode(
    'a1000000-0000-4000-8000-000000000003',
    'Redact Sensitive Text',
    [440, 300],
    nodeSource('redact'),
    'return $input.all().map((item) => ({ json: run(item.json) }));',
  ),
  codeNode(
    'a1000000-0000-4000-8000-000000000004',
    'Enrich Context',
    [660, 300],
    nodeSource('enrich'),
    'return $input.all().map((item) => ({ json: run(item.json) }));',
  ),
  {
    parameters: sheetParams('Team Directory'),
    id: 'a1000000-0000-4000-8000-000000000005',
    name: 'Read Team Directory',
    type: 'n8n-nodes-base.googleSheets',
    typeVersion: 4.5,
    position: [880, 300],
    executeOnce: true,
  },
  {
    parameters: sheetParams('Incident History'),
    id: 'a1000000-0000-4000-8000-000000000006',
    name: 'Read Incident History',
    type: 'n8n-nodes-base.googleSheets',
    typeVersion: 4.5,
    position: [1100, 300],
    executeOnce: true,
  },
  codeNode(
    'a1000000-0000-4000-8000-000000000007',
    'Build Context',
    [1320, 300],
    '// Gathers the cleaned incident and both sheet tabs into one item for the agent loop.',
    [
      "const incident = $('Enrich Context').first().json;",
      "const teams = $('Read Team Directory').all().map((item) => item.json);",
      "const history = $('Read Incident History').all().map((item) => item.json);",
      'return [{ json: { incident, teams, history, retry_count: 0, feedback: [] } }];',
    ].join('\n'),
  ),
  codeNode(
    'a1000000-0000-4000-8000-000000000008',
    'Prepare Prompt',
    [1540, 300],
    nodeSource('prepare_prompt'),
    [
      'const context = $input.first().json;',
      'const { prompt } = run({ incident: context.incident, feedback: context.feedback });',
      'return [{ json: { ...context, prompt } }];',
    ].join('\n'),
  ),
  {
    parameters: {
      promptType: 'define',
      text: '={{ $json.prompt }}',
      hasOutputParser: false,
      options: { systemMessage: read('src', 'system_prompt.txt'), maxIterations: 6 },
    },
    id: 'a1000000-0000-4000-8000-000000000009',
    name: 'Incident Routing Agent',
    type: '@n8n/n8n-nodes-langchain.agent',
    typeVersion: 1.7,
    position: [1760, 300],
    onError: 'continueRegularOutput',
  },
  {
    parameters: { model: 'openai/gpt-oss-20b', options: { temperature: 0.2 } },
    id: 'a1000000-0000-4000-8000-00000000000a',
    name: 'Groq Chat Model',
    type: '@n8n/n8n-nodes-langchain.lmChatGroq',
    typeVersion: 1,
    position: [1660, 560],
  },
  {
    parameters: {
      descriptionType: 'manual',
      toolDescription:
        'Look up which engineering team OWNS a type of problem. Returns every team with the columns team, owns, typical_symptoms_reported, on_call_contact and escalation_channel. Use it to choose the primary team and to get its on-call contact and channel. Do not use it to look for past incidents.',
      ...sheetParams('Team Directory'),
    },
    id: 'a1000000-0000-4000-8000-00000000000b',
    name: 'Team Directory Tool',
    type: 'n8n-nodes-base.googleSheets',
    typeVersion: 4.7,
    position: [1820, 560],
  },
  {
    parameters: {
      descriptionType: 'manual',
      toolDescription:
        'Check whether something like this has happened BEFORE. Returns past incidents with the columns incident_id, symptoms_reported, resolving_team, root_cause and resolution. Use it when the current symptoms may match a past incident, and cite the incident_id and resolving_team when one matches. It does not say who owns a problem today and has no contact details.',
      ...sheetParams('Incident History'),
    },
    id: 'a1000000-0000-4000-8000-00000000000c',
    name: 'Incident History Tool',
    type: 'n8n-nodes-base.googleSheets',
    typeVersion: 4.7,
    position: [1980, 560],
  },
  codeNode(
    'a1000000-0000-4000-8000-00000000000d',
    'Check Output',
    [2060, 300],
    nodeSource('check_output'),
    [
      "const context = $('Prepare Prompt').last().json;",
      'const agent = $input.first().json;',
      'const result = run({',
      '  agentText: agent.output,',
      '  agentError: agent.error,',
      '  teams: context.teams,',
      '  history: context.history,',
      '  severity: context.incident.severity_hint,',
      '  retryCount: context.retry_count,',
      '});',
      'return [{ json: { ...context, ...result } }];',
    ].join('\n'),
  ),
  {
    parameters: {
      rules: {
        values: [route('r1', 'ok'), route('r2', 'retry'), route('r3', 'manual')],
      },
      options: {},
    },
    id: 'a1000000-0000-4000-8000-00000000000e',
    name: 'Route Result',
    type: 'n8n-nodes-base.switch',
    typeVersion: 3,
    position: [2280, 300],
  },
  codeNode(
    'a1000000-0000-4000-8000-00000000000f',
    'Validate Decision',
    [2500, 180],
    nodeSource('validate_decision'),
    [
      'const data = $input.first().json;',
      'const validation = run({',
      '  parsed: data.parsed,',
      '  severity: data.incident.severity_hint,',
      '  urgency: data.incident.urgency,',
      '});',
      'return [{ json: { ...data, validation } }];',
    ].join('\n'),
  ),
  codeNode(
    'a1000000-0000-4000-8000-000000000010',
    'Final Summary',
    [2720, 180],
    nodeSource('final_summary'),
    [
      'const data = $input.first().json;',
      'return [{ json: run({',
      '  parsed: data.parsed,',
      '  incident: data.incident,',
      '  teams: data.teams,',
      '  history: data.history,',
      '  validation: data.validation,',
      '}) }];',
    ].join('\n'),
  ),
  codeNode(
    'a1000000-0000-4000-8000-000000000011',
    'Manual Routing Message',
    [2500, 440],
    nodeSource('manual_message'),
    [
      'const data = $input.first().json;',
      'return [{ json: run({ incident: data.incident, problems: data.problems, retries: data.retry_count }) }];',
    ].join('\n'),
  ),
];

const link = (node, index = 0) => ({ node, type: 'main', index });
const connections = {
  'Manual Trigger': { main: [[link('Incident Input')]] },
  'Incident Input': { main: [[link('Redact Sensitive Text')]] },
  'Redact Sensitive Text': { main: [[link('Enrich Context')]] },
  'Enrich Context': { main: [[link('Read Team Directory')]] },
  'Read Team Directory': { main: [[link('Read Incident History')]] },
  'Read Incident History': { main: [[link('Build Context')]] },
  'Build Context': { main: [[link('Prepare Prompt')]] },
  'Prepare Prompt': { main: [[link('Incident Routing Agent')]] },
  'Incident Routing Agent': { main: [[link('Check Output')]] },
  'Groq Chat Model': { ai_languageModel: [[{ node: 'Incident Routing Agent', type: 'ai_languageModel', index: 0 }]] },
  'Team Directory Tool': { ai_tool: [[{ node: 'Incident Routing Agent', type: 'ai_tool', index: 0 }]] },
  'Incident History Tool': { ai_tool: [[{ node: 'Incident Routing Agent', type: 'ai_tool', index: 0 }]] },
  'Check Output': { main: [[link('Route Result')]] },
  'Route Result': {
    main: [[link('Validate Decision')], [link('Prepare Prompt')], [link('Manual Routing Message')]],
  },
  'Validate Decision': { main: [[link('Final Summary')]] },
};

const workflow = {
  name: 'ShopNow Smart Incident Response',
  nodes,
  connections,
  active: false,
  settings: { executionOrder: 'v1' },
  pinData: {},
  tags: [],
};

const outPath = path.join(root, 'workflow', 'shopnow_incident_routing.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(workflow, null, 2)}\n`);
console.log(`Wrote ${path.relative(root, outPath)} with ${nodes.length} nodes`);
