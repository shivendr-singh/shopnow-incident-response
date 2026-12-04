// Checks the agent's answer and decides whether to accept it, retry, or hand over to a person.
const ESCALATION_VERB = /\b(?:contact|call|phone|page|notify|alert|escalate|message|ping|post|raise|inform)\b/i;
const MONITOR_ONLY = /^\s*(?:just\s+)?(?:monitor|wait|watch|keep\s+an\s+eye|do\s+nothing|no\s+action)\b/i;

function isDownplayed(action) {
  return MONITOR_ONLY.test(action) || !ESCALATION_VERB.test(action);
}

function parseAgentJson(text) {
  const cleaned = String(text).replace(/```(?:json)?/gi, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(cleaned.slice(start, end + 1));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch (error) {
    return null;
  }
}

function run({ agentText, agentError, teams, history, severity, retryCount, maxRetries = 2 }) {
  const problems = [];
  let parsed = null;

  if (agentError || typeof agentText !== 'string' || !agentText.trim()) {
    problems.push('The agent returned no answer.');
  } else {
    parsed = parseAgentJson(agentText);
    if (!parsed) problems.push('The reply was not a single valid JSON object in the required format.');
  }

  if (parsed) {
    const teamNames = teams.map((row) => String(row.team ?? '').trim()).filter(Boolean);
    const incidentIds = history.map((row) => String(row.incident_id ?? '').trim()).filter(Boolean);

    for (const field of ['primary_team', 'matched_incident_id', 'first_action', 'tone']) {
      if (typeof parsed[field] !== 'string' || !parsed[field].trim()) {
        problems.push(`The field ${field} is missing or empty.`);
      }
    }
    if (typeof parsed.primary_team === 'string' && !teamNames.includes(parsed.primary_team)) {
      problems.push(
        `primary_team "${parsed.primary_team}" is not an exact team name from Team Directory. Valid names: ${teamNames.join(', ')}.`,
      );
    }
    if (
      typeof parsed.matched_incident_id === 'string' &&
      parsed.matched_incident_id !== 'None' &&
      !incidentIds.includes(parsed.matched_incident_id)
    ) {
      problems.push(
        `matched_incident_id "${parsed.matched_incident_id}" is not in Incident History. Use "None" or one of: ${incidentIds.join(', ')}.`,
      );
    }
    if (severity === 'high' && typeof parsed.first_action === 'string' && parsed.first_action.trim()) {
      if (isDownplayed(parsed.first_action)) {
        problems.push(
          'Severity is high, so first_action must actively involve the owning team now (contact, notify or escalate), not just monitor or wait.',
        );
      }
    }
  }

  const route = problems.length === 0 ? 'ok' : retryCount < maxRetries ? 'retry' : 'manual';
  return {
    route,
    problems,
    parsed,
    retry_count: route === 'retry' ? retryCount + 1 : retryCount,
    feedback: problems,
  };
}
