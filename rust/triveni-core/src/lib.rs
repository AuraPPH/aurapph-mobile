//! TRIVENI core (Rust): the three streams of AuraPPH.
//! OPTICS (indices) -> AMOUNT (range) -> CLINICAL (sticky states).
//! Deterministic, allocation-light, no network, no global state.
//! The TypeScript engine remains the reference until bench parity is proven
//! on real pad photographs; this crate is the production migration target
//! for the native Android shell (Kotlin + Camera2 + Rust core via JNI/UniFFI).

pub mod amount;
pub mod clinical;
pub mod optics;
pub mod strata;

pub use amount::{
    aggregate_session, cluster_quantile, estimate_pad, FStratum, PadInterval, PadObs, PadStatus,
    Penetration, Saturation, SessionInterval,
};
pub use clinical::{reduce, shadow_suggestion, shock_index, ClinicalResult, Event, State};
pub use optics::{analyse_rgba, penetration_class, OpticsResult};

/// C ABI for the Android JNI bridge: estimate one pad's range.
/// Returns 0 = assessed (lo/hi written), 1 = censored floor (lo written,
/// hi = +inf), 2 = grey. Saturation: 0 no, 1 yes, 2 ambiguous.
#[no_mangle]
pub extern "C" fn triveni_estimate_pad(
    penetration: i32,
    f_stratum: i32,
    area_cm2: f64,
    sigma_log_area: f64,
    capture_failed: i32,
    saturation: i32,
    lo_out: *mut f64,
    hi_out: *mut f64,
) -> i32 {
    let penetration = match penetration {
        0 => Penetration::Shallow,
        2 => Penetration::Through,
        _ => Penetration::Partial,
    };
    let f_stratum = match f_stratum {
        0 => FStratum::Low,
        2 => FStratum::High,
        _ => FStratum::Mid,
    };
    let saturation = match saturation {
        1 => Saturation::Yes,
        2 => Saturation::Ambiguous,
        _ => Saturation::No,
    };
    let obs = PadObs {
        pad_id: "jni".to_string(),
        penetration,
        f_stratum,
        area_cm2: Some(area_cm2),
        sigma_log_area: Some(sigma_log_area),
        capture_failed: capture_failed != 0,
        nurse_saturated: saturation,
        optics_saturated: Saturation::No,
    };
    let result = estimate_pad(&obs, 0.10);
    unsafe {
        if !lo_out.is_null() {
            *lo_out = result.lo_ml.unwrap_or(f64::NAN);
        }
        if !hi_out.is_null() {
            *hi_out = result.hi_ml.unwrap_or(f64::NAN);
        }
    }
    match result.status {
        PadStatus::Assessed => 0,
        PadStatus::CensoredFloor => 1,
        PadStatus::Grey => 2,
    }
}
