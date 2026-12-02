/**
 * Generates the on-device demo calibration bundle from the TRIVENI synthetic
 * bench pipeline and verifies it through BundleLoader before writing it.
 *
 * HONESTY: the bundle is SYNTHETIC_PLUMBING / SYNTHETIC provenance. It proves
 * the software pipeline only. It is NOT bench or clinical calibration and
 * must never be presented as a real measurement calibration.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { generateEcdsaP256KeyPair } from '../src/triveni/bundle/crypto';
import { BundleLoader } from '../src/triveni/bundle/loader';
import { fitCalibrationBundle } from '../src/triveni/calibration/pipeline';
import { generateSyntheticBenchDataset } from '../src/triveni/calibration/syntheticBench';
import { AmountEngine } from '../src/triveni/engine/amountEngine';
import { DEFAULT_RESONANCE_RIG_CONFIG } from '../src/triveni/resonance/types';

async function main(): Promise<void> {
  const keyPair = await generateEcdsaP256KeyPair('triveni-pipeline-p256-v1');
  const synthetic = generateSyntheticBenchDataset({
    seed: 20261123,
    lots: ['LOT_A', 'LOT_B', 'LOT_C'],
    phoneModels: ['Redmi_9A', 'Realme_C11', 'Samsung_M01'],
    padsPerClusterStratum: 4,
    sessionsPerCluster: 5,
  });

  const pipelineResult = await fitCalibrationBundle({
    bundleId: 'triveni-synthetic-bench-v2',
    bundleSerial: 1,
    minApp: '1.0.0',
    validationStatus: 'SYNTHETIC_PLUMBING',
    dataProvenance: 'SYNTHETIC',
    alphaNominal: 0.1,
    padRecords: synthetic.padRecords,
    sessionRecords: synthetic.sessionRecords,
    signingKeyId: keyPair.keyId,
    signingPrivateKeyJwk: keyPair.privateKeyJwk,
    resonanceConfig: DEFAULT_RESONANCE_RIG_CONFIG,
  });

  const loader = new BundleLoader({
    currentAppVersion: '1.0.0',
    trustedKeys: [{ keyId: keyPair.keyId, publicKeyJwk: keyPair.publicKeyJwk }],
  });
  const loadRes = await loader.verifyAndLoad(pipelineResult.signedBundle);
  if (!loadRes.ok) {
    throw new Error(`Bundle verification failed at ${loadRes.failedStage}: ${loadRes.reason}`);
  }
  if (pipelineResult.promotedStrataCount !== 9) {
    throw new Error(`Expected 9 promoted strata, got ${pipelineResult.promotedStrataCount}`);
  }

  const engine = new AmountEngine(loadRes.bundle, { cameraLive: false });
  const samplePad = engine.estimatePad({
    padId: 'RT_PAD_1',
    archetypeId: 'maternity_cotton_v1',
    penetrationClass: 'PARTIAL',
    fStratum: 'HIGH',
    areaCm2: 55,
    sigmaLogArea: 0.045,
    nurseSaturated: false,
    opticsSaturated: false,
  });
  if (samplePad.status !== 'ASSESSED') {
    throw new Error(`Sample pad was not assessed: ${samplePad.status} ${samplePad.greyReason ?? ''}`);
  }

  const out = {
    __verifiedBrand: loadRes.bundle.__verifiedBrand,
    payload: loadRes.bundle.payload,
    canonicalPayloadJson: loadRes.bundle.canonicalPayloadJson,
    contentSha256: loadRes.bundle.contentSha256,
    keyId: loadRes.bundle.keyId,
    verifiedAtIso: loadRes.bundle.verifiedAtIso,
    generationNote:
      'Verified at build time by scripts/generate-demo-bundle.ts through BundleLoader (ECDSA P-256 signature, content hash, schema, min_app, rollback, sanity). SYNTHETIC_PLUMBING only.',
    samplePadSummary: `[${samplePad.loMl?.toFixed(1)}, ${samplePad.hiMl?.toFixed(1)}] mL labels=${samplePad.labels.join(',')} guarantee=${samplePad.guarantee}`,
  };

  const here = dirname(fileURLToPath(import.meta.url));
  const target = join(here, '..', 'src', 'triveni', 'demoBundle.json');
  writeFileSync(target, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  console.log(`bundle=${out.payload.bundle_id} sha=${out.contentSha256.slice(0, 16)}... promoted=9`);
  console.log(`samplePad: ${out.samplePadSummary}`);
  console.log(`wrote ${target}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
