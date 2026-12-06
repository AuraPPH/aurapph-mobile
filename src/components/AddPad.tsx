import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Camera as CameraIcon, Image as ImageIcon, RotateCcw, Sparkles } from 'lucide-react';
import { useRef, useState } from 'react';

import {
  analysePadImageSource,
  analysePadPixels,
  demoFrameToDataUrl,
  loadImageFromDataUrl,
  makeDemoPadFrame,
  penetrationClassFromAreas,
  type OpticsResult,
} from '../optics/analysePadImage';
import { ARCHETYPE_ID } from '../triveni/demoBundle';
import type { PadObs, PenetrationClass, SaturationInput } from '../triveni/engine/types';
import type { LanguageCode } from '../triveni/websiteTriveni';

type NurseSaturation = 'no' | 'ambiguous' | 'yes';

const DEMO_PADS: readonly { id: string; labelEn: string; labelHi: string; fraction: number }[] = [
  { id: 'demo-small', labelEn: 'Demo · small stain', labelHi: 'डेमो · छोटा दाग', fraction: 0.14 },
  { id: 'demo-medium', labelEn: 'Demo · medium stain', labelHi: 'डेमो · मध्यम दाग', fraction: 0.34 },
  { id: 'demo-large', labelEn: 'Demo · large stain', labelHi: 'डेमो · बड़ा दाग', fraction: 0.6 },
  { id: 'demo-saturated', labelEn: 'Demo · saturated', labelHi: 'डेमो · संतृप्त', fraction: 0.86 },
];

const PEN_OPTIONS: readonly { id: PenetrationClass; en: string; hi: string; hintEn: string }[] = [
  { id: 'SHALLOW', en: 'Top only', hi: 'केवल ऊपर', hintEn: 'Underside clean when flipped' },
  { id: 'PARTIAL', en: 'Some through', hi: 'कुछ आर-पार', hintEn: 'Some stain on underside' },
  { id: 'THROUGH', en: 'Fully through', hi: 'पूरी तरह आर-पार', hintEn: 'Underside clearly stained' },
];

export function AddPad({
  lang,
  padNumber,
  onLogPad,
  onCancel,
}: {
  lang: LanguageCode;
  padNumber: number;
  onLogPad: (obs: PadObs) => void;
  onCancel: () => void;
}) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [optics, setOptics] = useState<OpticsResult | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [penetration, setPenetration] = useState<PenetrationClass>('PARTIAL');
  const [undersideArea, setUndersideArea] = useState<number | null>(null);
  const [nurseSaturation, setNurseSaturation] = useState<NurseSaturation>('no');
  const [isNonPad, setIsNonPad] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const t = (en: string, hi: string) => (lang === 'hi' ? hi : en);

  const clearPhoto = () => {
    setPreviewUrl(null);
    setOptics(null);
    setSourceLabel('');
    setUndersideArea(null);
    setError(null);
  };

  const applyUnderside = (under: OpticsResult) => {
    if (!optics?.areaCm2 || under.areaCm2 === null) {
      setError(t('Underside photo could not be assessed. Choose manually below.', 'नीचे की फ़ोटो आँकी नहीं जा सकी। नीचे स्वयं चुनें।'));
      return;
    }
    setUndersideArea(under.areaCm2);
    const computed = penetrationClassFromAreas(optics.areaCm2, under.areaCm2, false);
    if (computed) setPenetration(computed);
  };

  const takeUndersidePhoto = async () => {
    setBusy(true);
    setError(null);
    try {
      const photo = await Camera.getPhoto({
        quality: 85,
        allowEditing: false,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Camera,
      });
      if (photo.dataUrl) {
        const img = await loadImageFromDataUrl(photo.dataUrl);
        applyUnderside(analysePadImageSource(img, img.naturalWidth, img.naturalHeight));
      }
    } catch {
      setError(t('Underside camera unavailable. Choose manually below.', 'नीचे का कैमरा उपलब्ध नहीं। नीचे स्वयं चुनें।'));
    } finally {
      setBusy(false);
    }
  };

  const useDemoUnderside = () => {
    if (!optics) return;
    applyUnderside(analysePadPixels(makeDemoPadFrame(Math.max(0.05, optics.stainFraction * 0.45), 21 + padNumber)));
  };

  const analyseDataUrl = async (dataUrl: string, label: string) => {
    setBusy(true);
    setError(null);
    try {
      const img = await loadImageFromDataUrl(dataUrl);
      const result = analysePadImageSource(img, img.naturalWidth, img.naturalHeight);
      setPreviewUrl(dataUrl);
      setOptics(result);
      setSourceLabel(label);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that photo.');
    } finally {
      setBusy(false);
    }
  };

  const takePhoto = async () => {
    setBusy(true);
    setError(null);
    try {
      const photo = await Camera.getPhoto({
        quality: 85,
        allowEditing: false,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Camera,
      });
      if (photo.dataUrl) {
        await analyseDataUrl(photo.dataUrl, t('Camera photo', 'कैमरा फ़ोटो'));
      }
    } catch {
      fileInputRef.current?.click();
    } finally {
      setBusy(false);
    }
  };

  const onFileChosen = async (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void analyseDataUrl(reader.result, t('Chosen photo', 'चुनी हुई फ़ोटो'));
      }
    };
    reader.onerror = () => setError(t('Could not read that file.', 'फ़ाइल पढ़ी नहीं जा सकी।'));
    reader.readAsDataURL(file);
  };

  const useDemoPad = (fraction: number, label: string) => {
    const frame = makeDemoPadFrame(fraction, 7 + padNumber);
    setOptics(analysePadPixels(frame));
    setPreviewUrl(demoFrameToDataUrl(frame));
    setSourceLabel(label);
    setError(null);
  };

  const logPad = (asGrey: boolean) => {
    if (!optics) return;
    const nurseSaturated: SaturationInput =
      nurseSaturation === 'yes' ? true : nurseSaturation === 'ambiguous' ? 'AMBIGUOUS' : false;
    const obs: PadObs = {
      padId: `PAD_${String(padNumber).padStart(2, '0')}`,
      archetypeId: isNonPad ? 'unknown_local_gauze' : ARCHETYPE_ID,
      penetrationClass: penetration,
      fStratum: optics.fStratum,
      areaCm2: asGrey ? null : optics.areaCm2,
      sigmaLogArea: asGrey ? null : optics.sigmaLogArea,
      captureFailed: asGrey || optics.captureFailed,
      nurseSaturated,
      opticsSaturated: optics.opticsSaturated,
      isNonPadAbsorbent: isNonPad,
    };
    clearPhoto();
    onLogPad(obs);
  };

  return (
    <div className="space-y-5">
      <div>
        <p className="font-mono text-[11px] tracking-[0.14em] uppercase text-[#525855]">
          {t(`Step 1 · Pad ${padNumber} photo`, `चरण 1 · पैड ${padNumber} फ़ोटो`)}
        </p>
        <h2 className="font-serif text-3xl leading-tight mt-1">
          {t('Photograph the used pad.', 'उपयोग किए गए पैड की फ़ोटो लें।')}
        </h2>
        <p className="text-sm text-[#525855] leading-relaxed mt-2">
          {t(
            'Lay the pad flat and fill the frame. Put the calibration card beside it if available. The photo is processed on this phone and deleted after logging — only numbers stay in the ledger.',
            'पैड को समतल रखें और फ्रेम भरें। कैलिब्रेशन कार्ड हो तो पास रखें। फ़ोटो इसी फ़ोन पर प्रोसेस होती है और लॉग के बाद हट जाती है — लेज़र में केवल संख्याएँ रहती हैं।',
          )}
        </p>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void onFileChosen(e.target.files?.[0])}
      />

      {!optics && (
        <div className="space-y-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void takePhoto()}
            className="w-full min-h-[56px] border border-[#141716] bg-[#141716] text-[#F4F2EC] font-mono text-sm font-semibold tracking-[0.06em] uppercase flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <CameraIcon size={18} aria-hidden /> {t('Take photo', 'फ़ोटो लें')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="w-full min-h-[56px] border border-[#141716] bg-[#F4F2EC] text-[#141716] font-mono text-sm font-semibold tracking-[0.06em] uppercase flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <ImageIcon size={18} aria-hidden /> {t('Choose photo', 'फ़ोटो चुनें')}
          </button>
          <div className="border border-[#CFCAC0] bg-[#EAE6DC] p-4">
            <p className="font-mono text-[11px] tracking-[0.12em] uppercase text-[#525855] flex items-center gap-2">
              <Sparkles size={14} aria-hidden /> {t('No pad handy? Demo pads', 'पैड नहीं है? डेमो पैड')}
            </p>
            <div className="grid grid-cols-2 gap-2 mt-3">
              {DEMO_PADS.map((demo) => (
                <button
                  key={demo.id}
                  type="button"
                  onClick={() => useDemoPad(demo.fraction, t(demo.labelEn, demo.labelHi))}
                  className="min-h-[48px] border border-[#CFCAC0] bg-[#F4F2EC] px-2 font-mono text-[11px] tracking-[0.04em] uppercase"
                >
                  {t(demo.labelEn, demo.labelHi)}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="w-full min-h-[48px] font-mono text-xs tracking-[0.08em] uppercase text-[#525855]"
          >
            {t('Back to session', 'सेशन पर वापस')}
          </button>
        </div>
      )}

      {error && (
        <p className="border border-[#B81D24] bg-[#F4F2EC] p-3 text-sm text-[#B81D24]">{error}</p>
      )}

      {optics && (
        <div className="space-y-5">
          {previewUrl && (
            <div className="border border-[#141716] bg-[#EAE6DC]">
              <img src={previewUrl} alt={sourceLabel} className="w-full max-h-[320px] object-contain" />
              <p className="font-mono text-[11px] tracking-[0.08em] uppercase text-[#525855] px-3 py-2 border-t border-[#CFCAC0]">
                {sourceLabel} · {t('deleted after logging', 'लॉग के बाद हटेगी')}
              </p>
            </div>
          )}

          <div className="border border-[#CFCAC0] bg-[#F4F2EC]">
            <p className="font-mono text-[11px] tracking-[0.12em] uppercase text-[#525855] px-4 py-3 border-b border-[#CFCAC0]">
              {t('Photo check', 'फ़ोटो जाँच')}
            </p>
            {optics.captureFailed ? (
              <div className="p-4 space-y-3">
                <p className="font-serif text-xl text-[#141716]">
                  {t('This photo cannot be assessed (GREY).', 'यह फ़ोटो आँकी नहीं जा सकती (GREY)।')}
                </p>
                <p className="text-sm text-[#525855] leading-relaxed">
                  {t(
                    'Retake in better light, flat and in focus. AuraPPH never guesses from a failed capture.',
                    'बेहतर रोशनी में, समतल और फ़ोकस में दोबारा लें। AuraPPH खराब कैप्चर से अनुमान नहीं लगाता।',
                  )}
                </p>
                <p className="font-mono text-[11px] uppercase text-[#B81D24]">
                  {optics.gateFailures.join(' · ')}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={clearPhoto}
                    className="min-h-[52px] border border-[#141716] bg-[#141716] text-[#F4F2EC] font-mono text-xs font-semibold uppercase flex items-center justify-center gap-2"
                  >
                    <RotateCcw size={16} aria-hidden /> {t('Retake', 'दोबारा लें')}
                  </button>
                  <button
                    type="button"
                    onClick={() => logPad(true)}
                    className="min-h-[52px] border border-[#141716] bg-[#F4F2EC] font-mono text-xs font-semibold uppercase"
                  >
                    {t('Log as GREY', 'GREY लॉग करें')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 grid grid-cols-3 gap-3 text-center">
                <div>
                  <p className="font-mono text-[10px] uppercase text-[#525855]">{t('Stain area', 'दाग क्षेत्र')}</p>
                  <p className="font-mono text-lg font-semibold tabular-nums">{optics.areaCm2} cm²</p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase text-[#525855]">{t('Uncertainty', 'अनिश्चितता')}</p>
                  <p className="font-mono text-lg font-semibold tabular-nums">σ {optics.sigmaLogArea}</p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase text-[#525855]">{t('Blood signal', 'रक्त संकेत')}</p>
                  <p className="font-mono text-lg font-semibold">{optics.fStratum}</p>
                </div>
              </div>
            )}
          </div>

          {!optics.captureFailed && (
            <>
              <div>
                <p className="font-mono text-[11px] tracking-[0.12em] uppercase text-[#525855] mb-2">
                  {t('Step 2 · Flip the pad. How far through?', 'चरण 2 · पैड पलटें। कितना आर-पार?')}
                </p>
                <div className="grid grid-cols-2 gap-2 mb-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void takeUndersidePhoto()}
                    className="min-h-[52px] border border-[#141716] bg-[#F4F2EC] font-mono text-xs font-semibold uppercase disabled:opacity-50"
                  >
                    {t('Underside photo', 'नीचे की फ़ोटो')}
                  </button>
                  <button
                    type="button"
                    onClick={useDemoUnderside}
                    className="min-h-[52px] border border-[#CFCAC0] bg-[#F4F2EC] font-mono text-xs font-semibold uppercase"
                  >
                    {t('Demo underside', 'डेमो नीचे')}
                  </button>
                </div>
                {undersideArea !== null && optics.areaCm2 !== null && (
                  <p className="font-mono text-[11px] uppercase text-[#525855] mb-3">
                    {t('Underside stain', 'नीचे का दाग')} {undersideArea} cm² ·{' '}
                    {t('ratio', 'अनुपात')} {(undersideArea / optics.areaCm2).toFixed(2)} · BSI {optics.bsiMean}
                  </p>
                )}
                <div className="space-y-2">
                  {PEN_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={penetration === opt.id}
                      onClick={() => setPenetration(opt.id)}
                      className={`w-full min-h-[56px] border px-4 text-left ${
                        penetration === opt.id
                          ? 'border-[#141716] bg-[#141716] text-[#F4F2EC]'
                          : 'border-[#CFCAC0] bg-[#F4F2EC] text-[#141716]'
                      }`}
                    >
                      <span className="font-mono text-sm font-semibold uppercase">{t(opt.en, opt.hi)}</span>
                      <span className={`block text-xs mt-0.5 ${penetration === opt.id ? 'text-[#EAE6DC]' : 'text-[#525855]'}`}>
                        {opt.hintEn}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="font-mono text-[11px] tracking-[0.12em] uppercase text-[#525855] mb-2">
                  {t('Is the pad saturated or leaking?', 'क्या पैड संतृप्त है या रिस रहा है?')}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'no', en: 'No', hi: 'नहीं' },
                      { id: 'ambiguous', en: 'Not sure', hi: 'पता नहीं' },
                      { id: 'yes', en: 'Yes', hi: 'हाँ' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={nurseSaturation === opt.id}
                      onClick={() => setNurseSaturation(opt.id)}
                      className={`min-h-[52px] border font-mono text-xs font-semibold uppercase ${
                        nurseSaturation === opt.id
                          ? 'border-[#141716] bg-[#141716] text-[#F4F2EC]'
                          : 'border-[#CFCAC0] bg-[#F4F2EC]'
                      }`}
                    >
                      {t(opt.en, opt.hi)}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-[#525855] mt-2 leading-relaxed">
                  {t(
                    '“Not sure” is treated as saturated: the pad gives a floor only, never a finite upper bound.',
                    '“पता नहीं” को संतृप्त माना जाता है: पैड केवल निचली सीमा देता है, ऊपरी सीमा नहीं।',
                  )}
                </p>
              </div>

              <label className="flex items-start gap-3 border border-[#CFCAC0] bg-[#F4F2EC] p-4">
                <input
                  type="checkbox"
                  checked={isNonPad}
                  onChange={(e) => setIsNonPad(e.target.checked)}
                  className="mt-1 h-5 w-5 accent-[#141716]"
                />
                <span className="text-sm leading-relaxed">
                  {t(
                    'This is not a maternity pad (gauze, cloth, other absorbent). It will be logged as unassessed.',
                    'यह प्रसूति पैड नहीं है (गॉज़, कपड़ा आदि)। यह बिना आँके लॉग होगा।',
                  )}
                </span>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={clearPhoto}
                  className="min-h-[52px] border border-[#CFCAC0] bg-[#F4F2EC] font-mono text-xs font-semibold uppercase"
                >
                  {t('Retake photo', 'फ़ोटो दोबारा')}
                </button>
                <button
                  type="button"
                  onClick={() => logPad(false)}
                  className="min-h-[52px] border border-[#141716] bg-[#141716] text-[#F4F2EC] font-mono text-xs font-semibold uppercase"
                >
                  {t('Log pad', 'पैड लॉग करें')}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
