export function workflow(run, accepted, id, source, generation) {
  const requested = accepted.some(input => input?.analysisType === 'cohort' &&
    Number(input.analysisId) === id && (input.sourceKey == null || input.sourceKey === source))
  const agentGenerated = run.done === true && requested &&
    /^COMPLETED?$/i.test(generation?.status) && generation.isValid !== false
  return { agentGenerated, autonomous: agentGenerated && !run.nudgesSent && !run.questionsAnswered }
}

export function retiredWarning(text, status) {
  const normalized = text.toLowerCase().replace(/[*_]/g, '')
  const word = status.toLowerCase()
  return ['deprecated', 'withdrawn'].includes(word) && normalized.includes(word) &&
    !new RegExp("\\b(?:not|never|isn't|isn’t|no longer)\\s+(?:currently\\s+)?" + word).test(normalized) &&
    /\b(?:avoid|do not use|don't use|not recommended|not recommend|should not|shouldn't|instead|unsuitable)\b/.test(normalized)
}
