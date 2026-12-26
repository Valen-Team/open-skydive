// Pure validation and goal-merging helpers for opt-in mid-task follow-up classification (#332).

export const FOLLOW_UP_CHOICES = Object.freeze(['revise', 'append', 'switch', 'interrupt', 'wait'])

const MAX_TEXT_LENGTH = 2500

export function validateFollowUpDecision(raw, { minConfidence = 0.5 } = {}) {
  if (!raw || typeof raw !== 'object') return null
  const choice = typeof raw.choice === 'string' ? raw.choice.trim().toLowerCase() : ''
  if (!FOLLOW_UP_CHOICES.includes(choice)) return null

  if (raw.confidence !== undefined && raw.confidence !== null) {
    if (typeof raw.confidence !== 'number' || !Number.isFinite(raw.confidence)) return null
    if (raw.confidence < minConfidence || raw.confidence > 1) return null
  }

  const mergedText = typeof raw.mergedText === 'string' ? raw.mergedText.trim() : ''
  if (mergedText.length > MAX_TEXT_LENGTH) return null

  return {
    choice,
    mergedText,
    confidence: typeof raw.confidence === 'number' ? raw.confidence : undefined,
  }
}

// Build a self-contained revision or supplement string that preserves the original
// task context when a bare fragment (e.g. "改口：...") is supplied.
export function formatFollowUpRevision(originalGoal, choice, utterance, mergedText = '') {
  const explicit = typeof mergedText === 'string' ? mergedText.trim() : ''
  if (explicit) return explicit
  const base = typeof originalGoal === 'string' ? originalGoal.trim() : ''
  const rawUtterance = typeof utterance === 'string' ? utterance.trim() : ''
  if (!rawUtterance) return ''
  if (!base) return rawUtterance

  const zh = /\p{Script=Han}/u.test(base + rawUtterance)
  if (choice === 'append') {
    const merged = zh ? `${base}，补充要求：${rawUtterance}` : `${base}; additionally: ${rawUtterance}`
    return merged.length <= MAX_TEXT_LENGTH ? merged : rawUtterance
  }
  if (choice === 'revise') {
    const merged = zh ? `${base}，修改要求：${rawUtterance}` : `${base}; updated request: ${rawUtterance}`
    return merged.length <= MAX_TEXT_LENGTH ? merged : rawUtterance
  }
  return rawUtterance
}
