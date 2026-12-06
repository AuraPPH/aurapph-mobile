# triveni-core (Rust)

Production migration target for the TRIVENI engine. The TypeScript engine
in `src/triveni/` remains the reference implementation until bench parity
is proven on real pad photographs; this crate ports its mathematics
faithfully and adds the TRIVENI Stream-1 optics indices.

## Modules

- `optics` — BSI (green-minus-red absorbance vs the pad's clean margin),
  specular pooling fraction, penetration ratio, capture gates.
- `amount` — per-pad range `[L, H]` from stain area x penetration x bench
  strata (Part VII formulas), cluster quantile (empirical conformal /
  parametric Student-t), CENSORED_FLOOR on saturation, GREY on failed
  captures, session aggregation with finite-UB honesty rules.
- `clinical` — sticky state reducer (nurse / shock index / bypass lead;
  camera shadow-only while `camera_live = false`), shadow suggestion.
- `strata` — generated from `src/triveni/demoBundle.json` (synthetic bench
  bundle). Regenerate when the real bench bundle replaces it.

## Verify

```bash
cargo test --release    # parity tests vs the TypeScript reference
cargo run --release --bin bench
```

Parity anchor: area 55 cm2, PARTIAL, HIGH -> [50.0, 157.6] mL GUARANTEED,
matching the TypeScript engine's sample pad.

## Android integration

The crate builds `rlib` + `cdylib` + `staticlib` and exposes a C ABI
(`triveni_estimate_pad`) for the JNI bridge. Production shell plan (locked
TRIVENI stack): Kotlin + Camera2 (RAW, locked exposure/WB, flash pair) +
OpenCV ArUco + Room ledger, calling this core through JNI/UniFFI. The
Capacitor app remains the hackathon demo shell until the native shell
passes the Stage-0 Camera2 go/no-go on target phones.

## Honest limits

Rust makes the maths faster and memory-safe; it does not make the
calibration real. The strata are synthetic (`SYNTHETIC_PLUMBING`) until the
bench pilot replaces them with weighed-truth calibration, and the camera
stays shadow-only until validation gates pass.
