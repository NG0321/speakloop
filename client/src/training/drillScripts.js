/**
 * Anonymous English reading scripts tailored to each micro-drill.
 *
 * These are UI defaults only: users may edit or paste their own script before
 * recording. The exact text shown is sent as `reference_text` to POST /diagnose
 * so the backend compares against the same script the user actually read.
 * No personal information or real user audio is stored here.
 */

export const DEFAULT_DRILL_SCRIPT =
  'Good morning. Today I will talk about three small steps.';

export const DRILL_SCRIPTS = Object.freeze({
  'drill-0001': 'I think we can try a simple plan today.',
  'drill-0002': 'Think about the sink near the thin wall.',
  'drill-0003': 'We MUST finish the short report before Friday.',
  'drill-0004': 'The first step is simple, and the next one is clear.',
  'drill-0005':
    'Good morning. Today I will talk about three small steps that help us practice every day.',
  'drill-0006':
    'Today I want to share one small idea that helps me speak with confidence.',
  'drill-0007':
    'Look at the camera now, hold your gaze for two seconds, and then smile.',
  'drill-0008':
    'First, we share a clear point. Second, we open our hands to show the key idea.',
  'drill-0009':
    'At the start I feel curious, and now I feel excited to share the next point.',
});

export function scriptForDrill(drillId) {
  return DRILL_SCRIPTS[drillId] || DEFAULT_DRILL_SCRIPT;
}
