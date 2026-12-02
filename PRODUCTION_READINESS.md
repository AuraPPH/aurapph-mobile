# AuraPPH Mobile — Production Readiness

This app is production-grade **engineering** for a hackathon prototype. It is
not a clinically validated medical device. The distinction matters and the
app states it on every screen.

## Done

- [x] Real TRIVENI backend wired on-device (AmountEngine, clinical reducer,
      bundle loader, calibration pipeline) — no mock volume slider math.
- [x] Deterministic pad-photo optics with capture gates: failed captures are
      GREY, saturated pads are floor-only, finite session upper bounds are
      shown only when every pad is assessed.
- [x] v1 honesty boundary enforced and tested: `cameraLive=false`, so photo
      estimates are shadow-only and never move the sticky alert state. Nurse
      classification, shock-index vitals, and emergency bypass lead.
- [x] Offline privacy architecture: no network calls, photos processed in
      memory and deleted after logging, numeric-only local ledger,
      `allowBackup=false`, INTERNET permission removed in the manifest and
      verified on the packaged APK in CI.
- [x] Easy field UX: one primary action per screen, 52px+ touch targets,
      English/Hindi toggle, E-MOTIVE checklist, demo pads for judging without
      a real pad, error boundary with a restart screen.
- [x] Verification gates: optics + engine + clinical tests (`npm test`),
      TypeScript typecheck, production web build, Capacitor sync, debug and
      release Android builds in CI.
- [x] Release path: minified release build, env-based upload-keystore
      signing in CI, version 1.0.0 / versionCode 1, app id
      `org.aurapph.field`, launcher icons and splash from the design system.

## Blocked on the team, not on code

- [ ] **AuraPPH org write access.** Snehil currently has pull-only access.
      The APK build must run in the org (see `ORG_ACCESS_REQUEST.md`).
- [ ] **Upload keystore secrets** in the org repo (`AURAPPH_KEYSTORE_BASE64`,
      `AURAPPH_KEYSTORE_PASSWORD`, `AURAPPH_KEY_ALIAS`,
      `AURAPPH_KEY_PASSWORD`). Until then CI produces an installable
      debug-signed demo APK and an unsigned release compile check.
- [ ] **Bench calibration bundle.** This build ships the synthetic plumbing
      bundle (`SYNTHETIC_PLUMBING`). Before any clinical claim, run the bench
      protocol, fit the bundle with `fitCalibrationBundle` on real bench
      records, sign it with the team key, and replace
      `src/triveni/demoBundle.json` through the same verified pipeline.
- [ ] **ArUco rectification + flash/no-flash pair.** V1 optics use framing
      guidance and single-photo segmentation with conservative gates. The
      calibration-card homography and Camera2 flash pair from the design
      dossier are the next optics milestone.
- [ ] **Device testing.** Install the CI APK on a budget Android 9+ phone
      (2 GB RAM target), test camera, gallery, demo pads, vitals escalation,
      checklist, Hindi toggle, and ledger reset. Report results before the
      hackathon demo.
- [ ] **Clinical validation.** Bench validation is planned; clinical testing
      has not started. No version of this app may be presented as a real
      measurement or a certified device until that changes.

## Release checklist (org repo)

1. Create private repo `AuraPPH/aurapph-mobile`, push `main`.
2. Add the four keystore secrets (team lead generates the upload keystore
   once and stores the original offline).
3. Run the **Build AuraPPH APK** workflow manually; confirm tests, both
   builds, and the INTERNET-permission check pass.
4. Download `aurapph-android-release-apk` (signed) or
   `aurapph-android-apk` (demo), install on the test phone, run the demo
   script in `README.md`.
5. Tag the hackathon build (`v1.0.0-hackathon`) and attach the tested APK to
   the GitHub release with the honest-status note.
