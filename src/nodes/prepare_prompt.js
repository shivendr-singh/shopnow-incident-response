// Builds the agent's prompt from the incident, adding earlier rejection reasons on a retry.
function run({ incident, feedback }) {
  const lines = [
    'Incident report from the front desk:',
    `- What was reported: ${incident.error_summary || 'not given'}`,
    `- Exact error customers see: ${incident.specific_error || 'none given'}`,
    `- Customers affected (rough): ${incident.users_affected}`,
    `- Minutes since the first report: ${incident.minutes_since_start}`,
    `- Severity hint: ${incident.severity_hint}`,
    `- Urgency: ${incident.urgency}`,
  ];
  if (feedback.length > 0) {
    lines.push('', 'Your previous answer was rejected. Fix every problem below and answer again:');
    feedback.forEach((problem) => lines.push(`- ${problem}`));
  }
  return { prompt: lines.join('\n'), feedback };
}
