import { AmountEngine } from './triveni/engine/amountEngine';
import {
  makeBundleRegistryKey,
  reduceClinicalState,
  type ClinicalEvent,
  type ClinicalStateSnapshot,
} from './triveni/engine/clinical';
import type {
  ClinicalState,
  PadInterval,
  PadObs,
  SessionEvaluation,
} from './triveni/engine/types';
import { DEMO_BUNDLE } from './triveni/demoBundle';
import { formatMl } from './triveni/websiteTriveni';

/**
 * Session wiring between the UI and the TRIVENI backend engine.
 *
 * v1 honesty boundary (backend DECISIONS + clinical reducer): cameraLive is
 * false, so photo estimates are shadow-only and can never change the sticky
 * clinical state. The sticky state moves only through nurse classification,
 * shock-index vitals, and emergency bypass. The shadow suggestion below is
 * display-only guidance for the nurse, labelled as such in the UI.
 */

export const CAMERA_LIVE = false;

const bundleRegistry = new Map([
  [makeBundleRegistryKey(DEMO_BUNDLE.payload.bundle_id, DEMO_BUNDLE.contentSha256), DEMO_BUNDLE],
]);

export function evaluateSession(events: readonly ClinicalEvent[]): ClinicalStateSnapshot {
  return reduceClinicalState(events, { cameraLive: CAMERA_LIVE, bundleRegistry });
}

export function estimatePad(obs: PadObs): PadInterval {
  const engine = new AmountEngine(DEMO_BUNDLE, { cameraLive: CAMERA_LIVE });
  return engine.estimatePad(obs);
}

export type ShadowSuggestion = ClinicalState | 'INSUFFICIENT';

/**
 * Display-only shadow suggestion using the Part VI trigger thresholds.
 * This never feeds the sticky state in v1; the nurse confirms escalation.
 */
export function shadowSuggestion(evaluation: SessionEvaluation | null): ShadowSuggestion {
  if (!evaluation || evaluation.supportedPadCount === 0 || evaluation.subsetLbMl === null) {
    return 'INSUFFICIENT';
  }
  const lb = evaluation.subsetLbMl;
  const ub =
    evaluation.displayFiniteUbAllowed && evaluation.sessionInterval
      ? evaluation.sessionInterval.ubMl
      : null;
  const sat = evaluation.floorPadCount;
  if (lb >= 850 || (sat >= 1 && lb >= 650)) return 'DARK_RED';
  if (lb >= 350 || (ub !== null && ub >= 500) || sat >= 4) return 'RED';
  if ((ub !== null && ub >= 300) || lb >= 200 || sat >= 2) return 'AMBER';
  return 'BLUE';
}

export interface SessionRangeDisplay {
  readonly headline: string;
  readonly detail: string;
  readonly labels: readonly string[];
}

export function sessionRangeDisplay(evaluation: SessionEvaluation | null): SessionRangeDisplay {
  if (!evaluation || evaluation.supportedPadCount === 0) {
    return {
      headline: 'No assessed pads yet',
      detail:
        evaluation && evaluation.greyPadCount > 0
          ? 'Logged pads could not be assessed (GREY). Weigh pads and use clinical judgement.'
          : 'Add a pad photo or a demo pad to see the shadow estimate.',
      labels: evaluation ? [...evaluation.labels] : [],
    };
  }

  if (evaluation.lowClusterDisplay) {
    return {
      headline: evaluation.lowClusterDisplay.lbOnlyLine ?? 'Per-pad ranges only',
      detail: evaluation.lowClusterDisplay.ubLine,
      labels: [...evaluation.labels],
    };
  }

  const interval = evaluation.sessionInterval;
  if (!interval) {
    return {
      headline: 'Session total not claimed',
      detail: 'Weigh pads and use clinical judgement.',
      labels: [...evaluation.labels],
    };
  }

  if (evaluation.displayFiniteUbAllowed) {
    return {
      headline: `${formatMl(interval.lbMl)}–${formatMl(interval.ubMl)} mL`,
      detail: `Shadow session estimate · regime ${interval.regime} · guarantee ${interval.guarantee ? 'yes' : 'no'}`,
      labels: [...evaluation.labels],
    };
  }

  return {
    headline: `At least ~${formatMl(interval.lbMl)} mL assessed`,
    detail:
      evaluation.floorPadCount > 0
        ? 'A saturated pad gives a floor only. UB not claimed: weigh pads.'
        : 'Coverage is incomplete. UB not claimed: weigh pads.',
    labels: [...evaluation.labels],
  };
}

export function padRangeLabel(interval: PadInterval): string {
  if (interval.status === 'GREY') return 'GREY — not assessed';
  if (interval.status === 'CENSORED_FLOOR') {
    return `Floor ≥ ${formatMl(interval.loMl ?? 0)} mL`;
  }
  return `${formatMl(interval.loMl ?? 0)}–${formatMl(interval.hiMl ?? 0)} mL`;
}

let eventCounter = 0;
export function nextEventId(prefix: string): string {
  eventCounter++;
  return `${prefix}_${Date.now()}_${eventCounter}`;
}

export function padAssessedEvent(obs: PadObs): ClinicalEvent {
  return {
    type: 'PAD_ASSESSED',
    eventId: nextEventId('PAD'),
    timestampMs: Date.now(),
    padObs: obs,
    bundleId: DEMO_BUNDLE.payload.bundle_id,
    bundleSha256: DEMO_BUNDLE.contentSha256,
  };
}
