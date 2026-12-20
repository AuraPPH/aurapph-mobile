import assert from 'node:assert/strict';

import {
  analysePadPixels,
  makeDemoPadFrame,
  penetrationClassFromAreas,
} from '../src/optics/analysePadImage';
import {
  estimatePad,
  evaluateSession,
  padAssessedEvent,
  sessionRangeDisplay,
  shadowSuggestion,
} from '../src/session';
import { DEMO_BUNDLE } from '../src/triveni/demoBundle';
import type { PadObs } from '../src/triveni/engine/types';

function padObs(overrides: Partial<PadObs>): PadObs {
  return {
    padId: 'TEST_PAD',
    archetypeId: 'maternity_cotton_v1',
    penetrationClass: 'PARTIAL',
    fStratum: 'HIGH',
    areaCm2: 55,
    sigmaLogArea: 0.045,
    nurseSaturated: false,
    opticsSaturated: false,
    ...overrides,
  };
}

// Optics: demo stain fraction grows monotonically into area.
const areas = [0.1, 0.3, 0.6].map((f) => {
  const result = analysePadPixels(makeDemoPadFrame(f));
  assert.equal(result.captureFailed, false, `demo frame ${f} should pass gates: ${result.gateFailures}`);
  assert.ok(result.areaCm2 !== null && result.areaCm2 > 0);
  return result.areaCm2;
});
assert.ok(areas[0] < areas[1] && areas[1] < areas[2], `areas must grow: ${areas}`);

// TRIVENI BSI: demo blood stain carries a strong green-red absorbance signal.
const bsiCheck = analysePadPixels(makeDemoPadFrame(0.34));
assert.ok(bsiCheck.bsiMean > 0.5, `expected BSI > 0.5, got ${bsiCheck.bsiMean}`);
assert.equal(bsiCheck.fStratum, 'HIGH');

// Penetration ratio classes; PE-backed pads stay UNKNOWN.
assert.equal(penetrationClassFromAreas(100, 10, false), 'SHALLOW');
assert.equal(penetrationClassFromAreas(100, 40, false), 'PARTIAL');
assert.equal(penetrationClassFromAreas(100, 80, false), 'THROUGH');
assert.equal(penetrationClassFromAreas(100, 80, true), null);

// Optics: blank frame is rejected, never guessed.
const blank = analysePadPixels({
  data: new Uint8ClampedArray(64 * 64 * 4).fill(240),
  width: 64,
  height: 64,
});
assert.equal(blank.captureFailed, true);
assert.equal(blank.areaCm2, null);

// Engine: synthetic bundle sample pad is assessed with labels.
assert.equal(DEMO_BUNDLE.payload.data_provenance, 'SYNTHETIC');
const sample = estimatePad(padObs({}));
assert.equal(sample.status, 'ASSESSED');
assert.ok(sample.loMl !== null && sample.hiMl !== null && sample.loMl < sample.hiMl);
assert.ok(sample.labels.length > 0);

// Engine: ambiguous saturation is a floor, never a finite upper bound.
const floor = estimatePad(padObs({ opticsSaturated: 'AMBIGUOUS' }));
assert.equal(floor.status, 'CENSORED_FLOOR');
assert.equal(floor.hiMl, Number.POSITIVE_INFINITY);
assert.equal(floor.guarantee, false);

// Engine: failed capture is GREY.
const grey = estimatePad(padObs({ captureFailed: true, areaCm2: null, sigmaLogArea: null }));
assert.equal(grey.status, 'GREY');

// Clinical v1 boundary: camera estimate alone cannot raise sticky state.
const cameraOnly = evaluateSession([padAssessedEvent(padObs({ areaCm2: 200 }))]);
assert.equal(cameraOnly.stickyState, 'BLUE');
assert.equal(cameraOnly.cameraCandidate, 'BLUE');
assert.ok(cameraOnly.shadowEvaluation !== null);

// Clinical: nurse classification is sticky and vitals shock index bumps once.
const escalated = evaluateSession([
  { type: 'NURSE_CLASSIFY', eventId: 'N1', timestampMs: 1, state: 'AMBER' },
  { type: 'VITALS', eventId: 'V1', timestampMs: 2, heartRateBpm: 120, systolicBpMmHg: 100 },
  { type: 'NURSE_CLASSIFY', eventId: 'N2', timestampMs: 3, state: 'BLUE' },
]);
assert.equal(escalated.shockIndexTriggered, true);
assert.equal(escalated.stickyState, 'RED');

// Shadow suggestion thresholds (display only).
const bigSession = evaluateSession([
  padAssessedEvent(padObs({ padId: 'P1', areaCm2: 95, penetrationClass: 'THROUGH' })),
  padAssessedEvent(padObs({ padId: 'P2', areaCm2: 90, penetrationClass: 'THROUGH' })),
  padAssessedEvent(padObs({ padId: 'P3', areaCm2: 85, penetrationClass: 'THROUGH' })),
  padAssessedEvent(padObs({ padId: 'P4', areaCm2: 80, penetrationClass: 'THROUGH' })),
]);
const suggestion = shadowSuggestion(bigSession.shadowEvaluation);
assert.ok(['AMBER', 'RED', 'DARK_RED'].includes(suggestion), `expected escalation suggestion, got ${suggestion}`);
assert.equal(bigSession.stickyState, 'BLUE', 'shadow suggestion must not move sticky state');

// Session display honesty: finite UB only when every pad is assessed.
const cleanSession = evaluateSession([
  padAssessedEvent(padObs({ padId: 'C1', areaCm2: 55 })),
  padAssessedEvent(padObs({ padId: 'C2', areaCm2: 65, penetrationClass: 'THROUGH', fStratum: 'MID' })),
]);
assert.equal(cleanSession.shadowEvaluation?.displayFiniteUbAllowed, true);
assert.match(sessionRangeDisplay(cleanSession.shadowEvaluation).headline, /–/);

const floorSession = evaluateSession([
  padAssessedEvent(padObs({ padId: 'F1', opticsSaturated: 'AMBIGUOUS' })),
]);
assert.equal(floorSession.shadowEvaluation?.displayFiniteUbAllowed, false);
assert.match(sessionRangeDisplay(floorSession.shadowEvaluation).detail, /UB not claimed/);

const greySession = evaluateSession([
  padAssessedEvent(padObs({ padId: 'G1', captureFailed: true, areaCm2: null, sigmaLogArea: null })),
  padAssessedEvent(padObs({ padId: 'G2', areaCm2: 55 })),
]);
assert.equal(greySession.shadowEvaluation?.coverage, 'INCOMPLETE');
assert.equal(greySession.shadowEvaluation?.displayFiniteUbAllowed, false);
assert.equal(shadowSuggestion(null), 'INSUFFICIENT');

// Optics: saturated demo frame is flagged ambiguous, never a clean finite read.
const saturatedOptics = analysePadPixels(makeDemoPadFrame(0.86));
assert.equal(saturatedOptics.opticsSaturated, 'AMBIGUOUS');

// Clinical: emergency bypass reaches RED and stays sticky.
const bypass = evaluateSession([
  { type: 'EMERGENCY_BYPASS', eventId: 'E1', timestampMs: 1, targetState: 'RED', reason: 'test' },
  { type: 'NURSE_CLASSIFY', eventId: 'N9', timestampMs: 2, state: 'BLUE' },
]);
assert.equal(bypass.stickyState, 'RED');
assert.equal(bypass.emergencyBypassActive, true);

// Optics edge cases: degenerate frames are rejected as GREY, never guessed.
for (const [label, frame] of [
  ['zero-size', { data: new Uint8ClampedArray(0), width: 0, height: 0 }],
  ['truncated buffer', { data: new Uint8ClampedArray(100), width: 64, height: 64 }],
  ['negative width', { data: new Uint8ClampedArray(64), width: -4, height: 4 }],
] as const) {
  const result = analysePadPixels(frame);
  assert.equal(result.captureFailed, true, `${label} frame must fail capture`);
  assert.deepEqual(result.gateFailures, ['EMPTY_FRAME'], `${label} frame gate`);
  assert.equal(result.areaCm2, null, `${label} frame must not invent an area`);
  assert.equal(result.sigmaLogArea, null);
}

// Optics gates: all-black and all-white frames fail with named gates.
const blackFrame = analysePadPixels({
  data: new Uint8ClampedArray(64 * 64 * 4).fill(0),
  width: 64,
  height: 64,
});
assert.ok(blackFrame.gateFailures.includes('TOO_DARK'));
assert.equal(blackFrame.areaCm2, null);
const whiteFrame = analysePadPixels({
  data: new Uint8ClampedArray(64 * 64 * 4).fill(255),
  width: 64,
  height: 64,
});
assert.ok(whiteFrame.gateFailures.includes('OVEREXPOSED'));
assert.ok(whiteFrame.gateFailures.includes('NO_STAIN_FOUND'));
assert.equal(whiteFrame.areaCm2, null);

// Penetration boundaries: no top stain is UNKNOWN; class edges are inclusive upward.
assert.equal(penetrationClassFromAreas(0, 0, false), null);
assert.equal(penetrationClassFromAreas(100, 15, false), 'PARTIAL');
assert.equal(penetrationClassFromAreas(100, 55, false), 'THROUGH');

// Engine labels: GREY carries no numbers; FLOOR is labelled and unbounded above.
assert.deepEqual(grey.labels, ['GREY']);
assert.equal(grey.loMl, null);
assert.equal(grey.hiMl, null);
assert.equal(grey.guarantee, false);
const zeroArea = estimatePad(padObs({ areaCm2: 0 }));
assert.equal(zeroArea.status, 'GREY', 'zero area must be GREY, never a zero estimate');
assert.equal(zeroArea.loMl, null);
assert.ok(floor.labels.includes('FLOOR'));
assert.equal(floor.floorOnly, true);
assert.ok(floor.loMl !== null && floor.loMl > 0);

console.log('All AuraPPH mobile tests passed.');
console.log(`demo areas: ${areas.join(', ')} cm2`);
console.log(`sample pad: ${sample.loMl?.toFixed(1)}-${sample.hiMl?.toFixed(1)} mL labels=${sample.labels.join(',')}`);
console.log(`shadow suggestion for 4 large pads: ${suggestion} (sticky stays BLUE in v1)`);
