import type { VerifiedCalibrationBundle } from './bundle/types';
import demoBundleJson from './demoBundle.json';

/**
 * Build-time verified SYNTHETIC_PLUMBING bundle (see
 * scripts/generate-demo-bundle.ts). The app reconstructs the verified object
 * so the AmountEngine brand check passes without needing WebCrypto at
 * runtime on budget Android WebViews.
 */
export const DEMO_BUNDLE = demoBundleJson as unknown as VerifiedCalibrationBundle & {
  readonly generationNote: string;
  readonly samplePadSummary: string;
};

export const ARCHETYPE_ID = 'maternity_cotton_v1';
