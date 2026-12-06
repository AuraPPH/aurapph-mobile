use triveni_core::amount::{aggregate_session, estimate_pad, FStratum, PadObs, PadStatus, Penetration, Saturation};
use triveni_core::clinical::{reduce, Event, State};
use triveni_core::optics::{analyse_rgba, penetration_class};

fn obs(area: f64, penetration: Penetration, f: FStratum) -> PadObs {
    PadObs {
        pad_id: "P1".to_string(),
        penetration,
        f_stratum: f,
        area_cm2: Some(area),
        sigma_log_area: Some(0.05),
        capture_failed: false,
        nurse_saturated: Saturation::No,
        optics_saturated: Saturation::No,
    }
}

#[test]
fn sample_pad_matches_typescript_reference() {
    // TS reference: area 55, PARTIAL, HIGH -> [50.0, 157.6] mL GUARANTEED.
    let r = estimate_pad(&obs(55.0, Penetration::Partial, FStratum::High), 0.10);
    assert_eq!(r.status, PadStatus::Assessed);
    assert!(r.guarantee);
    let lo = r.lo_ml.unwrap();
    let hi = r.hi_ml.unwrap();
    assert!((lo - 50.0).abs() < 3.0, "lo {lo}");
    assert!((hi - 157.6).abs() < 8.0, "hi {hi}");
}

#[test]
fn saturated_pad_is_floor_only() {
    let mut o = obs(55.0, Penetration::Partial, FStratum::High);
    o.optics_saturated = Saturation::Ambiguous;
    let r = estimate_pad(&o, 0.10);
    assert_eq!(r.status, PadStatus::CensoredFloor);
    assert_eq!(r.hi_ml, Some(f64::INFINITY));
    assert!(!r.guarantee);
}

#[test]
fn failed_capture_is_grey() {
    let mut o = obs(55.0, Penetration::Partial, FStratum::High);
    o.capture_failed = true;
    o.area_cm2 = None;
    o.sigma_log_area = None;
    assert_eq!(estimate_pad(&o, 0.10).status, PadStatus::Grey);
}

#[test]
fn session_finite_ub_only_when_all_assessed() {
    let clean = aggregate_session(
        &[obs(55.0, Penetration::Partial, FStratum::High), obs(65.0, Penetration::Through, FStratum::Mid)],
        0.10,
    );
    assert!(clean.display_finite_ub_allowed);
    assert!(clean.hi_ml.is_some());

    let mut floor_obs = obs(55.0, Penetration::Partial, FStratum::High);
    floor_obs.pad_id = "P2".to_string();
    floor_obs.optics_saturated = Saturation::Ambiguous;
    let floored = aggregate_session(&[floor_obs], 0.10);
    assert!(!floored.display_finite_ub_allowed);
    assert!(floored.hi_ml.is_none());
}

#[test]
fn clinical_sticky_shock_and_bypass() {
    let camera_only = reduce(&[Event::PadAssessed], false);
    assert_eq!(camera_only.sticky_state, State::Blue);
    assert_eq!(camera_only.camera_candidate, State::Blue);

    let escalated = reduce(
        &[
            Event::NurseClassify(State::Amber),
            Event::Vitals { heart_rate_bpm: 120.0, systolic_bp_mmhg: 100.0 },
            Event::NurseClassify(State::Blue),
        ],
        false,
    );
    assert!(escalated.shock_index_triggered);
    assert_eq!(escalated.sticky_state, State::Red);

    let bypass = reduce(
        &[Event::EmergencyBypass(State::Red), Event::NurseClassify(State::Blue)],
        false,
    );
    assert_eq!(bypass.sticky_state, State::Red);
    assert!(bypass.emergency_bypass_active);
}

#[test]
fn optics_bsi_and_penetration() {
    // 100x100 frame: white pad, red stain block in the centre.
    let (w, h) = (100usize, 100usize);
    let mut px = vec![240u8; w * h * 4];
    for y in 30..70 {
        for x in 30..70 {
            let i = (y * w + x) * 4;
            px[i] = 150;
            px[i + 1] = 40;
            px[i + 2] = 40;
            px[i + 3] = 255;
        }
    }
    let r = analyse_rgba(&px, w, h, 240.0);
    assert!(r.gate_failure.is_none(), "gate {:?}", r.gate_failure);
    assert!(r.bsi_mean > 0.5, "bsi {}", r.bsi_mean);
    let area = r.area_cm2.unwrap();
    assert!((area - 38.4).abs() < 4.0, "area {area}");

    assert_eq!(penetration_class(100.0, 10.0, false), Some(Penetration::Shallow));
    assert_eq!(penetration_class(100.0, 40.0, false), Some(Penetration::Partial));
    assert_eq!(penetration_class(100.0, 80.0, false), Some(Penetration::Through));
    assert_eq!(penetration_class(100.0, 80.0, true), None);
}
