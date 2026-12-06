//! Optics stream (TRIVENI Stream 1): indices only, never a volume.
//! - BSI (Blood-Signal Index): per-pixel absorbance A = -ln(channel / clean)
//!   referenced to the pad's own clean margin; green-minus-red differential
//!   tracks the haemoglobin signature (Hb absorbs ~170x more at 542 nm than
//!   at 660 nm) and separates blood from urine / amniotic fluid.
//! - Specular Pooling Index: clipped-highlight fraction (free fluid signal).
//! - Penetration Ratio: underside / top stain area -> penetration class.
//! Capture gates void bad photos (GREY) instead of guessing.

use crate::amount::{FStratum, Penetration};

#[derive(Debug, Clone)]
pub struct OpticsResult {
    pub area_cm2: Option<f64>,
    pub stain_fraction: f64,
    pub bsi_mean: f64,
    pub specular_fraction: f64,
    pub f_stratum: FStratum,
    pub sigma_log_area: f64,
    pub saturated_ambiguous: bool,
    pub gate_failure: Option<&'static str>,
}

fn median(values: &mut [f64]) -> f64 {
    if values.is_empty() {
        return 255.0;
    }
    values.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    values[values.len() / 2]
}

/// Analyse an RGBA frame. `reference_area_cm2` is the pad reference area the
/// frame covers (from ArUco scale in production; 240 cm2 pad reference in v1).
pub fn analyse_rgba(pixels: &[u8], width: usize, height: usize, reference_area_cm2: f64) -> OpticsResult {
    let total = width.saturating_mul(height);
    if total == 0 || pixels.len() < total * 4 {
        return OpticsResult {
            area_cm2: None,
            stain_fraction: 0.0,
            bsi_mean: 0.0,
            specular_fraction: 0.0,
            f_stratum: FStratum::Low,
            sigma_log_area: 0.12,
            saturated_ambiguous: false,
            gate_failure: Some("FRAMING_FAILED"),
        };
    }

    // Clean-margin reference: median of border pixels.
    let mut border_r: Vec<f64> = Vec::new();
    let mut border_g: Vec<f64> = Vec::new();
    let border = 4usize.min(width / 4).max(1);
    for y in 0..height {
        for x in 0..width {
            if x < border || y < border || x >= width - border || y >= height - border {
                let i = (y * width + x) * 4;
                border_r.push(pixels[i] as f64);
                border_g.push(pixels[i + 1] as f64);
            }
        }
    }
    let clean_r = median(&mut border_r).max(1.0);
    let clean_g = median(&mut border_g).max(1.0);

    let mut lum_sum = 0.0f64;
    let mut stain_px = 0usize;
    let mut specular_px = 0usize;
    let mut bsi_sum = 0.0f64;
    for n in 0..total {
        let i = n * 4;
        let r = pixels[i] as f64;
        let g = pixels[i + 1] as f64;
        let b = pixels[i + 2] as f64;
        lum_sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if r > 245.0 && g > 245.0 && b > 245.0 {
            specular_px += 1;
        }
        // BSI = A_green - A_red = ln(R/Rclean) - ln(G/Gclean)
        let bsi = (r.max(1.0) / clean_r).ln() - (g.max(1.0) / clean_g).ln();
        if bsi > 0.30 && r > g && r > 50.0 {
            stain_px += 1;
            bsi_sum += bsi;
        }
    }

    let mean_lum = lum_sum / total as f64;
    let stain_fraction = stain_px as f64 / total as f64;
    let specular_fraction = specular_px as f64 / total as f64;
    let bsi_mean = if stain_px > 0 { bsi_sum / stain_px as f64 } else { 0.0 };

    let gate_failure = if mean_lum < 25.0 {
        Some("TOO_DARK")
    } else if mean_lum > 248.0 {
        Some("OVEREXPOSED")
    } else if stain_fraction < 0.005 {
        Some("NO_STAIN_FOUND")
    } else {
        None
    };

    let f_stratum = if bsi_mean < 0.45 {
        FStratum::Low
    } else if bsi_mean < 0.85 {
        FStratum::Mid
    } else {
        FStratum::High
    };

    let sigma_log_area = (0.03 + 0.06 * specular_fraction + 0.03 * (1.0 - stain_fraction.min(1.0))).clamp(0.03, 0.12);
    let saturated_ambiguous = stain_fraction >= 0.78 || specular_fraction >= 0.35;

    OpticsResult {
        area_cm2: if gate_failure.is_none() {
            Some((stain_fraction * reference_area_cm2).min(228.0))
        } else {
            None
        },
        stain_fraction,
        bsi_mean,
        specular_fraction,
        f_stratum,
        sigma_log_area,
        saturated_ambiguous,
        gate_failure,
    }
}

/// Penetration class from underside/top stain areas. PE-backed pads return
/// None (UNKNOWN) — never zero penetration.
pub fn penetration_class(top_area_cm2: f64, underside_area_cm2: f64, pe_backed: bool) -> Option<Penetration> {
    if pe_backed || top_area_cm2 <= 0.0 {
        return None;
    }
    let ratio = underside_area_cm2 / top_area_cm2;
    Some(if ratio < 0.15 {
        Penetration::Shallow
    } else if ratio < 0.55 {
        Penetration::Partial
    } else {
        Penetration::Through
    })
}
