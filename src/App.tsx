import { Haptics } from '@capacitor/haptics';
import {
  Activity,
  Camera,
  ClipboardCheck,
  HeartPulse,
  Info,
  RotateCcw,
  Siren,
  Stethoscope,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { AddPad } from './components/AddPad';
import {
  estimatePad,
  evaluateSession,
  nextEventId,
  padAssessedEvent,
  padRangeLabel,
  sessionRangeDisplay,
  shadowSuggestion,
} from './session';
import { DEMO_BUNDLE } from './triveni/demoBundle';
import type { ClinicalEvent } from './triveni/engine/clinical';
import type { ClinicalState, PadObs } from './triveni/engine/types';
import {
  ALERT_STATES,
  EMOTIVE_CHECKLIST,
  formatMl,
  type LanguageCode,
} from './triveni/websiteTriveni';

type Screen = 'session' | 'addPad' | 'vitals' | 'assess' | 'checklist' | 'about';

const STORAGE_KEY = 'aurapph.session.v1';

interface StoredSession {
  events: ClinicalEvent[];
  checked: Record<string, boolean>;
  lang: LanguageCode;
}

function loadStored(): StoredSession {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { events: [], checked: {}, lang: 'en' };
    const parsed = JSON.parse(raw) as StoredSession;
    return {
      events: Array.isArray(parsed.events) ? parsed.events : [],
      checked: parsed.checked ?? {},
      lang: parsed.lang === 'hi' ? 'hi' : 'en',
    };
  } catch {
    return { events: [], checked: {}, lang: 'en' };
  }
}

export default function App() {
  const [stored] = useState<StoredSession>(loadStored);
  const [events, setEvents] = useState<ClinicalEvent[]>(stored.events);
  const [checked, setChecked] = useState<Record<string, boolean>>(stored.checked);
  const [lang, setLang] = useState<LanguageCode>(stored.lang);
  const [screen, setScreen] = useState<Screen>('session');
  const [toast, setToast] = useState<string | null>(null);
  const [resetArmed, setResetArmed] = useState(false);
  const [hr, setHr] = useState('');
  const [sbp, setSbp] = useState('');

  const t = (en: string, hi: string) => (lang === 'hi' ? hi : en);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ events, checked, lang }));
    } catch {
      // Ledger persistence is best-effort; the session still works in memory.
    }
  }, [events, checked, lang]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(id);
  }, [toast]);

  const snapshot = useMemo(() => evaluateSession(events), [events]);
  const evaluation = snapshot.shadowEvaluation;
  const range = useMemo(() => sessionRangeDisplay(evaluation), [evaluation]);
  const suggestion = useMemo(() => shadowSuggestion(evaluation), [evaluation]);
  const stickyMeta = ALERT_STATES[snapshot.stickyState];

  const padEvents = useMemo(
    () => events.filter((e): e is Extract<ClinicalEvent, { type: 'PAD_ASSESSED' }> => e.type === 'PAD_ASSESSED'),
    [events],
  );
  const padIntervals = useMemo(() => padEvents.map((e) => estimatePad(e.padObs)), [padEvents]);

  const showToast = (message: string) => setToast(message);

  const vibrate = () => {
    void Haptics.vibrate({ duration: 300 }).catch(() => undefined);
  };

  const appendEvent = (event: ClinicalEvent) => {
    setEvents((prev) => [...prev, event]);
  };

  const onLogPad = (obs: PadObs) => {
    appendEvent(padAssessedEvent(obs));
    setScreen('session');
    showToast(
      obs.captureFailed
        ? t('Pad logged as GREY. Weigh pads.', 'पैड GREY लॉग हुआ। पैड तौलें।')
        : t('Pad logged. Photo deleted.', 'पैड लॉग हुआ। फ़ोटो हट गई।'),
    );
  };

  const nurseClassify = (state: ClinicalState) => {
    appendEvent({
      type: 'NURSE_CLASSIFY',
      eventId: nextEventId('NURSE'),
      timestampMs: Date.now(),
      state,
    });
    if (state === 'RED' || state === 'DARK_RED') vibrate();
    setScreen('session');
    showToast(t(`Nurse assessment recorded: ${state}`, `नर्स मूल्यांकन दर्ज: ${state}`));
  };

  const emergencyBypass = (targetState: 'RED' | 'DARK_RED') => {
    appendEvent({
      type: 'EMERGENCY_BYPASS',
      eventId: nextEventId('EMERG'),
      timestampMs: Date.now(),
      targetState,
      reason: 'Nurse emergency bypass',
    });
    vibrate();
    setScreen('checklist');
  };

  const hrNum = Number(hr);
  const sbpNum = Number(sbp);
  const shockIndex = hrNum > 0 && sbpNum > 0 ? hrNum / sbpNum : null;

  const saveVitals = () => {
    if (!shockIndex) return;
    appendEvent({
      type: 'VITALS',
      eventId: nextEventId('VITALS'),
      timestampMs: Date.now(),
      heartRateBpm: hrNum,
      systolicBpMmHg: sbpNum,
    });
    if (shockIndex >= 0.9) vibrate();
    setScreen('session');
    showToast(
      shockIndex >= 0.9
        ? t('Shock index ≥ 0.9 — state escalated once.', 'शॉक इंडेक्स ≥ 0.9 — स्थिति एक स्तर बढ़ी।')
        : t('Vitals recorded.', 'जीवन-चिह्न दर्ज हुए।'),
    );
  };

  const resetLedger = () => {
    if (!resetArmed) {
      setResetArmed(true);
      return;
    }
    setEvents([]);
    setChecked({});
    setResetArmed(false);
    setScreen('session');
    showToast(t('Ledger reset. New session.', 'लेज़र रीसेट। नया सेशन।'));
  };

  const suggestionMeta = suggestion === 'INSUFFICIENT' ? null : ALERT_STATES[suggestion];
  const suggestionHigher =
    suggestionMeta !== null &&
    ['BLUE', 'AMBER', 'RED', 'DARK_RED'].indexOf(suggestion) >
      ['BLUE', 'AMBER', 'RED', 'DARK_RED'].indexOf(snapshot.stickyState);

  return (
    <div className="min-h-screen bg-[#F4F2EC] text-[#141716]">
      <header className="safe-top sticky top-0 z-20 bg-[#F4F2EC] border-b border-[#141716]">
        <div className="max-w-[640px] mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <button type="button" onClick={() => setScreen('session')} className="text-left">
            <span className="font-mono text-base font-bold tracking-[0.14em]">AURAPPH</span>
            <span className="block font-mono text-[10px] tracking-[0.1em] uppercase text-[#525855]">
              {t('PPH blood-loss ledger', 'PPH रक्तस्राव लेज़र')}
            </span>
          </button>
          <div className="flex border border-[#141716]" role="group" aria-label="Language">
            {(['en', 'hi'] as const).map((code) => (
              <button
                key={code}
                type="button"
                aria-pressed={lang === code}
                onClick={() => setLang(code)}
                className={`min-h-[40px] px-3 font-mono text-xs font-semibold uppercase ${
                  lang === code ? 'bg-[#141716] text-[#F4F2EC]' : 'bg-[#F4F2EC]'
                }`}
              >
                {code === 'en' ? 'EN' : 'हिंदी'}
              </button>
            ))}
          </div>
        </div>
        <div className="border-t border-[#CFCAC0] bg-[#EAE6DC]">
          <p className="max-w-[640px] mx-auto px-4 py-2 font-mono text-[10px] sm:text-[11px] font-semibold tracking-[0.06em] uppercase">
            {t(
              'Prototype · Synthetic calibration · Not a real measurement',
              'प्रोटोटाइप · सिंथेटिक कैलिब्रेशन · वास्तविक माप नहीं',
            )}
          </p>
        </div>
      </header>

      <main className="max-w-[640px] mx-auto px-4 py-5 safe-bottom">
        {screen === 'session' && (
          <div className="space-y-5">
            <section
              aria-label={t('Current alert state', 'वर्तमान अलर्ट स्थिति')}
              className="border border-[#141716]"
              style={{ backgroundColor: stickyMeta.colorHex, color: stickyMeta.textColorHex }}
            >
              <div className="p-5">
                <p className="font-mono text-[11px] tracking-[0.14em] uppercase opacity-80">
                  {t('Alert state · nurse-led, sticky', 'अलर्ट स्थिति · नर्स-नेतृत्व, स्थिर')}
                </p>
                <p className="font-serif text-4xl mt-2">{lang === 'hi' ? stickyMeta.labelHi : stickyMeta.labelEn}</p>
                <p className="text-sm mt-1 leading-relaxed">{lang === 'hi' ? stickyMeta.sublineHi : stickyMeta.sublineEn}</p>
                <p className="font-mono text-[11px] mt-3 tabular-nums">{stickyMeta.thresholdRule}</p>
                {snapshot.shockIndexTriggered && (
                  <p className="font-mono text-[11px] mt-2 uppercase">{t('Shock index triggered', 'शॉक इंडेक्स सक्रिय')}</p>
                )}
                {snapshot.emergencyBypassActive && (
                  <p className="font-mono text-[11px] mt-1 uppercase">{t('Emergency bypass active', 'आपातकालीन बायपास सक्रिय')}</p>
                )}
              </div>
            </section>

            <section className="border border-[#CFCAC0] bg-[#F4F2EC]" aria-label={t('Shadow estimate', 'शैडो अनुमान')}>
              <div className="px-4 py-3 border-b border-[#CFCAC0] flex items-baseline justify-between gap-3">
                <p className="font-mono text-[11px] tracking-[0.12em] uppercase text-[#525855]">
                  {t('Camera shadow estimate', 'कैमरा शैडो अनुमान')}
                </p>
                <p className="font-mono text-[10px] uppercase text-[#525855]">
                  {t('v1 shadow-only', 'v1 केवल शैडो')}
                </p>
              </div>
              <div className="p-4 space-y-3">
                <p className="font-serif text-3xl tabular-nums">{range.headline}</p>
                <p className="text-sm text-[#525855] leading-relaxed">{range.detail}</p>
                {range.labels.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {range.labels.map((label) => (
                      <span key={label} className="border border-[#141716] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase">
                        {label}
                      </span>
                    ))}
                  </div>
                )}
                {evaluation && (
                  <p className="font-mono text-[11px] text-[#525855] tabular-nums">
                    {t('Coverage', 'कवरेज')}: {evaluation.coverage} · {t('assessed', 'आँके गए')} {evaluation.assessedPadCount} · GREY {evaluation.greyPadCount} · {t('floor', 'फ़्लोर')} {evaluation.floorPadCount}
                  </p>
                )}
                {suggestionMeta && (
                  <div className="border border-[#CFCAC0] bg-[#EAE6DC] p-3">
                    <p className="text-sm leading-relaxed">
                      {t('Camera shadow suggestion:', 'कैमरा शैडो सुझाव:')}{' '}
                      <strong>{lang === 'hi' ? suggestionMeta.labelHi : suggestionMeta.labelEn}</strong>
                      {' — '}
                      {t(
                        'shadow only in v1. The camera does not change the alert state; the nurse confirms escalation.',
                        'v1 में केवल शैडो। कैमरा अलर्ट स्थिति नहीं बदलता; नर्स वृद्धि की पुष्टि करती है।',
                      )}
                    </p>
                    {suggestionHigher && (
                      <button
                        type="button"
                        onClick={() => setScreen('assess')}
                        className="mt-3 w-full min-h-[48px] border border-[#141716] bg-[#141716] text-[#F4F2EC] font-mono text-xs font-semibold uppercase"
                      >
                        {t('Nurse: review escalation', 'नर्स: वृद्धि की समीक्षा करें')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScreen('addPad')}
                className="min-h-[64px] border border-[#141716] bg-[#141716] text-[#F4F2EC] font-mono text-xs font-semibold uppercase flex flex-col items-center justify-center gap-1.5 px-2"
              >
                <Camera size={20} aria-hidden /> {t('Add pad photo', 'पैड फ़ोटो जोड़ें')}
              </button>
              <button
                type="button"
                onClick={() => setScreen('assess')}
                className="min-h-[64px] border border-[#141716] bg-[#F4F2EC] font-mono text-xs font-semibold uppercase flex flex-col items-center justify-center gap-1.5 px-2"
              >
                <Stethoscope size={20} aria-hidden /> {t('Nurse assessment', 'नर्स मूल्यांकन')}
              </button>
              <button
                type="button"
                onClick={() => setScreen('vitals')}
                className="min-h-[64px] border border-[#CFCAC0] bg-[#F4F2EC] font-mono text-xs font-semibold uppercase flex flex-col items-center justify-center gap-1.5 px-2"
              >
                <HeartPulse size={20} aria-hidden /> {t('Vitals', 'जीवन-चिह्न')}
              </button>
              <button
                type="button"
                onClick={() => setScreen('checklist')}
                className="min-h-[64px] border border-[#CFCAC0] bg-[#F4F2EC] font-mono text-xs font-semibold uppercase flex flex-col items-center justify-center gap-1.5 px-2"
              >
                <ClipboardCheck size={20} aria-hidden /> {t('E-MOTIVE checklist', 'E-MOTIVE सूची')}
              </button>
            </div>

            <section className="border border-[#CFCAC0]" aria-label={t('Pad ledger', 'पैड लेज़र')}>
              <div className="px-4 py-3 border-b border-[#CFCAC0] bg-[#EAE6DC] flex items-baseline justify-between">
                <p className="font-mono text-[11px] tracking-[0.12em] uppercase">{t('Clinical ledger', 'क्लिनिकल लेज़र')}</p>
                <p className="font-mono text-[11px] tabular-nums">{padEvents.length} {t('pads', 'पैड')}</p>
              </div>
              {padEvents.length === 0 ? (
                <p className="p-4 text-sm text-[#525855] leading-relaxed">
                  {t(
                    'No pads logged yet. One pad is never the whole story — the ledger adds up across pads.',
                    'अभी कोई पैड लॉग नहीं। एक पैड पूरी कहानी नहीं — लेज़र सभी पैड जोड़ता है।',
                  )}
                </p>
              ) : (
                <ul className="divide-y divide-[#CFCAC0]">
                  {padEvents.map((event, index) => {
                    const interval = padIntervals[index];
                    return (
                      <li key={event.eventId} className="p-4">
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="font-mono text-xs font-semibold">{event.padObs.padId}</p>
                          <p className="font-mono text-sm font-semibold tabular-nums">{padRangeLabel(interval)}</p>
                        </div>
                        <p className="font-mono text-[11px] text-[#525855] mt-1 tabular-nums">
                          {event.padObs.areaCm2 !== null ? `${event.padObs.areaCm2} cm² · ` : ''}
                          {event.padObs.penetrationClass} · {event.padObs.fStratum}
                          {interval.greyReason ? ` · ${interval.greyReason}` : ''}
                        </p>
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {interval.labels.map((label) => (
                            <span key={label} className="border border-[#CFCAC0] px-1.5 py-0.5 font-mono text-[10px] uppercase">
                              {label}
                            </span>
                          ))}
                          <span className="border border-[#CFCAC0] px-1.5 py-0.5 font-mono text-[10px] uppercase">
                            guarantee {interval.guarantee ? 'yes' : 'no'}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScreen('about')}
                className="min-h-[48px] border border-[#CFCAC0] bg-[#F4F2EC] font-mono text-xs uppercase flex items-center justify-center gap-2"
              >
                <Info size={16} aria-hidden /> {t('How it works', 'कैसे काम करता है')}
              </button>
              <button
                type="button"
                onClick={resetLedger}
                className={`min-h-[48px] border font-mono text-xs uppercase flex items-center justify-center gap-2 ${
                  resetArmed ? 'border-[#B81D24] bg-[#B81D24] text-[#F4F2EC]' : 'border-[#CFCAC0] bg-[#F4F2EC]'
                }`}
              >
                <RotateCcw size={16} aria-hidden />
                {resetArmed ? t('Tap again to reset', 'रीसेट हेतु फिर दबाएँ') : t('Reset ledger', 'लेज़र रीसेट')}
              </button>
            </div>

            <p className="text-xs text-[#525855] leading-relaxed">
              {t(
                'Student research prototype. Not a certified medical device. Does not replace clinical judgement. Bench validation is planned; no clinical testing has started.',
                'छात्र शोध प्रोटोटाइप। प्रमाणित चिकित्सा उपकरण नहीं। क्लिनिकल निर्णय का विकल्प नहीं। बेंच सत्यापन नियोजित है; क्लिनिकल परीक्षण शुरू नहीं हुआ।',
              )}
            </p>
          </div>
        )}

        {screen === 'addPad' && (
          <AddPad
            lang={lang}
            padNumber={padEvents.length + 1}
            onLogPad={onLogPad}
            onCancel={() => setScreen('session')}
          />
        )}

        {screen === 'vitals' && (
          <div className="space-y-5">
            <div>
              <p className="font-mono text-[11px] tracking-[0.14em] uppercase text-[#525855] flex items-center gap-2">
                <Activity size={14} aria-hidden /> {t('Vitals', 'जीवन-चिह्न')}
              </p>
              <h2 className="font-serif text-3xl leading-tight mt-1">{t('Shock index check.', 'शॉक इंडेक्स जाँच।')}</h2>
              <p className="text-sm text-[#525855] leading-relaxed mt-2">
                {t(
                  'Shock index = heart rate ÷ systolic BP. At 0.9 or above, deterioration overrides the photo and the state escalates once.',
                  'शॉक इंडेक्स = हृदय गति ÷ सिस्टोलिक BP। 0.9 या अधिक पर स्थिति एक स्तर बढ़ती है।',
                )}
              </p>
            </div>
            <div className="space-y-3">
              <label className="block">
                <span className="font-mono text-[11px] uppercase tracking-[0.1em]">{t('Heart rate (bpm)', 'हृदय गति (bpm)')}</span>
                <input
                  inputMode="numeric"
                  value={hr}
                  onChange={(e) => setHr(e.target.value.replace(/[^0-9]/g, ''))}
                  className="mt-1 w-full min-h-[56px] border border-[#141716] bg-[#F4F2EC] px-4 font-mono text-xl tabular-nums"
                  placeholder="88"
                />
              </label>
              <label className="block">
                <span className="font-mono text-[11px] uppercase tracking-[0.1em]">{t('Systolic BP (mmHg)', 'सिस्टोलिक BP (mmHg)')}</span>
                <input
                  inputMode="numeric"
                  value={sbp}
                  onChange={(e) => setSbp(e.target.value.replace(/[^0-9]/g, ''))}
                  className="mt-1 w-full min-h-[56px] border border-[#141716] bg-[#F4F2EC] px-4 font-mono text-xl tabular-nums"
                  placeholder="115"
                />
              </label>
              {shockIndex !== null && (
                <p className="border border-[#CFCAC0] bg-[#EAE6DC] p-4 font-mono text-sm tabular-nums">
                  {t('Shock index', 'शॉक इंडेक्स')}: {shockIndex.toFixed(2)}
                  {shockIndex >= 0.9 ? ` · ${t('≥ 0.9 — will escalate', '≥ 0.9 — वृद्धि होगी')}` : ''}
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setScreen('session')} className="min-h-[52px] border border-[#CFCAC0] bg-[#F4F2EC] font-mono text-xs font-semibold uppercase">
                {t('Back', 'वापस')}
              </button>
              <button
                type="button"
                disabled={!shockIndex}
                onClick={saveVitals}
                className="min-h-[52px] border border-[#141716] bg-[#141716] text-[#F4F2EC] font-mono text-xs font-semibold uppercase disabled:opacity-40"
              >
                {t('Save vitals', 'दर्ज करें')}
              </button>
            </div>
          </div>
        )}

        {screen === 'assess' && (
          <div className="space-y-5">
            <div>
              <p className="font-mono text-[11px] tracking-[0.14em] uppercase text-[#525855]">{t('Nurse assessment', 'नर्स मूल्यांकन')}</p>
              <h2 className="font-serif text-3xl leading-tight mt-1">{t('Your clinical call leads.', 'आपका क्लिनिकल निर्णय प्रमुख है।')}</h2>
              <p className="text-sm text-[#525855] leading-relaxed mt-2">
                {t(
                  `Current state is ${stickyMeta.labelEn}. Escalation is sticky in a session — it never drops. Reset the ledger only for a new mother/session.`,
                  `वर्तमान स्थिति ${stickyMeta.labelHi} है। सेशन में वृद्धि स्थिर रहती है — घटती नहीं।`,
                )}
              </p>
            </div>
            <div className="space-y-2">
              {(Object.keys(ALERT_STATES) as ClinicalState[]).map((state) => {
                const meta = ALERT_STATES[state];
                return (
                  <button
                    key={state}
                    type="button"
                    onClick={() => nurseClassify(state)}
                    className="w-full min-h-[64px] border border-[#141716] px-4 text-left"
                    style={{ backgroundColor: meta.colorHex, color: meta.textColorHex }}
                  >
                    <span className="font-mono text-sm font-bold uppercase">{lang === 'hi' ? meta.labelHi : meta.labelEn}</span>
                    <span className="block text-xs mt-0.5 opacity-90">{lang === 'hi' ? meta.sublineHi : meta.sublineEn}</span>
                  </button>
                );
              })}
            </div>
            <div className="border border-[#B81D24] p-4 space-y-3">
              <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#B81D24] flex items-center gap-2">
                <Siren size={14} aria-hidden /> {t('Emergency bypass', 'आपातकालीन बायपास')}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => emergencyBypass('RED')} className="min-h-[52px] border border-[#B81D24] bg-[#B81D24] text-[#F4F2EC] font-mono text-xs font-semibold uppercase">
                  RED now
                </button>
                <button type="button" onClick={() => emergencyBypass('DARK_RED')} className="min-h-[52px] border border-[#6E0E14] bg-[#6E0E14] text-[#F4F2EC] font-mono text-xs font-semibold uppercase">
                  DARK RED now
                </button>
              </div>
            </div>
            <button type="button" onClick={() => setScreen('session')} className="w-full min-h-[48px] font-mono text-xs uppercase text-[#525855]">
              {t('Back to session', 'सेशन पर वापस')}
            </button>
          </div>
        )}

        {screen === 'checklist' && (
          <div className="space-y-5">
            <div>
              <p className="font-mono text-[11px] tracking-[0.14em] uppercase text-[#525855]">E-MOTIVE</p>
              <h2 className="font-serif text-3xl leading-tight mt-1">{t('First-response bundle.', 'प्राथमिक उपचार बंडल।')}</h2>
              <p className="text-sm text-[#525855] leading-relaxed mt-2">
                {snapshot.stickyState === 'BLUE'
                  ? t('State is BLUE — keep monitoring. The bundle starts at AMBER or above.', 'स्थिति BLUE है — निगरानी जारी रखें। बंडल AMBER से शुरू होता है।')
                  : t('Work the bundle now. Tick each step as done.', 'बंडल अभी शुरू करें। हर चरण पूर्ण होने पर टिक करें।')}
              </p>
            </div>
            <ol className="border border-[#CFCAC0] divide-y divide-[#CFCAC0]">
              {EMOTIVE_CHECKLIST.map((item) => {
                const done = Boolean(checked[item.id]);
                return (
                  <li key={item.id}>
                    <label className="flex gap-3 p-4 min-h-[64px]">
                      <input
                        type="checkbox"
                        checked={done}
                        onChange={(e) => setChecked((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                        className="mt-1 h-6 w-6 shrink-0 accent-[#141716]"
                      />
                      <span>
                        <span className="font-mono text-[11px] text-[#525855]">{item.step}</span>
                        <span className={`block font-medium ${done ? 'line-through text-[#525855]' : ''}`}>
                          {lang === 'hi' ? item.hi : item.en}
                        </span>
                        <span className="block text-sm text-[#525855] leading-relaxed mt-0.5">{item.detailEn}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ol>
            <button type="button" onClick={() => setScreen('session')} className="w-full min-h-[52px] border border-[#141716] bg-[#141716] text-[#F4F2EC] font-mono text-xs font-semibold uppercase">
              {t('Back to session', 'सेशन पर वापस')}
            </button>
          </div>
        )}

        {screen === 'about' && (
          <div className="space-y-5">
            <div>
              <p className="font-mono text-[11px] tracking-[0.14em] uppercase text-[#525855]">TRIVENI</p>
              <h2 className="font-serif text-3xl leading-tight mt-1">
                {t('Three streams. One range. One next action.', 'तीन धाराएँ। एक सीमा। एक अगला कदम।')}
              </h2>
            </div>
            <div className="border border-[#CFCAC0] divide-y divide-[#CFCAC0]">
              {[
                {
                  step: '01 · OPTICS',
                  en: 'Stain area and blood signal from the pad photo, with capture gates that reject bad photos as GREY.',
                },
                {
                  step: '02 · AMOUNT',
                  en: 'Stain area × penetration × calibration tables give a blood-loss range — always a range, never a single number.',
                },
                {
                  step: '03 · CLINICAL LEDGER',
                  en: 'Every pad is one ledger entry. Escalation is sticky, and abnormal vitals override any photo.',
                },
              ].map((row) => (
                <div key={row.step} className="p-4">
                  <p className="font-mono text-[11px] tracking-[0.12em] uppercase text-[#525855]">{row.step}</p>
                  <p className="text-sm leading-relaxed mt-1">{row.en}</p>
                </div>
              ))}
            </div>

            <section className="border border-[#263638] bg-[#0F1B1C] text-[#F4F2EC] p-5">
              <p className="font-mono text-[11px] tracking-[0.12em] uppercase text-[#A6B4B2]">{t('Privacy by architecture', 'संरचना द्वारा गोपनीयता')}</p>
              <p className="font-serif text-2xl mt-2">{t('Zero servers. Zero internet.', 'शून्य सर्वर। शून्य इंटरनेट।')}</p>
              <p className="text-sm text-[#EAE6DC] leading-relaxed mt-3">
                {t(
                  'Photos are processed in memory on this phone and deleted after logging. Only numeric ledger entries stay on the phone and can be deleted anytime with Reset ledger. This APK requests no INTERNET permission.',
                  'फ़ोटो इसी फ़ोन की मेमोरी में प्रोसेस होकर लॉग के बाद हट जाती हैं। केवल संख्यात्मक लेज़र प्रविष्टियाँ फ़ोन पर रहती हैं। यह APK INTERNET अनुमति नहीं माँगता।',
                )}
              </p>
              <p className="font-mono text-[11px] text-[#A6B4B2] mt-3">CAMERA · VIBRATE · INTERNET — OMITTED</p>
            </section>

            <section className="border border-[#CFCAC0] p-4 space-y-2">
              <p className="font-mono text-[11px] tracking-[0.12em] uppercase text-[#525855]">{t('Honest status', 'ईमानदार स्थिति')}</p>
              <p className="text-sm leading-relaxed">
                {t(
                  'Bench validation is planned and clinical testing has not started. This build uses a synthetic calibration bundle to prove the pipeline, so every range is a prototype estimate — not a real measurement.',
                  'बेंच सत्यापन नियोजित है और क्लिनिकल परीक्षण शुरू नहीं हुआ। यह बिल्ड सिंथेटिक कैलिब्रेशन बंडल उपयोग करता है, इसलिए हर सीमा प्रोटोटाइप अनुमान है — वास्तविक माप नहीं।',
                )}
              </p>
              <p className="font-mono text-[11px] text-[#525855] break-all">
                bundle {DEMO_BUNDLE.payload.bundle_id} · sha {DEMO_BUNDLE.contentSha256.slice(0, 16)}… · {DEMO_BUNDLE.payload.validation_status}
              </p>
              <p className="font-mono text-[11px] text-[#525855]">
                {t('Session range shown', 'दिखाई गई सेशन सीमा')}: {range.headline}
                {evaluation?.sessionInterval ? ` · ${formatMl(evaluation.sessionInterval.lbMl)}–${formatMl(evaluation.sessionInterval.ubMl)} mL` : ''}
              </p>
            </section>

            <p className="text-sm text-[#525855] leading-relaxed">
              Health Hackathon 3.0 — VIT Bhopal × Johns Hopkins University. Team: Shagun · Kislay Kumar · Snehil Sahay · Kartikey Singh (Lead) · Dhyey Patel.
            </p>
            <button type="button" onClick={() => setScreen('session')} className="w-full min-h-[52px] border border-[#141716] bg-[#141716] text-[#F4F2EC] font-mono text-xs font-semibold uppercase">
              {t('Back to session', 'सेशन पर वापस')}
            </button>
          </div>
        )}
      </main>

      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-30 border border-[#141716] bg-[#141716] text-[#F4F2EC] px-4 py-3 font-mono text-xs max-w-[92vw] text-center">
          {toast}
        </div>
      )}
    </div>
  );
}
