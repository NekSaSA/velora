import React, { useEffect, useRef, useState } from 'react';
import { Music2, PlaySquare } from 'lucide-react';
import type { MusicProvider, UiSkin } from '../../electron/services/types';
import { LANGUAGE_OPTIONS } from '../i18n';
import { useApp } from '../context/AppContext';

export const OnboardingModal: React.FC = () => {
  const {
    settings,
    settingsLoaded,
    updateSettings,
    updateCustom,
    switchProvider,
    login,
    provider,
    lang,
    setLanguage,
    t,
  } = useApp();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<MusicProvider>(provider || 'apple');
  const [selectedSkin, setSelectedSkin] = useState<UiSkin>(settings.custom?.skin || 'apple');
  const [busy, setBusy] = useState(false);

  const isOpen = settingsLoaded && window.sonora?.runtime === 'webview2' && !settings.onboardingDone;

  useEffect(() => {
    setSelectedProvider(provider || 'apple');
  }, [provider]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (isOpen && !dlg.open) {
      dlg.showModal();
      dlg.focus({ preventScroll: true });
    } else if (!isOpen && dlg.open) dlg.close();
  }, [isOpen]);

  if (!isOpen) return null;

  const finishAndContinue = async (openSignIn: boolean) => {
    setBusy(true);
    try {
      await updateCustom({ skin: selectedSkin });
      if (selectedProvider !== provider) {
        await switchProvider(selectedProvider);
      }
      await updateSettings({ onboardingDone: true, provider: selectedProvider });
      if (openSignIn) {
        if (selectedProvider === 'apple' && window.sonora?.provider) {
          await window.sonora.provider.openAppleLogin();
        } else {
          await login();
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="apple-dialog onboarding-dialog"
      aria-labelledby="onboarding-title"
      onCancel={(e) => {
        e.preventDefault();
        void finishAndContinue(false);
      }}
    >
      <div className="onboarding-body">
        <div className="onboarding-brand" style={{ justifyContent: 'space-between', width: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="brand-icon lg" aria-hidden="true">
              <svg width="28" height="28" viewBox="0 0 256 256" fill="none" aria-hidden="true">
                <g fill="#FFFFFF" transform="translate(9 -3)">
                  <path d="M90 83.2c0-5.4 3.8-10.1 9.1-11.2l82.6-17.8c5.6-1.2 10.3 3.1 10.3 8.8v103h-18V87.5L108 101.7V186H90V83.2z" />
                  <ellipse cx="77" cy="186" rx="31.5" ry="23.5" transform="rotate(-14 77 186)" />
                  <ellipse cx="161" cy="166" rx="31.5" ry="23.5" transform="rotate(-14 161 166)" />
                </g>
              </svg>
            </span>
            <div>
              <h1 id="onboarding-title" className="onboarding-title">
                Welcome to Velora
              </h1>
              <p className="onboarding-sub">
                Choose your music service, language, and layout style
              </p>
            </div>
          </div>
          <div className="skin-quick-toggle" role="group" aria-label="Language">
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                className={lang === opt.code ? 'active' : ''}
                onClick={() => void setLanguage(opt.code)}
              >
                {opt.code.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="onboarding-section">
          <div className="onboarding-label">{t('settings.service')}</div>
          <div className="provider-cards">
            <button
              type="button"
              className={`provider-card ${selectedProvider === 'apple' ? 'selected' : ''}`}
              onClick={() => setSelectedProvider('apple')}
            >
              <Music2 size={22} />
              <div className="provider-card-title">Apple Music</div>
              <div className="provider-card-desc">
                Sign in with Apple ID for full library, playlists &amp; lyrics
              </div>
            </button>

            <button
              type="button"
              className={`provider-card ${selectedProvider === 'ytm' ? 'selected' : ''}`}
              onClick={() => setSelectedProvider('ytm')}
            >
              <PlaySquare size={22} />
              <div className="provider-card-title">YouTube Music</div>
              <div className="provider-card-desc">
                10-band EQ, music videos, SponsorBlock &amp; vocal reduction
              </div>
            </button>
          </div>
        </div>

        <div className="onboarding-section">
          <div className="onboarding-label">Layout style</div>
          <div className="skin-choice-row" role="group" aria-label="Layout style">
            <button
              type="button"
              data-skin-option="apple"
              className={`skin-choice-btn ${selectedSkin === 'apple' ? 'selected' : ''}`}
              onClick={() => setSelectedSkin('apple')}
            >
              Studio Top Bar
            </button>
            <button
              type="button"
              data-skin-option="spotify"
              className={`skin-choice-btn ${selectedSkin === 'spotify' ? 'selected' : ''}`}
              onClick={() => setSelectedSkin('spotify')}
            >
              Deck Bottom Bar
            </button>
          </div>
        </div>

        <div className="onboarding-actions">
          <button
            type="button"
            className="btn-primary onboarding-cta"
            disabled={busy}
            onClick={() => void finishAndContinue(true)}
          >
            {selectedProvider === 'apple' ? t('home.signInApple') : t('home.signInYtm')}
          </button>
          <button
            type="button"
            data-onboard-skip="true"
            className="btn-ghost"
            disabled={busy}
            onClick={() => void finishAndContinue(false)}
          >
            Continue without signing in
          </button>
        </div>
      </div>
    </dialog>
  );
};
