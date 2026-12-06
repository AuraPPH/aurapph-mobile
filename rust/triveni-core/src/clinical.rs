//! Clinical stream: deterministic sticky state reducer.
//! v1 boundary (camera_live = false): photo estimates never move the sticky
//! state. Nurse classification, shock-index vitals and emergency bypass lead.
//! Escalation is sticky: later lower classifications never lower the state.

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum State {
    Blue,
    Amber,
    Red,
    DarkRed,
}

impl State {
    pub fn bump(self) -> State {
        match self {
            State::Blue => State::Amber,
            State::Amber => State::Red,
            State::Red => State::DarkRed,
            State::DarkRed => State::DarkRed,
        }
    }
}

#[derive(Debug, Clone)]
pub enum Event {
    NurseClassify(State),
    Vitals { heart_rate_bpm: f64, systolic_bp_mmhg: f64 },
    EmergencyBypass(State),
    PadAssessed,
}

#[derive(Debug, Clone)]
pub struct ClinicalResult {
    pub sticky_state: State,
    pub camera_candidate: State,
    pub shock_index_triggered: bool,
    pub emergency_bypass_active: bool,
}

pub fn shock_index(heart_rate_bpm: f64, systolic_bp_mmhg: f64) -> Option<f64> {
    if systolic_bp_mmhg > 0.0 && heart_rate_bpm > 0.0 {
        Some(heart_rate_bpm / systolic_bp_mmhg)
    } else {
        None
    }
}

pub fn reduce(events: &[Event], camera_live: bool) -> ClinicalResult {
    let mut sticky = State::Blue;
    let mut shock_triggered = false;
    let mut shock_applied = false;
    let mut bypass = false;
    for event in events {
        match event {
            Event::NurseClassify(s) => sticky = sticky.max(*s),
            Event::EmergencyBypass(s) => {
                sticky = sticky.max(*s);
                bypass = true;
            }
            Event::Vitals {
                heart_rate_bpm,
                systolic_bp_mmhg,
            } => {
                if let Some(si) = shock_index(*heart_rate_bpm, *systolic_bp_mmhg) {
                    if si >= 0.9 {
                        shock_triggered = true;
                        if !shock_applied {
                            sticky = sticky.bump();
                            shock_applied = true;
                        }
                    }
                }
            }
            Event::PadAssessed => {
                // Shadow-only in v1: a pad estimate alone never escalates.
                if camera_live {
                    // Reserved for the post-validation live path.
                }
            }
        }
    }
    ClinicalResult {
        sticky_state: sticky,
        camera_candidate: State::Blue,
        shock_index_triggered: shock_triggered,
        emergency_bypass_active: bypass,
    }
}

/// Shadow suggestion thresholds (display only, mirrors the app):
/// DARK_RED if LB >= 850 or (sat >= 1 and LB >= 650); RED if LB >= 350 or
/// finite UB >= 500 or sat >= 4; AMBER if finite UB >= 300 or LB >= 200 or sat >= 2.
pub fn shadow_suggestion(lo_ml: f64, hi_ml: Option<f64>, saturated_count: usize) -> Option<State> {
    if lo_ml >= 850.0 || (saturated_count >= 1 && lo_ml >= 650.0) {
        return Some(State::DarkRed);
    }
    if lo_ml >= 350.0 || hi_ml.map_or(false, |h| h >= 500.0) || saturated_count >= 4 {
        return Some(State::Red);
    }
    if hi_ml.map_or(false, |h| h >= 300.0) || lo_ml >= 200.0 || saturated_count >= 2 {
        return Some(State::Amber);
    }
    Some(State::Blue)
}
