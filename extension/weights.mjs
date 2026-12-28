/**
 * Centralized tunable weights for Page Graph search.
 * Kept as flat numeric dictionaries so offline ML scripts can optimize and export them directly.
 */

export const sourceWeights = Object.freeze({
  exactLabel: 25.0,
  exactSentence: 25.0,
  exactParagraph: 15.0,
  labelCoverage: 22.0,
  sentenceCoverage: 12.0,
  paragraphCoverage: 8.0,
  pathCoverage: 8.0,
  minScoreThreshold: 2.0,
})

export const linkStructureWeights = Object.freeze({
  inMainContent: 10.0,
  inHeading: 8.0,
  inFooterOrAside: -8.0,
  shallowNav: 3.0,
  deepNav: -4.0,
  archivePath: -10.0,
  manyQueryParams: -6.0,
  yearMatch: 8.0,
  socialShare: -25.0,
})

export const crawlWeights = Object.freeze({
  semanticLinkMultiplier: 200.0,
  semanticLinkPeak: 102.04,
  semanticSourceFactor: 1.22,
  crawlSourceLog: 8.71,
  inDegreePerHit: 0.13,
  inDegreeMax: 12.0,
  parentScoreFactor: 0.02,
  sameSiteBonus: 13.55,
  crossSitePenalty: -13.61,
  depthDecay: 7.0,
  lowValuePathPenalty: 25.0,
  diversityPerSeen: 4.0,
  diversityMax: 16.0,
  siteSearchUrlScore: 45.0,
  siteSearchChildBoost: 18.0,
  urlExactBoost: 6.52,
  urlCovBoost: 13.76,
  urlCrossLingualBoost: 14.0,
  urlNavIntentBoost: 20.45,
  urlAnswerIntentBoost: 4.0,
  urlSubdomainRootBoost: 5.21,
  actionInteractiveBoost: 45.0,
  siteSearchActionDampen: 0.15,
})

export const rankWeights = Object.freeze({
  bm25Norm: 20.0,
  titleCov: 26.0,
  bestParaCov: 14.0,
  bodyCov: 12.0,
  headingCov: 8.53,
  pathCov: 4.0,
  legacyNorm: 14.0,
  linkDensityPenalty: 0.0,
  semanticContent: 10.57,
  semanticPeak: 99.68,
  semanticLinkContent: 2.0,
  semanticLinkLead: 25.78,
  sourceScoreFactor: 0.35,
  sourceScoreLog: 10.73,
  crossSitePenalty: -40.75,
  exactUrlMatch: 5.0,
  urlCovNavIntent: 14.0,
  urlCovAnswerIntent: 7.85,
  urlCrossLingualCov: 11.9,
  urlNavEntryMatch: 22.0,
  urlAnswerPageMatch: 0.0,
  urlHubSubpaths: 11.19,
  urlSubdomainRoot: 9.13,
  fallbackNorm: 12.0,
  actionIntentMatch: 34.01,
  targetTypeMatch: 50.47,
  typeContextCov: 43.64,
  leafSemanticPeak: 65.35,
  typeParentRelevance: 12.14,
  typeCrossSiteExempt: 38.76,
})

export const crawlModulation = Object.freeze({
  act: Object.freeze({
    actionInteractiveBoost: 11.57,
    lowValuePathPenalty: -6.0,
    urlNavIntentBoost: 3.25,
  }),
  res: Object.freeze({
    semanticLinkMultiplier: 13.21,
    semanticLinkPeak: 9.66,
    urlCrossLingualBoost: 4.14,
  }),
  exact: Object.freeze({
    urlExactBoost: 5.83,
    urlCovBoost: 5.96,
    crawlSourceLog: 2.16,
    semanticLinkMultiplier: -8.36,
  }),
  ans: Object.freeze({
    urlAnswerIntentBoost: -4.0,
  }),
})

export const rankModulation = Object.freeze({
})

export function extractModulationGates(intent) {
  return {
    act: Math.min(1, Math.max(0, intent?.actionIntent ?? 0)),
    res: Math.min(1, Math.max(intent?.docsHint ?? 0, intent?.downloadsHint ?? 0)),
    exact: Math.min(1, Math.max(0, intent?.exactIntent ?? 0)),
    ans: Math.min(1, Math.max(0, intent?.answerIntent ?? 0)),
  }
}

export function resolveModulatedWeights(baseWeights, modulationMap, gates) {
  if (!modulationMap || !gates) return baseWeights
  const resolved = { ...baseWeights }
  for (const [gateName, deltas] of Object.entries(modulationMap)) {
    const g = gates[gateName] ?? 0
    if (!(g > 0) || !deltas) continue
    for (const [key, delta] of Object.entries(deltas)) {
      if (key in resolved) resolved[key] += g * delta
    }
  }
  return resolved
}
