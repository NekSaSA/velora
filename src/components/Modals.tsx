import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { APPLE_STOREFRONT_LABELS } from '../../electron/services/types';
import type { AppleStorefront, WindowMaterial } from '../../electron/services/types';
import {
  Check,
  Copy,
  Disc3,
  Download,
  ExternalLink,
  Heart,
  ListEnd,
  ListPlus,
  LogOut,
  Mic2,
  Moon,
  Play,
  Radio,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { LANGUAGE_OPTIONS } from '../i18n';
import { APP_VERSION } from '../utils/updater';

const MOBILE_PWA_URL = 'https://neksasa.github.io/velora/';

const MOBILE_COPY = {
  en: {
    copied: 'Link copied',
    copyFail: 'Could not copy link',
    copy: 'Copy',
    copiedBtn: 'Copied',
    open: 'Open',
    close: 'Close',
    qrAlt: 'QR code to install Velora on iPhone',
    step1: 'Point your iPhone camera at the QR code and open the link in Safari.',
    step2: 'Tap Share → Add to Home Screen to install Velora free with no app store.',
    note: 'Works 100% standalone on iPhone — even when your PC is turned off.',
  },
  ru: {
    copied: 'Ссылка скопирована',
    copyFail: 'Не удалось скопировать ссылку',
    copy: 'Копировать',
    copiedBtn: 'Готово',
    open: 'Открыть',
    close: 'Закрыть',
    qrAlt: 'QR-код для установки Velora на iPhone',
    step1: 'Наведите камеру iPhone на QR-код и откройте ссылку в Safari.',
    step2: 'Нажмите «Поделиться» → «На экран Домой» — Velora установится бесплатно без App Store.',
    note: 'Работает на 100% автономно на iPhone — даже когда ПК выключен.',
  },
  de: {
    copied: 'Link kopiert',
    copyFail: 'Link konnte nicht kopiert werden',
    copy: 'Kopieren',
    copiedBtn: 'Kopiert',
    open: 'Öffnen',
    close: 'Schließen',
    qrAlt: 'QR-Code zur Installation von Velora auf dem iPhone',
    step1: 'Richte die iPhone-Kamera auf den QR-Code und öffne den Link in Safari.',
    step2: 'Tippe auf Teilen → Zum Home-Bildschirm, um Velora kostenlos zu installieren.',
    note: 'Läuft zu 100 % eigenständig auf dem iPhone — auch wenn der PC ausgeschaltet ist.',
  },
} as const;

export const MobileConnectModal: React.FC = () => {
  const { showMobileModal, setShowMobileModal, showToast, lang } = useApp();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [qrSvg, setQrSvg] = useState('');
  const [copied, setCopied] = useState(false);

  const copy = MOBILE_COPY[lang] || MOBILE_COPY.en;

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (showMobileModal && !dlg.open) {
      setCopied(false);
      dlg.showModal();
      dlg.focus({ preventScroll: true });
      void QRCode.toString(MOBILE_PWA_URL, {
        type: 'svg',
        margin: 1,
        width: 210,
        color: {
          dark: '#141416',
          light: '#FFFFFF',
        },
      })
        .then(setQrSvg)
        .catch(() => setQrSvg(''));
    } else if (!showMobileModal && dlg.open) {
      dlg.close();
    }
  }, [showMobileModal]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(MOBILE_PWA_URL);
      setCopied(true);
      showToast(copy.copied);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast(copy.copyFail);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="apple-dialog compact"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="mobile-connect-title"
      onClose={() => setShowMobileModal(false)}
      onClick={(e) => {
        if (e.target === dialogRef.current) setShowMobileModal(false);
      }}
    >
      <div className="dialog-header">
        <h1 id="mobile-connect-title" className="dialog-title">
          Velora for iPhone
        </h1>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setShowMobileModal(false)}
          aria-label={copy.close}
        >
          <X size={18} />
        </button>
      </div>

      <div className="dialog-body form-stack" style={{ gap: 14, alignItems: 'center' }}>
        {qrSvg ? (
          <img
            className="mobile-qr-card"
            alt={copy.qrAlt}
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}`}
            width={210}
            height={210}
          />
        ) : (
          <div className="skeleton" style={{ width: 210, height: 210 }} />
        )}

        <div className="mobile-link-row">
          <span className="mobile-url-text">{MOBILE_PWA_URL}</span>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ height: 32, padding: '0 12px' }}
              onClick={() => void handleCopy()}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? copy.copiedBtn : copy.copy}</span>
            </button>
          </div>
        </div>

        <ol className="connect-steps" style={{ width: '100%' }}>
          <li>{copy.step1}</li>
          <li>{copy.step2}</li>
        </ol>

        <p className="mobile-standalone-note">{copy.note}</p>
      </div>
    </dialog>
  );
};

export const ConnectAccountModal: React.FC = () => {
  const { showLoginModal, setShowLoginModal, showToast, lang } = useApp();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [rawInput, setRawInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isRu = lang === 'ru';
  const isDe = lang === 'de';

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (showLoginModal && !dlg.open) {
      setRawInput('');
      setError(null);
      dlg.showModal();
      dlg.focus({ preventScroll: true });
    } else if (!showLoginModal && dlg.open) {
      dlg.close();
    }
  }, [showLoginModal]);

  const handleDirectLogin = async () => {
    if (!window.sonora?.auth.openYtmLogin) return;
    setShowLoginModal(false);
    try {
      await window.sonora.auth.openYtmLogin();
    } catch {
      showToast(isRu ? 'Не удалось открыть окно входа' : 'Could not open sign-in window');
    }
  };

  const handleOpenBrowser = async () => {
    if (window.sonora) {
      await window.sonora.auth.openExternalYtm();
    } else {
      window.open('https://music.youtube.com', '_blank', 'noopener,noreferrer');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawInput.trim() || !window.sonora) return;
    setBusy(true);
    setError(null);
    try {
      const res = await window.sonora.auth.importCookies(rawInput);
      if (!res.ok) {
        setError(res.error || (isRu ? 'Не удалось распознать сессию YouTube Music' : 'Could not parse YouTube Music session'));
        return;
      }
      if (res.needsConsent) {
        setShowLoginModal(false);
        showToast(isRu ? 'Cookies импортированы — подтвердите выбор в окне YouTube Music' : 'Cookies imported — confirm cookies in the YouTube Music window');
        return;
      }
      if (res.state && !res.state.signedIn && !res.pending) {
        setError(isRu
          ? 'Cookies импортированы, но вход не подтвердился. Скопируйте свежий запрос browse из окна Инкогнито.'
          : 'Cookies imported, but YouTube Music is still signed out. Copy a fresh browse request from an Incognito window.');
        return;
      }
      setShowLoginModal(false);
      showToast(
        res.pending
          ? (isRu ? 'Cookies сохранены — проверяем сессию…' : 'Cookies saved — verifying session…')
          : (isRu ? 'Аккаунт YouTube Music подключён и зашифрован (DPAPI)' : 'YouTube Music connected & saved to encrypted vault')
      );
    } catch {
      setError(isRu ? 'Ошибка при импорте cookies.' : 'Failed to import cookies. Copy the browse request again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="apple-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="connect-account-title"
      onClose={() => setShowLoginModal(false)}
      onClick={(e) => {
        if (e.target === dialogRef.current) setShowLoginModal(false);
      }}
    >
      <form onSubmit={(e) => void handleSubmit(e)}>
        <div className="dialog-header">
          <h1 id="connect-account-title" className="dialog-title">
            {isRu ? 'Подключение YouTube Music' : isDe ? 'YouTube Music verbinden' : 'Connect YouTube Music'}
          </h1>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowLoginModal(false)}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="dialog-body form-stack" style={{ gap: 14 }}>
          {window.sonora?.auth.openYtmLogin && (
            <div className="connect-direct-card" style={{ padding: 14, borderRadius: 10, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                {isRu ? 'Способ 1 — Прямой вход в окне Velora (рекомендуется)' : isDe ? 'Methode 1 — Direkte Anmeldung in Velora (empfohlen)' : 'Option 1 — Sign in directly in Velora (recommended)'}
              </div>
              <p className="connect-lead" style={{ margin: 0, fontSize: 12.5 }}>
                {isRu
                  ? 'Окно работает на движке Edge WebView2 — куки обновляются автоматически и сохраняются в зашифрованном хранилище Windows (DPAPI) после перезагрузки ПК.'
                  : isDe
                    ? 'Nutzt Edge WebView2 — Cookies erneuern sich automatisch und bleiben nach dem Neustart erhalten (DPAPI).'
                    : 'Uses native Edge WebView2 so Google cookies auto-rotate and persist across PC reboots inside Windows DPAPI.'}
              </p>
              <div>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void handleDirectLogin()}
                >
                  {isRu ? 'Войти в окне Velora' : isDe ? 'In Velora anmelden' : 'Sign in directly in Velora'}
                </button>
              </div>
            </div>
          )}

          <div style={{ fontWeight: 600, fontSize: 13.5 }}>
            {isRu ? 'Способ 2 — Долговечный импорт из Инкогнито (если Google отклонит окно)' : isDe ? 'Methode 2 — Inkognito-Import (hält nach Neustart)' : 'Option 2 — Reboot-proof Incognito import (fallback)'}
          </div>

          <ol className="connect-steps" style={{ marginTop: 0 }}>
            <li>
              <div>
                {isRu
                  ? 'Откройте окно Инкогнито / InPrivate (Ctrl+Shift+N) и войдите на music.youtube.com.'
                  : isDe
                    ? 'Inkognito-/InPrivate-Fenster (Strg+Umschalt+N) öffnen und bei music.youtube.com anmelden.'
                    : 'Open an Incognito / InPrivate window (Ctrl+Shift+N) and sign into music.youtube.com.'}
              </div>
              <div style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="btn-secondary connect-open-btn"
                  onClick={() => void handleOpenBrowser()}
                >
                  <ExternalLink size={14} />
                  <span>{isRu ? 'Открыть music.youtube.com' : 'Open music.youtube.com'}</span>
                </button>
              </div>
            </li>
            <li>
              {isRu
                ? <>Нажмите <code>F12</code> → <strong>Network</strong> → <code>F5</code> → фильтр <code>browse</code> → правый клик → <strong>Copy as cURL (bash)</strong>.</>
                : <>Press <code>F12</code> → <strong>Network</strong> → <code>F5</code> → filter <code>browse</code> → right-click → <strong>Copy as cURL (bash)</strong>.</>}
            </li>
            <li>
              {isRu
                ? <>Вставьте запрос ниже и <strong>просто закройте окно Инкогнито</strong> (не нажимайте «Выйти») — браузер не будет сбрасывать сессию после перезагрузки.</>
                : <>Paste below, then <strong>simply close the Incognito window</strong> (do not click Sign out) so your main browser never rotates Velora&apos;s session.</>}
            </li>
          </ol>

          <label className="form-label">
            <span>{isRu ? 'Данные запроса из браузера' : 'Browser request data'}</span>
            <textarea
              className="field-textarea"
              rows={4}
              placeholder={isRu ? 'Вставьте скопированный cURL (bash/cmd) или Cookie…' : 'Paste copied cURL (bash/cmd) or Cookie string…'}
              value={rawInput}
              onChange={(e) => {
                setRawInput(e.target.value);
                if (error) setError(null);
              }}
              spellCheck={false}
            />
          </label>

          {error && (
            <div className="connect-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="dialog-footer">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setShowLoginModal(false)}
          >
            {isRu ? 'Отмена' : 'Cancel'}
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !rawInput.trim()}>
            {busy ? (isRu ? 'Подключаем…' : 'Connecting…') : (isRu ? 'Импортировать сессию' : 'Import session')}
          </button>
        </div>
      </form>
    </dialog>
  );
};

export const NewPlaylistModal: React.FC = () => {
  const {
    showNewPlaylistModal,
    setShowNewPlaylistModal,
    refreshPlaylists,
    navigate,
    auth,
    login,
    showToast,
  } = useApp();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (showNewPlaylistModal && !dlg.open) {
      setTitle('');
      setDesc('');
      dlg.showModal();
      dlg.focus({ preventScroll: true });
    } else if (!showNewPlaylistModal && dlg.open) {
      dlg.close();
    }
  }, [showNewPlaylistModal]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (!auth.signedIn) {
      setShowNewPlaylistModal(false);
      await login();
      return;
    }
    setBusy(true);
    try {
      const res = await window.sonora?.ytm.createPlaylist(title.trim(), desc.trim());
      await refreshPlaylists();
      setShowNewPlaylistModal(false);
      showToast('Плейлист создан');
      if (res?.playlistId) {
        navigate({ page: 'playlist', id: `VL${res.playlistId}` });
      }
    } catch {
      showToast('Не удалось создать плейлист');
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="apple-dialog compact"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="new-pl-title"
      onClose={() => setShowNewPlaylistModal(false)}
      onClick={(e) => {
        if (e.target === dialogRef.current) setShowNewPlaylistModal(false);
      }}
    >
      <form onSubmit={(e) => void handleCreate(e)}>
        <div className="dialog-header">
          <h1 id="new-pl-title" className="dialog-title">
            Новый плейлист
          </h1>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowNewPlaylistModal(false)}
            aria-label="Закрыть"
          >
            <X size={18} />
          </button>
        </div>
        <div className="dialog-body form-stack">
          <label className="form-label">
            <span>Название</span>
            <input
              type="text"
              className="field-input"
              placeholder="Например, Ночной драйв"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              autoFocus
              required
            />
          </label>
          <label className="form-label">
            <span>Описание (необязательно)</span>
            <input
              type="text"
              className="field-input"
              placeholder="Короткая заметка о настроении"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
          </label>
        </div>
        <div className="dialog-footer">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setShowNewPlaylistModal(false)}
          >
            Отмена
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !title.trim()}>
            {busy ? 'Создаём…' : 'Создать'}
          </button>
        </div>
      </form>
    </dialog>
  );
};

export const AddToPlaylistModal: React.FC = () => {
  const { addToPlaylistTrack, setAddToPlaylistTrack, playlists, showToast, auth, login } = useApp();
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (addToPlaylistTrack && !dlg.open) {
      dlg.showModal();
      dlg.focus({ preventScroll: true });
    }
    else if (!addToPlaylistTrack && dlg.open) dlg.close();
  }, [addToPlaylistTrack]);

  const editable = playlists.filter((p) => p.isEditable);

  const handleAdd = async (playlistId: string, name: string) => {
    if (!addToPlaylistTrack || !window.sonora) return;
    try {
      await window.sonora.ytm.addTrackToPlaylist(playlistId, addToPlaylistTrack.videoId);
      showToast(`Добавлено в «${name}»`);
      setAddToPlaylistTrack(null);
    } catch {
      showToast('Не удалось добавить трек');
    }
  };

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="apple-dialog compact"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="add-pl-title"
      onClose={() => setAddToPlaylistTrack(null)}
      onClick={(e) => {
        if (e.target === dialogRef.current) setAddToPlaylistTrack(null);
      }}
    >
      <div className="dialog-header">
        <h1 id="add-pl-title" className="dialog-title">
          Добавить в плейлист
        </h1>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setAddToPlaylistTrack(null)}
          aria-label="Закрыть"
        >
          <X size={18} />
        </button>
      </div>
      <div className="dialog-body">
        {!auth.signedIn ? (
          <div className="empty-state" style={{ padding: 24 }}>
            <p>Войдите в YouTube Music, чтобы редактировать плейлисты</p>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                setAddToPlaylistTrack(null);
                void login();
              }}
            >
              Войти
            </button>
          </div>
        ) : editable.length === 0 ? (
          <div className="empty-state" style={{ padding: 24 }}>
            <p>Нет доступных плейлистов</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {editable.map((pl) => (
              <button
                key={pl.browseId}
                type="button"
                className="nav-item"
                style={{ height: 46 }}
                onClick={() => void handleAdd(pl.playlistId, pl.title)}
              >
                {pl.thumbnail && (
                  <img
                    src={pl.thumbnail}
                    alt=""
                    style={{ width: 32, height: 32, borderRadius: 6, objectFit: 'cover' }}
                  />
                )}
                <span>{pl.title}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </dialog>
  );
};

export const SettingsModal: React.FC = () => {
  const {
    showSettingsModal,
    setShowSettingsModal,
    settings,
    updateSettings,
    updateCustom,
    auth,
    login,
    signOut,
    provider,
    capabilities,
    switchProvider,
    setAppleStorefront,
    setShowEqModal,
    setShowMobileModal,
    setShowAppearanceModal,
    showToast,
    lang,
    setLanguage,
    t,
    updateCheck,
  } = useApp();
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (showSettingsModal && !dlg.open) {
      dlg.showModal();
      dlg.focus({ preventScroll: true });
    } else if (!showSettingsModal && dlg.open) dlg.close();
  }, [showSettingsModal]);

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="apple-dialog compact"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="settings-title"
      onClose={() => setShowSettingsModal(false)}
      onClick={(e) => {
        if (e.target === dialogRef.current) setShowSettingsModal(false);
      }}
    >
      <div className="dialog-header">
        <h1 id="settings-title" className="dialog-title">
          {t('settings.title')}
        </h1>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setShowSettingsModal(false)}
          aria-label="Close"
        >
          <X size={18} />
        </button>
      </div>
      <div className="dialog-body">
        <div className="setting-row">
          <div>
            <div className="setting-label">{t('settings.language')}</div>
            <div className="setting-desc">{t('settings.languageDesc')}</div>
          </div>
          <div className="skin-quick-toggle" role="group" aria-label={t('settings.language')}>
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                className={lang === opt.code ? 'active' : ''}
                onClick={() => void setLanguage(opt.code)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {window.sonora?.runtime === 'webview2' && (
          <div className="setting-row">
            <div>
              <div className="setting-label">{t('settings.service')}</div>
              <div className="setting-desc">Switch between Apple Music and YouTube Music</div>
            </div>
            <div className="skin-quick-toggle" role="group" aria-label="Музыкальный сервис">
              <button
                type="button"
                className={provider === 'apple' ? 'active' : ''}
                onClick={() => void switchProvider('apple')}
              >
                Apple Music
              </button>
              <button
                type="button"
                className={provider === 'ytm' ? 'active' : ''}
                onClick={() => void switchProvider('ytm')}
              >
                YouTube Music
              </button>
            </div>
          </div>
        )}

        <div className="setting-row">
          <div>
            <div className="setting-label">
              {provider === 'apple' ? 'Apple Music Account' : 'YouTube Music Account'}
            </div>
            <div className="setting-desc">
              {auth.signedIn
                ? `${auth.accountName || (provider === 'apple' ? 'Apple ID' : 'Google')} ${auth.accountEmail ? `· ${auth.accountEmail}` : ''}`
                : provider === 'apple'
                  ? 'Signed out — charts and 30-sec previews are available'
                  : 'Signed out — browse mode active'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            {window.sonora?.runtime === 'webview2' && provider === 'ytm' && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  void window.sonora?.provider?.openYtmWindow?.();
                }}
              >
                Player Window
              </button>
            )}
            {auth.signedIn ? (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void signOut()}
              >
                <LogOut size={15} />
                <span>Sign out</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setShowSettingsModal(false);
                  void login();
                }}
              >
                Sign in
              </button>
            )}
          </div>
        </div>

        {provider === 'apple' && (
          <div className="setting-row">
            <div>
              <div className="setting-label">Apple Music Storefront</div>
              <div className="setting-desc">Region for charts, recommendations, and search</div>
            </div>
            <select
              className="eq-select"
              value={settings.appleStorefront || 'de'}
              onChange={(e) => void setAppleStorefront(e.target.value as AppleStorefront)}
            >
              {(Object.keys(APPLE_STOREFRONT_LABELS) as AppleStorefront[]).map((code) => (
                <option key={code} value={code}>
                  {APPLE_STOREFRONT_LABELS[code]}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="setting-row">
          <div>
            <div className="setting-label">{t('settings.theme')}</div>
            <div className="setting-desc">Dark, OLED, or Light surface theme</div>
          </div>
          {(() => {
            const isLight = (settings.custom?.surfaceTheme ?? settings.theme) === 'light';
            return (
              <button
                type="button"
                data-theme-toggle="true"
                className="btn-secondary"
                onClick={() => void updateCustom({ surfaceTheme: isLight ? 'dark' : 'light' })}
              >
                {isLight ? <Sun size={15} /> : <Moon size={15} />}
                <span>{isLight ? 'Light' : 'Dark'}</span>
              </button>
            );
          })()}
        </div>

        {window.sonora?.runtime === 'webview2' && (
        <div className="setting-row">
          <div>
            <div className="setting-label">{t('settings.sponsorBlock')}</div>
            <div className="setting-desc">{t('settings.sponsorBlockDesc')}</div>
          </div>
          <button
            type="button"
            className={`toggle-btn ${settings.sponsorBlock !== false ? 'on' : ''}`}
            role="switch"
            aria-checked={settings.sponsorBlock !== false}
            onClick={() => void updateSettings({ sponsorBlock: !(settings.sponsorBlock !== false) })}
          >
            <span className="toggle-knob" />
          </button>
        </div>
        )}

        <div className="setting-row">
          <div>
            <div className="setting-label">{t('settings.romanization')}</div>
            <div className="setting-desc">{t('settings.romanizationDesc')}</div>
          </div>
          <button
            type="button"
            className={`toggle-btn ${settings.showRomanization ? 'on' : ''}`}
            role="switch"
            aria-checked={Boolean(settings.showRomanization)}
            onClick={() => void updateSettings({ showRomanization: !settings.showRomanization })}
          >
            <span className="toggle-knob" />
          </button>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">{t('settings.updates')} · v{APP_VERSION}</div>
            <div className="setting-desc">
              {updateCheck.latestVersion
                ? t('settings.updateAvailable', { v: updateCheck.latestVersion })
                : updateCheck.checked
                  ? t('settings.upToDate')
                  : 'Check GitHub Releases for new Velora versions'}
            </div>
          </div>
          {updateCheck.latestVersion && updateCheck.releaseUrl ? (
            <a
              className="btn-primary"
              href={updateCheck.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 14px', fontSize: 13 }}
            >
              <ExternalLink size={14} />
              <span>v{updateCheck.latestVersion}</span>
            </a>
          ) : (
            <button
              type="button"
              className="btn-secondary"
              disabled={updateCheck.checking}
              onClick={() => void updateCheck.checkForUpdates()}
            >
              {updateCheck.checking ? 'Checking…' : t('settings.checkUpdates')}
            </button>
          )}
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Autoplay</div>
            <div className="setting-desc">Play similar tracks after the queue ends</div>
          </div>
          <button
            type="button"
            className={`toggle-btn ${settings.autoplay ? 'on' : ''}`}
            role="switch"
            aria-checked={settings.autoplay}
            onClick={() => void updateSettings({ autoplay: !settings.autoplay })}
          >
            <span className="toggle-knob" />
          </button>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">{t('settings.appearance')}</div>
            <div className="setting-desc">Layout style, colors, wallpaper, fonts, and icons</div>
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setShowSettingsModal(false);
              setShowAppearanceModal(true);
            }}
          >
            Open
          </button>
        </div>

        {capabilities.mobileServer && (
          <div className="setting-row">
            <div>
              <div className="setting-label">Velora on iPhone</div>
              <div className="setting-desc">QR code to open the local PWA in Safari</div>
            </div>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setShowSettingsModal(false);
                setShowMobileModal(true);
              }}
            >
              <Smartphone size={15} />
              <span>Открыть</span>
            </button>
          </div>
        )}

        <div className="setting-row">
          <div>
            <div className="setting-label">Discord Rich Presence</div>
            <div className="setting-desc">Show the current track and artwork on Discord</div>
          </div>
          <button
            type="button"
            className={`toggle-btn ${settings.discordRpc ? 'on' : ''}`}
            role="switch"
            aria-checked={settings.discordRpc}
            onClick={() => void updateSettings({ discordRpc: !settings.discordRpc })}
          >
            <span className="toggle-knob" />
          </button>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Стекло Windows 11</div>
            <div className="setting-desc">Прозрачность окна Mica или Acrylic</div>
          </div>
          <select
            className="eq-select"
            value={settings.windowMaterial}
            onChange={(e) =>
              void updateSettings({ windowMaterial: e.target.value as WindowMaterial })
            }
          >
            <option value="none">Выкл (сплошной фон)</option>
            <option value="mica">Mica</option>
            <option value="acrylic">Acrylic</option>
          </select>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Режим Ambient-заставки</div>
            <div className="setting-desc">Скрывать кнопки в караоке через 45 сек простоя</div>
          </div>
          <button
            type="button"
            className={`toggle-btn ${settings.ambientIdle ? 'on' : ''}`}
            role="switch"
            aria-checked={settings.ambientIdle}
            onClick={() => void updateSettings({ ambientIdle: !settings.ambientIdle })}
          >
            <span className="toggle-knob" />
          </button>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Резервная копия</div>
            <div className="setting-desc">Настройки, пресеты EQ и вся статистика в JSON</div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ height: 32, padding: '0 10px', fontSize: 12.5 }}
              onClick={async () => {
                const res = await window.sonora?.backup.export();
                if (res?.ok) showToast('Резервная копия сохранена');
              }}
            >
              <Download size={14} />
              <span>Экспорт</span>
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ height: 32, padding: '0 10px', fontSize: 12.5 }}
              onClick={async () => {
                const res = await window.sonora?.backup.import();
                if (res?.ok && res.settings) {
                  await updateSettings(res.settings);
                  showToast('Резервная копия восстановлена');
                } else if (res?.error) {
                  showToast(res.error);
                }
              }}
            >
              <Upload size={14} />
              <span>Импорт</span>
            </button>
          </div>
        </div>

        {capabilities.eq ? (
          <div className="setting-row">
            <div>
              <div className="setting-label">Аудио и эквалайзер</div>
              <div className="setting-desc">10-полосный EQ, нормализация, кроссфейд, таймер сна</div>
            </div>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setShowSettingsModal(false);
                setShowEqModal(true);
              }}
            >
              Открыть
            </button>
          </div>
        ) : (
          <div className="setting-row">
            <div>
              <div className="setting-label">Аудиопоток Apple Music</div>
              <div className="setting-desc">
                Звук идёт напрямую через Widevine DRM (10-полосный EQ скрыт ради совместимости)
              </div>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
};

export const TrackContextMenu: React.FC = () => {
  const {
    contextMenu,
    closeContextMenu,
    likedIds,
    navigate,
    openArtist,
    setAddToPlaylistTrack,
    showToast,
  } = useApp();
  const { playTrack, playNextInQueue, addToQueue, startRadio, toggleLike } = usePlayer();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!contextMenu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(contextMenu.x, window.innerWidth - rect.width - 8));
    const top = Math.max(8, Math.min(contextMenu.y, window.innerHeight - rect.height - 8));
    setPos({ left, top });
  }, [contextMenu]);

  if (!contextMenu) return null;
  const { track, x, y, playlistId, onRemoved } = contextMenu;
  const isLiked = likedIds.has(track.videoId);
  const artist = track.artists?.[0];

  const handleRemoveFromPlaylist = async () => {
    if (!playlistId || !track.setVideoId || !window.sonora) return;
    try {
      await window.sonora.ytm.removeTrackFromPlaylist(playlistId, track.videoId, track.setVideoId);
      showToast('Трек удалён из плейлиста');
      onRemoved?.();
    } catch {
      showToast('Не удалось удалить трек');
    }
  };

  return (
    <div
      ref={menuRef}
      className="context-menu"
      style={{ left: pos ? pos.left : x, top: pos ? pos.top : y }}
      onClick={(e) => e.stopPropagation()}
      role="menu"
    >
      <button
        type="button"
        className="context-menu-item"
        onClick={() => {
          void playTrack(track);
          closeContextMenu();
        }}
      >
        <Play size={14} />
        <span>Воспроизвести</span>
      </button>
      <button
        type="button"
        className="context-menu-item"
        onClick={() => {
          playNextInQueue(track);
          closeContextMenu();
        }}
      >
        <ListEnd size={14} />
        <span>Воспроизвести следующим</span>
      </button>
      <button
        type="button"
        className="context-menu-item"
        onClick={() => {
          addToQueue(track);
          closeContextMenu();
        }}
      >
        <ListPlus size={14} />
        <span>Добавить в очередь</span>
      </button>
      <button
        type="button"
        className="context-menu-item"
        onClick={() => {
          void startRadio(track);
          closeContextMenu();
        }}
      >
        <Radio size={14} />
        <span>Начать радио по треку</span>
      </button>

      <div className="context-menu-sep" />

      <button
        type="button"
        className="context-menu-item"
        onClick={() => {
          void toggleLike(track);
          closeContextMenu();
        }}
      >
        <Heart size={14} fill={isLiked ? 'currentColor' : 'none'} />
        <span>{isLiked ? 'Убрать из «Любимых»' : 'Добавить в «Любимые»'}</span>
      </button>
      <button
        type="button"
        className="context-menu-item"
        onClick={() => {
          setAddToPlaylistTrack(track);
          closeContextMenu();
        }}
      >
        <ListPlus size={14} />
        <span>Добавить в плейлист…</span>
      </button>

      {playlistId && track.setVideoId && (
        <button
          type="button"
          className="context-menu-item"
          onClick={() => {
            void handleRemoveFromPlaylist();
            closeContextMenu();
          }}
        >
          <Trash2 size={14} />
          <span>Удалить из плейлиста</span>
        </button>
      )}

      {(artist?.name?.trim() || track.album?.id) && <div className="context-menu-sep" />}

      {artist?.name?.trim() && (
        <button
          type="button"
          className="context-menu-item"
          onClick={() => {
            openArtist(artist.name, artist.id);
            closeContextMenu();
          }}
        >
          <Mic2 size={14} />
          <span>Перейти к исполнителю</span>
        </button>
      )}
      {track.album?.id && (
        <button
          type="button"
          className="context-menu-item"
          onClick={() => {
            navigate({ page: 'album', browseId: track.album!.id! });
            closeContextMenu();
          }}
        >
          <Disc3 size={14} />
          <span>Перейти к альбому</span>
        </button>
      )}
    </div>
  );
};

export const ToastHost: React.FC = () => {
  const { toasts } = useApp();
  if (toasts.length === 0) return null;
  return (
    <div className="toast-host" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast-item">
          {t.message}
        </div>
      ))}
    </div>
  );
};
