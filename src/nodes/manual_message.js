// Message shown when the agent still fails the checks after the allowed retries.
function run({ incident, problems, retries }) {
  const lines = [
    'MANUAL ROUTING NEEDED',
    '',
    `The automated routing could not give a valid recommendation after ${retries} retries.`,
    'Please ask your front desk team lead to route this incident by hand.',
    '',
    `What was reported: ${incident.error_summary || 'not given'}`,
    `Severity: ${incident.severity_hint.toUpperCase()}   Urgency: ${incident.urgency.toUpperCase()}`,
    '',
    'What went wrong with the automated answer:',
  ];
  problems.forEach((problem) => lines.push(`- ${problem}`));
  return { summary: lines.join('\n'), status: 'Manual routing needed' };
}
