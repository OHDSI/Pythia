import type { ReferenceThresholds } from './checks'

interface BlindCase extends ReferenceThresholds {
  id: number
  name: string
  // The cohort as a researcher would describe it: the clinical logic, no ids.
  ask: string
  // What the reference exercises beyond picking index concepts.
  covers: string[]
}

export const BLIND: BlindCase[] = [
  // Single-condition index events, every occurrence.
  // On Eunomia, 4 concepts: sinusitis, chronic, acute bacterial, viral. Chronic
  // sinusitis in a "sinusitis" cohort is defensible either way, hence 0.75.
  { id: 368, name: 'Sinusitis', ask: 'patients with sinusitis, counting every occurrence', covers: ['condition entry'],
    minRecall: 0.75, minPrecision: 0.75, minPersonJaccard: 0.8 },
  // Resolves to acute viral pharyngitis AND streptococcal sore throat; a
  // cohort with only the viral one misses half of pharyngitis.
  { id: 327, name: 'Pharyngitis', ask: 'patients with pharyngitis, counting every occurrence', covers: ['condition entry'],
    minRecall: 1, minPrecision: 0.5, minPersonJaccard: 0.8 },
  { id: 533, name: 'Otitis media', ask: 'patients with otitis media, counting every occurrence', covers: ['condition entry'],
    minRecall: 1, minPrecision: 0.5, minPersonJaccard: 0.8 },
  { id: 417, name: 'Gastrointestinal hemorrhage', ask: 'patients with gastrointestinal hemorrhage, counting every occurrence',
    covers: ['condition entry'], minRecall: 1, minPrecision: 0.5, minPersonJaccard: 0.8 },

  // Entry logic, time windows and exit strategies, 1,709 / 430 / 1,015 / 121
  // persons on Eunomia. Scored three ways: episodes (start and end dates, which
  // these rules move far more than they move who qualifies), and the logic of
  // the definition itself (logic.ts), because on Eunomia most rules leave no
  // trace in the data: without its washout, 1186 generates the very same
  // episodes, and 1263 without the asthma exclusion differs by four people.
  { id: 1182, name: 'Opioid exposure', covers: ['drug entry', 'continuous-exposure exit'],
    ask: 'episodes of opioid use: an episode starts at an exposure to any opioid and lasts while the patient ' +
      'keeps taking opioids, allowing gaps of up to 30 days between exposures',
    minRecall: 0.75, minPrecision: 0.75, minPersonJaccard: 0.8, minStartJaccard: 0.7, minEpisodeJaccard: 0.6, matchLogic: true },
  { id: 1186, name: 'Urinary tract infection', covers: ['washout window', 'fixed-duration exit'],
    // "Lasts one day" read as ending on the diagnosis date (offset 0); the
    // reference ends the day after (offset 1), so say that.
    ask: 'urinary tract infection episodes: every UTI diagnosis counts, but only when the patient had no UTI ' +
      'diagnosis in the 30 days before it; each episode ends the day after the diagnosis',
    minRecall: 1, minPrecision: 0.5, minPersonJaccard: 0.8, minStartJaccard: 0.8, minEpisodeJaccard: 0.7, matchLogic: true },
  { id: 1197, name: 'Gastrointestinal bleeding', covers: ['condition or procedure entry', 'washout window', 'fixed-duration exit'],
    // The reference carves out bleeding from the rectum or anus alone. Including
    // it is a defensible reading of "GI bleeding", so the request states the
    // scope rather than leaving the agent to guess the library's choice.
    ask: 'gastrointestinal bleeding events, identified by a diagnosis or by a procedure to control GI bleeding, ' +
      'not counting bleeding from the rectum or anus alone; an event only counts when there was no GI bleeding ' +
      'diagnosis or procedure in the 45 days before it, and each episode lasts 7 days',
    minRecall: 0.75, minPrecision: 0.5, minPersonJaccard: 0.8, minStartJaccard: 0.7, minEpisodeJaccard: 0.6, matchLogic: true },
  { id: 1263, name: 'Chronic obstructive lung disease', covers: ['first event', 'drug entry with age', 'exclusion rule', 'end-of-observation exit'],
    // "Inhaler" read as inhaler dose forms only, dropping nebuliser solutions;
    // the reference takes every ipratropium or tiotropium product.
    ask: 'patients with chronic obstructive lung disease: enter at the first COPD diagnosis, or at the first ' +
      'ipratropium or tiotropium product of any form (alone or in combination) given at age 55 or older; ' +
      'exclude anyone with asthma at any time before entry; follow them to the end of their observation period',
    minRecall: 0.5, minPrecision: 0.5, minPersonJaccard: 0.7, minStartJaccard: 0.7, minEpisodeJaccard: 0.7, matchLogic: true },
]
