import assert from 'node:assert/strict';

import {
  analysePadImageSource,
  analysePadPixels,
  demoFrameToDataUrl,
  makeDemoPadFrame,
  penetrationClassFromAreas,
} from '../src/optics/analysePadImage';
import {
  estimatePad,
  evaluateSession,
  padAssessedEvent,
  padRangeLabel,
  sessionRangeDisplay,
  shadowSuggestion,
} from '../src/session';
import { canonicalJson, utf8Bytes } from '../src/triveni/bundle/canonicalJson';
import { DEMO_BUNDLE } from '../src/triveni/demoBundle';
import {
  classifyStateByMidpoint,
  computeSimulation,
  formatMl,
  rangeFromVolume,
  summariseSession,
} from '../src/triveni/websiteTriveni';
import { SeededRng } from '../src/triveni/engine/rng';
import { clopperPearsonUpperBound, studentTCdf } from '../src/triveni/engine/stats';
import { computeMassBoundMode, validateMassUnlockEvidence } from '../src/triveni/resonance/shadow';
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
const blankData = new Uint8ClampedArray(64 * 64 * 4).fill(240);
for (let i = 3; i < blankData.length; i += 4) blankData[i] = 255;
const blank = analysePadPixels({
  data: blankData,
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
// (Opaque alpha set explicitly: transparent pixels are invalid data now.)
const blackData = new Uint8ClampedArray(64 * 64 * 4).fill(0);
for (let i = 3; i < blackData.length; i += 4) blackData[i] = 255;
const blackFrame = analysePadPixels({
  data: blackData,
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

// Canonical JSON: valid payloads serialize byte-identically to the backend
// (sorted keys, -0 normalized, undefined object properties omitted).
assert.equal(canonicalJson({ b: 1, a: { d: 4, c: 3 } }), '{"a":{"c":3,"d":4},"b":1}');
assert.equal(canonicalJson([3, 1, 2]), '[3,1,2]');
assert.equal(canonicalJson({ v: -0, gone: undefined }), '{"v":0}');
assert.equal(canonicalJson(null), 'null');
assert.deepEqual([...utf8Bytes('{"a":1}')], [...new TextEncoder().encode('{"a":1}')]);

// Canonical JSON hardening (parity with backend): non-plain objects must not
// silently serialize as {} into a signed payload, and cycles fail clearly
// instead of overflowing the stack.
assert.throws(() => canonicalJson({ at: new Date(0) }), /non-plain object: Date/);
assert.throws(() => canonicalJson(new Map([['a', 1]])), /non-plain object: Map/);
assert.throws(() => canonicalJson(new Set([1])), /non-plain object: Set/);
class Widget {
  x = 1;
}
assert.throws(() => canonicalJson(new Widget()), /non-plain object: Widget/);
const cyclic: Record<string, unknown> = { a: 1 };
cyclic.self = cyclic;
assert.throws(() => canonicalJson(cyclic), /circular/);
const cyclicArr: unknown[] = [1];
cyclicArr.push(cyclicArr);
assert.throws(() => canonicalJson(cyclicArr), /circular/);

// Null-prototype objects and shared (non-circular) references stay valid.
const bare = Object.create(null) as Record<string, unknown>;
bare.b = 2;
bare.a = 1;
assert.equal(canonicalJson(bare), '{"a":1,"b":2}');
const shared = { v: 1 };
assert.equal(canonicalJson({ x: shared, y: shared }), '{"x":{"v":1},"y":{"v":1}}');

// Backend parity: fail-closed validation in the vendored TRIVENI copy.
// NaN held-out evidence must never unlock bound mode (NaN comparisons are
// false, so this used to pass), and invalid stats/RNG arguments throw
// instead of returning plausible wrong numbers.
const nanEvidence = validateMassUnlockEvidence({
  unlocked: true,
  requestedMode: 'BOUND',
  unlockEvidence: {
    boundModeBenchPads: 60,
    boundModeUbViolations: 0,
    heldOutClusterCount: NaN,
    heldOutClusterCoverage: NaN,
    heldOutClusterValidated: true,
    clinicianSignOffId: 'signoff-1',
  },
});
assert.equal(nanEvidence.boundUnlocked, false);
const nanBound = computeMassBoundMode({
  muA: Math.log(60),
  sA: 0.25,
  qArea: 1.64,
  loAreaMl: 30,
  hiAreaMl: 200,
  massObs: {
    ellM: Math.log(80),
    sM: 0.2,
    deltaMassGrams: 80,
    sigmaDeltaMassGrams: 16,
    frequencyHz: 120,
    sigmaFrequencyHz: 1,
    emptyRigCheckPassed: true,
  },
  qMass: NaN,
});
assert.equal(nanBound.applicable, false);
assert.ok(nanBound.hiMl === null || Number.isFinite(nanBound.hiMl));
assert.throws(() => clopperPearsonUpperBound(0, 60, 2));
assert.throws(() => studentTCdf(NaN, 5));
assert.throws(() => new SeededRng(NaN));
assert.throws(() => new SeededRng(1).uniform(3, -2));

// Optics fail-closed: NaN/fractional dimensions are EMPTY_FRAME (never NaN
// metrics), and unknown penetration areas stay UNKNOWN instead of THROUGH.
for (const frame of [
  { data: new Uint8ClampedArray(64), width: NaN, height: NaN },
  { data: new Uint8ClampedArray(10000).fill(200), width: 10.5, height: 10 },
  { data: new Uint8ClampedArray(64), width: Infinity, height: 4 },
]) {
  const result = analysePadPixels(frame);
  assert.equal(result.captureFailed, true);
  assert.deepEqual(result.gateFailures, ['EMPTY_FRAME']);
  assert.ok(Number.isFinite(result.stainFraction));
  assert.ok(Number.isFinite(result.brightness));
}
assert.equal(penetrationClassFromAreas(100, NaN, false), null);
assert.equal(penetrationClassFromAreas(NaN, 10, false), null);
assert.equal(penetrationClassFromAreas(100, -5, false), null);
assert.equal(penetrationClassFromAreas(100, 0, false), 'SHALLOW');
const nanDemo = analysePadPixels(makeDemoPadFrame(NaN));
assert.ok(Number.isFinite(nanDemo.stainFraction));

// Website parity: non-finite simulator input never renders NaN / DARK RED,
// and session summaries ignore invalid pads.
const nanSim = computeSimulation({ trueVolumeMl: NaN, lighting: 'daylight', tilted: false });
assert.ok(Number.isFinite(nanSim.lowMl) && nanSim.lowMl < nanSim.highMl);
assert.equal(nanSim.state.id, 'BLUE');
assert.equal(formatMl(Infinity), '—');
assert.equal(summariseSession([{ lowMl: NaN, highMl: 100 }], false), null);

// Optics fail-closed: corrupt plain-array channels must not slip past the
// gates. NaN brightness/blur comparisons are false, so a NaN-corrupted demo
// frame used to pass every gate and invent an area.
for (const corrupt of [NaN, 9999, -50]) {
  const demo = makeDemoPadFrame(0.34);
  const channels = Array.from(demo.data);
  for (let i = 0; i < channels.length; i += 16) channels[i] = corrupt;
  const result = analysePadPixels({ data: channels, width: demo.width, height: demo.height });
  assert.equal(result.captureFailed, true, `channel value ${corrupt} must fail capture`);
  assert.deepEqual(result.gateFailures, ['INVALID_PIXEL_DATA']);
  assert.equal(result.areaCm2, null);
  assert.equal(result.sigmaLogArea, null);
  assert.ok(Number.isFinite(result.brightness) && Number.isFinite(result.blurScore));
}
// Degenerate image-source dimensions fail closed before any canvas work.
for (const [w, h] of [[NaN, 100], [0, 100], [100, -1], [Infinity, 100]] as const) {
  const result = analysePadImageSource(null as never, w, h);
  assert.equal(result.captureFailed, true, `source ${w}x${h} must fail capture`);
  assert.deepEqual(result.gateFailures, ['EMPTY_FRAME']);
  assert.equal(result.areaCm2, null);
}

// Session display fail-closed: degenerate evaluation numbers must never
// render as BLUE / a claimed finite range / a 0 mL floor. Derived from a
// real evaluation so only the corrupted field differs.
const realEval = cleanSession.shadowEvaluation!;
assert.ok(realEval.sessionInterval !== null);
for (const badLb of [NaN, Infinity, -1]) {
  assert.equal(
    shadowSuggestion({ ...realEval, subsetLbMl: badLb }),
    'INSUFFICIENT',
    `subsetLbMl ${badLb} must not suggest a state`,
  );
}
assert.equal(shadowSuggestion({ ...realEval, supportedPadCount: NaN }), 'INSUFFICIENT');
// A corrupt floor count cannot manufacture DARK_RED; the valid LB still speaks.
assert.equal(
  shadowSuggestion({ ...realEval, subsetLbMl: 700, floorPadCount: NaN }),
  'RED',
);
// An infinite UB contradicts displayFiniteUbAllowed and is ignored, not RED.
assert.equal(
  shadowSuggestion({
    ...realEval,
    subsetLbMl: 100,
    floorPadCount: 0,
    sessionInterval: { ...realEval.sessionInterval, lbMl: 100, ubMl: Infinity },
  }),
  'BLUE',
);
for (const badInterval of [
  { ...realEval.sessionInterval, ubMl: Infinity },
  { ...realEval.sessionInterval, lbMl: NaN },
  { ...realEval.sessionInterval, lbMl: 300, ubMl: 100 },
]) {
  assert.equal(
    sessionRangeDisplay({ ...realEval, sessionInterval: badInterval }).headline,
    'Session total not claimed',
  );
}
assert.equal(padRangeLabel({ ...sample, loMl: null }), 'Range not claimed');
assert.equal(padRangeLabel({ ...sample, loMl: NaN }), 'Range not claimed');
assert.equal(padRangeLabel({ ...sample, loMl: 200, hiMl: 100 }), 'Range not claimed');
assert.equal(padRangeLabel({ ...floor, loMl: null }), 'Floor — amount not claimed');
assert.match(padRangeLabel(floor), /^Floor ≥ \d/);
assert.match(padRangeLabel(sample), /^\d+–\d+ mL$/);

// Optics fail-closed: transparent pixels are not a photographed pad. A
// fully transparent copy of a valid demo frame used to pass every gate
// and invent the same stain area from its invisible RGB channels.
for (const badAlpha of [0, 128, NaN]) {
  const demo = makeDemoPadFrame(0.34);
  const channels = Array.from(demo.data);
  for (let i = 3; i < channels.length; i += 4) channels[i] = badAlpha;
  const result = analysePadPixels({ data: channels, width: demo.width, height: demo.height });
  assert.equal(result.captureFailed, true, `alpha ${badAlpha} must fail capture`);
  assert.deepEqual(result.gateFailures, ['INVALID_PIXEL_DATA']);
  assert.equal(result.areaCm2, null);
}

// Canvas failures fail closed: in this non-browser test runtime there is
// no document, which exercises the same path as a broken source image or
// a tainted canvas (drawImage/getImageData throwing) in the browser.
const noCanvas = analysePadImageSource({} as never, 320, 240);
assert.equal(noCanvas.captureFailed, true);
assert.deepEqual(noCanvas.gateFailures, ['CANVAS_UNAVAILABLE']);
assert.equal(noCanvas.areaCm2, null);
for (const badFrame of [
  { data: new Uint8ClampedArray(0), width: 0, height: 0 },
  { data: new Uint8ClampedArray(16), width: 64, height: 64 },
  { data: new Uint8ClampedArray(64), width: 2.5, height: 4 },
]) {
  assert.equal(demoFrameToDataUrl(badFrame), '');
}

// Corrupt pad counts cannot manufacture a saturation escalation: a floor
// count above the supported pads (or fractional) is ignored, and a
// fractional supported count reads INSUFFICIENT, never a state.
assert.equal(
  shadowSuggestion({ ...realEval, subsetLbMl: 100, floorPadCount: 99 }),
  'BLUE',
);
assert.equal(
  shadowSuggestion({ ...realEval, subsetLbMl: 100, floorPadCount: 2.5 }),
  'BLUE',
);
assert.equal(
  shadowSuggestion({ ...realEval, supportedPadCount: 1.5 }),
  'INSUFFICIENT',
);
assert.equal(
  sessionRangeDisplay({ ...realEval, supportedPadCount: 0.5 }).headline,
  'No assessed pads yet',
);

// Simulator fail-closed: negative midpoints are corrupt, not BLUE; session
// sums that overflow return null instead of throwing; unrepresentable
// range volumes throw instead of rendering an infinite midpoint.
assert.throws(() => classifyStateByMidpoint(-500));
assert.equal(
  summariseSession(
    [
      { lowMl: 1e308, highMl: 1e308 },
      { lowMl: 1e308, highMl: 1e308 },
    ],
    false,
  ),
  null,
);
assert.equal(summariseSession([null as never, { lowMl: 100, highMl: 140 }], false)?.padCount, 1);
assert.throws(() => rangeFromVolume(1.7e308, 'daylight', false));
assert.ok(Number.isFinite(rangeFromVolume(500, 'dim', true).midpointMl));

console.log('All AuraPPH mobile tests passed.');
console.log(`demo areas: ${areas.join(', ')} cm2`);
console.log(`sample pad: ${sample.loMl?.toFixed(1)}-${sample.hiMl?.toFixed(1)} mL labels=${sample.labels.join(',')}`);
console.log(`shadow suggestion for 4 large pads: ${suggestion} (sticky stays BLUE in v1)`);
