use std::time::Instant;
use triveni_core::amount::{estimate_pad, FStratum, PadObs, Penetration, Saturation};
use triveni_core::optics::analyse_rgba;

fn main() {
    let obs = PadObs {
        pad_id: "P1".to_string(),
        penetration: Penetration::Partial,
        f_stratum: FStratum::High,
        area_cm2: Some(55.0),
        sigma_log_area: Some(0.05),
        capture_failed: false,
        nurse_saturated: Saturation::No,
        optics_saturated: Saturation::No,
    };
    let n = 200_000;
    let start = Instant::now();
    let mut acc = 0.0;
    for _ in 0..n {
        let r = estimate_pad(&obs, 0.10);
        acc += r.lo_ml.unwrap_or(0.0);
    }
    let elapsed = start.elapsed();
    println!(
        "estimate_pad: {} calls in {:?} ({:.0} ns/call), acc={:.1}",
        n,
        elapsed,
        elapsed.as_nanos() as f64 / n as f64,
        acc
    );

    let (w, h) = (512usize, 512usize);
    let mut px = vec![240u8; w * h * 4];
    for y in 150..360 {
        for x in 150..360 {
            let i = (y * w + x) * 4;
            px[i] = 150;
            px[i + 1] = 40;
            px[i + 2] = 40;
        }
    }
    let frames = 200;
    let start = Instant::now();
    let mut area = 0.0;
    for _ in 0..frames {
        area += analyse_rgba(&px, w, h, 240.0).area_cm2.unwrap_or(0.0);
    }
    let elapsed = start.elapsed();
    println!(
        "analyse_rgba 512x512: {} frames in {:?} ({:.2} ms/frame), area={:.1}",
        frames,
        elapsed,
        elapsed.as_millis() as f64 / frames as f64,
        area
    );
}
