//! Amount stream: stain area x penetration x bench calibration -> per-pad range.
//! Faithful port of the TypeScript AmountEngine area arm (Part VII §1, §3):
//!   mu_A = alpha_g + beta_g * ln(a) + delta_f
//!   s_A^2 = s_tab^2 + beta_g^2 * sigma_logArea^2 + s_param^2
//!   [L, H] = exp(mu_A -+ q * s_A)
//! Saturation (nurse or optics, incl. AMBIGUOUS) -> CENSORED_FLOOR, H = +inf.
//! Failed captures and invalid area/sigma -> GREY. No default sigma, ever.

use crate::strata::{Stratum, STRATA};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Penetration {
    Shallow,
    Partial,
    Through,
}

impl Penetration {
    pub fn as_str(&self) -> &'static str {
        match self {
            Penetration::Shallow => "SHALLOW",
            Penetration::Partial => "PARTIAL",
            Penetration::Through => "THROUGH",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FStratum {
    Low,
    Mid,
    High,
}

impl FStratum {
    pub fn as_str(&self) -> &'static str {
        match self {
            FStratum::Low => "LOW",
            FStratum::Mid => "MID",
            FStratum::High => "HIGH",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Saturation {
    No,
    Yes,
    Ambiguous,
}

#[derive(Debug, Clone)]
pub struct PadObs {
    pub pad_id: String,
    pub penetration: Penetration,
    pub f_stratum: FStratum,
    pub area_cm2: Option<f64>,
    pub sigma_log_area: Option<f64>,
    pub capture_failed: bool,
    pub nurse_saturated: Saturation,
    pub optics_saturated: Saturation,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PadStatus {
    Assessed,
    CensoredFloor,
    Grey,
}

#[derive(Debug, Clone)]
pub struct PadInterval {
    pub pad_id: String,
    pub status: PadStatus,
    pub lo_ml: Option<f64>,
    pub hi_ml: Option<f64>,
    pub guarantee: bool,
    pub tier: &'static str,
}

fn lookup(penetration: Penetration, f: FStratum) -> Option<&'static Stratum> {
    STRATA
        .iter()
        .find(|s| s.penetration == penetration.as_str() && s.f_stratum == f.as_str())
}

/// Cluster quantile (Part VII §3): empirical conformal when the rank fits,
/// otherwise parametric Student-t. Returns (q, guarantee, tier).
pub fn cluster_quantile(alpha: f64, scores: &[f64; 9]) -> Option<(f64, bool, &'static str)> {
    let l = 9.0_f64;
    if !(alpha > 0.0 && alpha < 1.0) {
        return None;
    }
    let rank = ((1.0 - alpha) * (l + 1.0) - 1e-12).ceil();
    if rank >= 1.0 && rank <= l {
        let q = scores[(rank as usize) - 1];
        if q.is_finite() && q > 0.0 {
            return Some((q, true, "GUARANTEED"));
        }
        return None;
    }
    let df = l - 1.0;
    let t = student_t_quantile(1.0 - alpha / 2.0, df);
    let multiplier = t * (1.0 + 1.0 / l).sqrt();
    let sum_sq: f64 = scores.iter().map(|z| z * z).sum();
    let scale = (sum_sq / df).sqrt().max(1.0);
    Some((multiplier * scale, false, "PARAMETRIC"))
}

fn ln_gamma(x: f64) -> f64 {
    // Lanczos approximation.
    const C: [f64; 6] = [
        76.18009172947146,
        -86.50532032941677,
        24.01409824083091,
        -1.231739572450155,
        0.001208650973866179,
        -0.000005395239384953,
    ];
    let mut y = x;
    let mut tmp = x + 5.5;
    tmp -= (x + 0.5) * tmp.ln();
    let mut ser = 1.000000000190015;
    for c in C {
        y += 1.0;
        ser += c / y;
    }
    -tmp + (2.5066282746310005 * ser / x).ln()
}

fn betacf(a: f64, b: f64, x: f64) -> f64 {
    let (mut c, mut d) = (1.0_f64, 1.0 - (a + b) * x / (a + 1.0));
    if d.abs() < 1e-30 {
        d = 1e-30;
    }
    d = 1.0 / d;
    let mut h = d;
    for m in 1..200 {
        let m = m as f64;
        let aa = m * (b - m) * x / ((a + 2.0 * m - 1.0) * (a + 2.0 * m));
        d = 1.0 + aa * d;
        if d.abs() < 1e-30 {
            d = 1e-30;
        }
        c = 1.0 + aa / c;
        if c.abs() < 1e-30 {
            c = 1e-30;
        }
        d = 1.0 / d;
        h *= d * c;
        let aa = -(a + m) * (a + b + m) * x / ((a + 2.0 * m) * (a + 2.0 * m + 1.0));
        d = 1.0 + aa * d;
        if d.abs() < 1e-30 {
            d = 1e-30;
        }
        c = 1.0 + aa / c;
        if c.abs() < 1e-30 {
            c = 1e-30;
        }
        d = 1.0 / d;
        let del = d * c;
        h *= del;
        if (del - 1.0).abs() < 3e-7 {
            break;
        }
    }
    h
}

fn betai(a: f64, b: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x >= 1.0 {
        return 1.0;
    }
    let bt = (ln_gamma(a + b) - ln_gamma(a) - ln_gamma(b) + a * x.ln() + b * (1.0 - x).ln()).exp();
    if x < (a + 1.0) / (a + b + 2.0) {
        bt * betacf(a, b, x) / a
    } else {
        1.0 - bt * betacf(b, a, 1.0 - x) / b
    }
}

fn student_t_cdf(t: f64, df: f64) -> f64 {
    let x = df / (df + t * t);
    let ib = betai(df / 2.0, 0.5, x);
    if t >= 0.0 {
        1.0 - 0.5 * ib
    } else {
        0.5 * ib
    }
}

/// Inverse Student-t CDF by bisection (deterministic, allocation-free).
pub fn student_t_quantile(p: f64, df: f64) -> f64 {
    let (mut lo, mut hi) = (-100.0_f64, 100.0_f64);
    for _ in 0..100 {
        let mid = 0.5 * (lo + hi);
        if student_t_cdf(mid, df) < p {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    0.5 * (lo + hi)
}

fn grey(pad_id: &str) -> PadInterval {
    PadInterval {
        pad_id: pad_id.to_string(),
        status: PadStatus::Grey,
        lo_ml: None,
        hi_ml: None,
        guarantee: false,
        tier: "UNSUPPORTED",
    }
}

pub fn estimate_pad(obs: &PadObs, alpha: f64) -> PadInterval {
    if obs.capture_failed {
        return grey(&obs.pad_id);
    }
    let stratum = match lookup(obs.penetration, obs.f_stratum) {
        Some(s) => s,
        None => return grey(&obs.pad_id),
    };
    let saturated = obs.nurse_saturated != Saturation::No || obs.optics_saturated != Saturation::No;
    if saturated {
        let tier = cluster_quantile(alpha, &stratum.cluster_scores)
            .map(|(_, _, t)| t)
            .unwrap_or("UNSUPPORTED");
        return PadInterval {
            pad_id: obs.pad_id.clone(),
            status: PadStatus::CensoredFloor,
            lo_ml: Some(stratum.floor_ml),
            hi_ml: Some(f64::INFINITY),
            guarantee: false,
            tier,
        };
    }
    let (area, sigma) = match (obs.area_cm2, obs.sigma_log_area) {
        (Some(a), Some(s)) if a.is_finite() && a > 0.0 && s.is_finite() && s > 0.0 => (a, s),
        _ => return grey(&obs.pad_id),
    };
    let (q, guarantee, tier) = match cluster_quantile(alpha, &stratum.cluster_scores) {
        Some(v) => v,
        None => return grey(&obs.pad_id),
    };
    let mu = stratum.alpha_g + stratum.beta_g * area.ln() + stratum.delta_f;
    let s = (stratum.s_tab * stratum.s_tab
        + stratum.beta_g * stratum.beta_g * sigma * sigma
        + stratum.s_param * stratum.s_param)
        .sqrt();
    PadInterval {
        pad_id: obs.pad_id.clone(),
        status: PadStatus::Assessed,
        lo_ml: Some((mu - q * s).exp()),
        hi_ml: Some((mu + q * s).exp()),
        guarantee,
        tier,
    }
}

#[derive(Debug, Clone)]
pub struct SessionInterval {
    pub lo_ml: f64,
    pub hi_ml: Option<f64>,
    pub display_finite_ub_allowed: bool,
    pub coverage_complete: bool,
    pub pads: Vec<PadInterval>,
}

/// Session aggregation: latest event per padId wins; LB sums assessed+floor
/// lows; a finite UB is claimed only when every pad is assessed.
pub fn aggregate_session(obs_list: &[PadObs], alpha: f64) -> SessionInterval {
    let mut deduped: Vec<&PadObs> = Vec::new();
    for obs in obs_list {
        if let Some(slot) = deduped.iter_mut().find(|o| o.pad_id == obs.pad_id) {
            *slot = obs;
        } else {
            deduped.push(obs);
        }
    }
    let pads: Vec<PadInterval> = deduped.iter().map(|o| estimate_pad(o, alpha)).collect();
    let lo_ml: f64 = pads.iter().filter_map(|p| p.lo_ml).sum();
    let all_assessed = !pads.is_empty() && pads.iter().all(|p| p.status == PadStatus::Assessed);
    let any_grey = pads.iter().any(|p| p.status == PadStatus::Grey);
    let hi_ml = if all_assessed {
        Some(pads.iter().filter_map(|p| p.hi_ml).sum())
    } else {
        None
    };
    SessionInterval {
        lo_ml,
        hi_ml,
        display_finite_ub_allowed: all_assessed,
        coverage_complete: !any_grey,
        pads,
    }
}
