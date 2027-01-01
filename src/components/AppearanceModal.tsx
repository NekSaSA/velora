import React, { useEffect, useRef } from 'react';
import { ImagePlus, RotateCcw, Trash2, X } from 'lucide-react';
import {
  DEFAULT_CUSTOM,
  type FontPreset,
  type PlayerPosition,
  type SurfaceTheme,
  type UiDensity,
} from '../../electron/services/types';
import { useApp } from '../context/AppContext';

const ACCENT_PRESETS = [
  { label: 'Crimson Red', color: '#FA243C' },
  { label: 'Emerald Green', color: '#1DB954' },
  { label: 'Cobalt Blue', color: '#2F80FF' },
  { label: 'Electric Violet', color: '#9B51E0' },
  { label: 'Warm Amber', color: '#F59E0B' },
  { label: 'Mint Teal', color: '#14B8A6' },
  { label: 'Monochrome', color: '#E5E7EB' },
];

export const AppearanceModal: React.FC = () => {
  const { settings, updateCustom, showAppearanceModal, setShowAppearanceModal, showToast, t } =
    useApp();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const custom = settings.custom ?? DEFAULT_CUSTOM;

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (showAppearanceModal && !dlg.open) {
      dlg.showModal();
      dlg.focus({ preventScroll: true });
    } else if (!showAppearanceModal && dlg.open) dlg.close();
  }, [showAppearanceModal]);

  const handlePickWallpaper = async () => {
    const res = await window.sonora?.appearance.pickWallpaper();
    if (res?.ok && res.dataUrl) {
      await updateCustom({ wallpaperDataUrl: res.dataUrl });
      showToast('Фоновое изображение установлено');
    } else if (res?.error) {
      showToast(res.error);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="apple-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="appearance-title"
      onClose={() => setShowAppearanceModal(false)}
      onClick={(e) => {
        if (e.target === dialogRef.current) setShowAppearanceModal(false);
      }}
    >
      <div className="dialog-header">
        <h1 id="appearance-title" className="dialog-title">
          {t('appearance.title')}
        </h1>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close"
          onClick={() => setShowAppearanceModal(false)}
        >
          <X size={18} />
        </button>
      </div>

      <div className="dialog-body form-stack" style={{ gap: 18 }}>
        {/* 2-Card Skin Switcher: Apple Music vs Spotify */}
        <div>
          <div className="custom-section-label">Стиль интерфейса</div>
          <div className="skin-picker-grid">
            <button
              type="button"
              data-skin-option="apple"
              className={`skin-card ${custom.skin === 'apple' ? 'active' : ''}`}
              onClick={() => void updateCustom({ skin: 'apple' })}
            >
              <div className="skin-preview apple">
                <div className="sp-side" />
                <div className="sp-main">
                  <div className="sp-topbar" />
                  <div className="sp-cards">
                    <span />
                    <span />
                    <span />
                  </div>
                </div>
              </div>
              <div className="skin-card-name">Studio Top</div>
              <div className="skin-card-sub">Верхняя консоль и стекло</div>
            </button>

            <button
              type="button"
              data-skin-option="spotify"
              className={`skin-card ${custom.skin === 'spotify' ? 'active' : ''}`}
              onClick={() => void updateCustom({ skin: 'spotify' })}
            >
              <div className="skin-preview spotify">
                <div className="sp-row">
                  <div className="sp-side" />
                  <div className="sp-main">
                    <div className="sp-cards">
                      <span />
                      <span />
                      <span />
                    </div>
                  </div>
                </div>
                <div className="sp-bottom" />
              </div>
              <div className="skin-card-name">Deck Bottom</div>
              <div className="skin-card-sub">Нижний плеер и блоки</div>
            </button>
          </div>
        </div>

        {/* Player Position & Surface Theme */}
        <div className="custom-two-col">
          <div>
            <div className="custom-section-label">Позиция плеера</div>
            <div className="segment-tabs" style={{ marginBottom: 0, width: '100%' }}>
              {(
                [
                  ['auto', 'Авто'],
                  ['top', 'Сверху'],
                  ['bottom', 'Снизу'],
                  ['floating', 'Парящая'],
                ] as Array<[PlayerPosition, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  style={{ flex: 1, padding: '0 6px' }}
                  className={`segment-tab ${custom.playerPosition === id ? 'active' : ''}`}
                  onClick={() => void updateCustom({ playerPosition: id })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="custom-section-label">Тема поверхностей</div>
            <div className="segment-tabs" style={{ marginBottom: 0, width: '100%' }}>
              {(
                [
                  ['dark', 'Тёмная'],
                  ['oled', 'OLED'],
                  ['light', 'Светлая'],
                ] as Array<[SurfaceTheme, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  style={{ flex: 1, padding: '0 8px' }}
                  className={`segment-tab ${custom.surfaceTheme === id ? 'active' : ''}`}
                  onClick={() => void updateCustom({ surfaceTheme: id })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Accent Color Swatches + Custom Color Picker */}
        <div>
          <div className="custom-section-label">Акцентный цвет</div>
          <div className="accent-swatches">
            {ACCENT_PRESETS.map((p) => (
              <button
                key={p.color}
                type="button"
                className={`accent-swatch ${
                  custom.accentColor.toUpperCase() === p.color.toUpperCase() ? 'active' : ''
                }`}
                style={{ background: p.color }}
                title={p.label}
                aria-label={p.label}
                onClick={() => void updateCustom({ accentColor: p.color })}
              />
            ))}
            <label className="accent-picker-wrap" title="Свой цвет">
              <input
                type="color"
                value={custom.accentColor}
                onChange={(e) => void updateCustom({ accentColor: e.target.value })}
              />
              <span>Свой</span>
            </label>
          </div>
        </div>

        <div className="setting-row" style={{ padding: '6px 0' }}>
          <div>
            <div className="setting-label">{t('appearance.adaptiveAccent')}</div>
            <div className="setting-desc">{t('appearance.adaptiveAccentDesc')}</div>
          </div>
          <button
            type="button"
            className={`toggle-btn ${custom.adaptiveAccent ? 'on' : ''}`}
            role="switch"
            aria-checked={custom.adaptiveAccent}
            onClick={() => void updateCustom({ adaptiveAccent: !custom.adaptiveAccent })}
          >
            <span className="toggle-knob" />
          </button>
        </div>

        <div>
          <div className="custom-section-label">{t('appearance.iconStyle')}</div>
          <div className="segment-tabs" style={{ marginBottom: 0, width: '100%' }}>
            {(
              [
                ['thin', 'Thin'],
                ['regular', 'Regular'],
                ['bold', 'Bold'],
              ] as Array<['thin' | 'regular' | 'bold', string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                style={{ flex: 1 }}
                className={`segment-tab ${(custom.iconStyle || 'regular') === id ? 'active' : ''}`}
                onClick={() => void updateCustom({ iconStyle: id })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Custom Wallpaper */}
        <div className="wallpaper-box">
          <div className="setting-row" style={{ padding: '0 0 10px', borderBottom: 'none' }}>
            <div>
              <div className="setting-label">Фоновые обои</div>
              <div className="setting-desc">Своя картинка PNG/JPG/WEBP с мягким блюром</div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn-secondary"
                style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                onClick={() => void handlePickWallpaper()}
              >
                <ImagePlus size={14} />
                <span>Выбрать</span>
              </button>
              {custom.wallpaperDataUrl && (
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ height: 32, padding: '0 10px' }}
                  onClick={() => void updateCustom({ wallpaperDataUrl: '' })}
                  title="Убрать обои"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </div>

          {custom.wallpaperDataUrl && (
            <div className="custom-two-col">
              <label className="form-label">
                <span>Размытие ({custom.wallpaperBlur} px)</span>
                <input
                  type="range"
                  min={0}
                  max={36}
                  value={custom.wallpaperBlur}
                  className="apple-slider"
                  onChange={(e) => void updateCustom({ wallpaperBlur: Number(e.target.value) })}
                />
              </label>
              <label className="form-label">
                <span>Затемнение ({custom.wallpaperDim}%)</span>
                <input
                  type="range"
                  min={25}
                  max={92}
                  value={custom.wallpaperDim}
                  className="apple-slider"
                  onChange={(e) => void updateCustom({ wallpaperDim: Number(e.target.value) })}
                />
              </label>
            </div>
          )}
        </div>

        {/* Geometry & Typography */}
        <div className="custom-two-col">
          <div>
            <div className="custom-section-label">Скругления углов</div>
            <div className="segment-tabs" style={{ marginBottom: 0, width: '100%' }}>
              {[
                [4, 'Острые'],
                [10, 'База'],
                [16, 'Мягкие'],
              ].map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  style={{ flex: 1 }}
                  className={`segment-tab ${custom.radiusPx === val ? 'active' : ''}`}
                  onClick={() => void updateCustom({ radiusPx: Number(val) })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="custom-section-label">Плотность списков</div>
            <div className="segment-tabs" style={{ marginBottom: 0, width: '100%' }}>
              {(
                [
                  ['compact', 'Компакт'],
                  ['comfortable', 'Норма'],
                  ['spacious', 'Воздух'],
                ] as Array<[UiDensity, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  style={{ flex: 1 }}
                  className={`segment-tab ${custom.density === id ? 'active' : ''}`}
                  onClick={() => void updateCustom({ density: id })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="custom-two-col">
          <label className="form-label">
            <span>Ширина сайдбара ({custom.sidebarWidth} px)</span>
            <input
              type="range"
              min={210}
              max={300}
              value={custom.sidebarWidth}
              className="apple-slider"
              onChange={(e) => void updateCustom({ sidebarWidth: Number(e.target.value) })}
            />
          </label>

          <div>
            <div className="custom-section-label">Шрифт</div>
            <select
              className="eq-select"
              style={{ width: '100%' }}
              value={custom.fontPreset}
              onChange={(e) => void updateCustom({ fontPreset: e.target.value as FontPreset })}
            >
              <option value="system">Системный (Apple / Windows)</option>
              <option value="geometric">Геометрический</option>
              <option value="editorial">Классический с засечками</option>
            </select>
          </div>
        </div>
      </div>

      <div className="dialog-footer" style={{ justifyContent: 'space-between' }}>
        <button
          type="button"
          className="btn-ghost"
          onClick={() => void updateCustom({ ...DEFAULT_CUSTOM })}
        >
          <RotateCcw size={14} />
          <span>Сбросить</span>
        </button>
        <button
          type="button"
          className="btn-primary"
          onClick={() => setShowAppearanceModal(false)}
        >
          Готово
        </button>
      </div>
    </dialog>
  );
};
