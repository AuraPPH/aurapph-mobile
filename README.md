# AuraPPH Mobile — Health Hackathon APK

Offline Android prototype for AuraPPH: postpartum haemorrhage (PPH) blood-loss
estimation from a photo of a used maternity pad, for nurses and ASHA/ANM
workers in low-resource settings.

Built for **Health Hackathon 3.0 — VIT Bhopal × Johns Hopkins University,
Jan 27–29, 2027**.
Team: Shagun · Kislay Kumar · Snehil Sahay · Kartikey Singh (Lead) · Dhyey Patel

> **Student research prototype. Not a certified medical device. Does not
> replace clinical judgement.** Bench validation is planned; clinical testing
> has not started. This build uses a **synthetic** calibration bundle, so every
> range is a prototype estimate — not a real measurement.

## What the app does

1. **Add pad photo** — take a photo, choose one, or use a demo pad. The photo
   is analysed on the phone (stain area, blood signal, capture-quality gates)
   and deleted after logging. Failed captures are rejected as **GREY**, never
   guessed.
2. **Confirm** — flip the pad (penetration: top only / some through / fully
   through) and saturation. "Not sure" counts as saturated: floor only, never
   a finite upper bound.
3. **Clinical ledger** — every pad is one entry. The TRIVENI AmountEngine
   returns a blood-loss **range** with tier labels (GUARANTEED / PARAMETRIC /
   FLOOR / GREY) and guarantee flags. A finite session upper bound is shown
   only when every pad is assessed and non-saturated; otherwise the app says
   "UB not claimed: weigh pads."
4. **Nurse-led alert state** — BLUE / AMBER / RED / DARK RED (there is
   deliberately no "safe" state). In v1 the camera is **shadow-only**: photo
   estimates never change the sticky alert state. The nurse confirms
   escalation; shock-index vitals (HR ÷ systolic BP ≥ 0.9) escalate once;
   emergency bypass goes straight to RED / DARK RED.
5. **E-MOTIVE checklist** — uterine massage, oxytocin, TXA within 3 hours,
   IV fluids, examine, call/refer. English and Hindi throughout.

## Privacy by architecture

- No servers, no network calls. The APK requests **CAMERA** and **VIBRATE**
  only; `INTERNET` and `ACCESS_NETWORK_STATE` are removed in the manifest
  (`tools:node="remove"`) and CI fails the build if INTERNET appears in the
  packaged APK.
- Photos live in memory only and are discarded after computation. Only
  numeric ledger entries persist on the phone (local storage), deletable
  anytime with **Reset ledger**. `allowBackup` is false.

## How it is built

- React + TypeScript + Vite + Tailwind CSS v4, wrapped with Capacitor
  (`org.aurapph.field`). The UI reuses the AuraPPH website design system
  (canvas `#F4F2EC`, hairline grid, Newsreader / IBM Plex type stack, flat
  Swiss clinical-industrial layout).
- The TRIVENI engine code (`src/triveni/`) is copied from
  `AuraPPH/aurapph-triveni-backend` (AmountEngine, clinical reducer, bundle
  loader, calibration pipeline, resonance shadow). **Keep this repository
  private** — the backend source repo is private.
- `src/optics/analysePadImage.ts` is the v1 capture layer: deterministic
  stain segmentation and quality gates producing `PadObs` features
  (`areaCm2`, `sigmaLogArea`, `fStratum`, saturation flags) for the engine.
  ArUco rectification and flash-pair spectroscopy are future work.
- `scripts/generate-demo-bundle.ts` runs the synthetic bench pipeline,
  signs the bundle (ECDSA P-256), verifies it through `BundleLoader`, and
  writes `src/triveni/demoBundle.json` (`SYNTHETIC_PLUMBING`).

## Run and test

```bash
npm install --legacy-peer-deps
npm test          # optics + engine + clinical v1 boundary tests
npm run lint      # typecheck
npm run build     # web build
npm run generate-bundle   # regenerate the synthetic demo bundle
```

## Build the APK

This repository belongs in the **AuraPPH org** as the private repo
`AuraPPH/aurapph-mobile` (see `ORG_ACCESS_REQUEST.md`). GitHub Actions
(`.github/workflows/build-apk.yml`) runs on every push to `main` and on
manual dispatch: Node 24, Java 21, tests, typecheck, web build, Capacitor
sync, `assembleDebug` plus `assembleRelease`, then an `aapt` permission
check that fails if `INTERNET` is present in any APK.

Artifacts:

- `aurapph-android-apk` — installable debug-signed demo APK for hackathon
  testing and judging.
- `aurapph-android-release-apk` — signed release APK, produced only when
  the org keystore secrets are set (see `PRODUCTION_READINESS.md`).

Install on an Android 8+ phone (allow installs from your file manager /
browser when prompted). Production status and remaining validation gates are
tracked in `PRODUCTION_READINESS.md`.

## Demo script for judges (2 minutes)

1. Open the app — BLUE state, "below threshold so far — keep monitoring."
2. **Add pad photo → Demo · medium stain** → photo check shows stain area →
   flip confirmation → **Log pad**. The shadow range appears with tier labels.
3. Add **Demo · large stain** twice more. The shadow suggestion rises; the
   alert state stays BLUE because v1 is shadow-only — the nurse leads.
4. **Nurse: review escalation → RED.** The E-MOTIVE checklist opens.
5. **Vitals:** HR 120, systolic 100 → shock index 1.20 → state escalates.
6. **How it works** — privacy (no INTERNET permission), honest validation
   status, and the synthetic bundle ID.
