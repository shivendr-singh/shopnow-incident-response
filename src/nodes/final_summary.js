// Writes the plain-language answer for the front desk. Contact details come from the sheet, not the agent.
function run({ parsed, incident, teams, history, validation }) {
  const team = teams.find((row) => String(row.team ?? '').trim() === parsed.primary_team) || {};
  const past =
    parsed.matched_incident_id !== 'None'
      ? history.find((row) => String(row.incident_id ?? '').trim() === parsed.matched_incident_id)
      : null;

  const lines = [
    'INCIDENT ROUTING RECOMMENDATION',
    '',
    `Send this to: ${parsed.primary_team}`,
    `On-call contact: ${team.on_call_contact || 'not listed'}`,
    `Channel: ${team.escalation_channel || 'not listed'}`,
    '',
    `Do this first: ${parsed.first_action}`,
    '',
    `Severity: ${incident.severity_hint.toUpperCase()}   Urgency: ${incident.urgency.toUpperCase()}`,
    `(${incident.minutes_since_start} minutes since the first report, about ${incident.users_affected} customers affected)`,
    '',
  ];

  if (past) {
    lines.push(
      `Seen before: ${past.incident_id} was resolved by ${past.resolving_team}.`,
      `Cause then: ${past.root_cause}. Fix then: ${past.resolution}.`,
    );
  } else {
    lines.push('Seen before: no matching past incident.');
  }
  if (parsed.reasoning) lines.push('', `Why: ${parsed.reasoning}`);

  if (!validation.passed) {
    lines.push('', 'Please double-check before acting:');
    validation.notes.forEach((note) => lines.push(`- ${note}`));
  }

  return {
    summary: lines.join('\n'),
    status: validation.passed ? 'Ready to act' : 'Needs a second look',
  };
}
