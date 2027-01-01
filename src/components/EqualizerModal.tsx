import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { EQ_FREQUENCIES, EQ_PRESETS, type AudioQuality } from '../../electron/services/types';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';

const FREQ_LABELS = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];

export const EqualizerModal: React.FC = () => {
  const { settings, updateSettings, showEqModal, setShowEqModal } = useApp();
  const { sleepTimerEnd, sleepAfterTrack, setSleepTimerMinutes } = usePlayer();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (showEqModal && !dlg.open) {
      dlg.showModal();
      dlg.focus({ preventScroll: true });
      if (navigator.mediaDevices?.enumerateDevices) {
        void navigator.mediaDevices
          .enumerateDevices()
          .then((list) => setDevices(list.filter((d) => d.kind === 'audiooutput')))
          .catch(() => setDevices([]));
      }
    } else if (!showEqModal && dlg.open) {
      dlg.close();
    }
  }, [showEqModal]);

  const { eq } = settings;

  const curvePath = useMemo(() => {
    const w = 560;
    const h = 76;
    const mid = h / 2;
    const pts = eq.bands.map((db, i) => {
      const x = (i / 9) * w;
      const y = mid - (db / 12) * (h / 2 - 8);
      return [x, y] as const;
    });
    let d = `M ${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const cur = pts[i];
      const cx = (prev[0] + cur[0]) / 2;
      d += ` C ${cx},${prev[1]} ${cx},${cur[1]} ${cur[0]},${cur[1]}`;
    }
    return d;
  }, [eq.bands]);

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="apple-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="eq-dialog-title"
      onClose={() => setShowEqModal(false)}
      onClick={(e) => {
        if (e.target === dialogRef.current) setShowEqModal(false);
      }}
    >
      <div className="dialog-header">
        <h1 id="eq-dialog-title" className="dialog-title">
          Эквалайзер и звук
        </h1>
        <button
          type="button"
          className="icon-btn"
          aria-label="Закрыть"
          onClick={() => setShowEqModal(false)}
        >
          <X size={18} />
        </button>
      </div>

      <div className="dialog-body">
        <div className="eq-top-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className={`toggle-btn ${eq.enabled ? 'on' : ''}`}
              role="switch"
              aria-checked={eq.enabled}
              aria-label="Включить эквалайзер"
              onClick={() => void updateSettings({ eq: { ...eq, enabled: !eq.enabled } })}
            >
              <span className="toggle-knob" />
            </button>
            <span style={{ fontWeight: 600 }}>
              {eq.enabled ? 'Эквалайзер включён' : 'Эквалайзер выключен'}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <select
              className="eq-select"
              value={eq.preset}
              aria-label="Пресет эквалайзера"
              onChange={(e) => {
                const name = e.target.value;
                const bands = EQ_PRESETS[name] || eq.bands;
                void updateSettings({
                  eq: { ...eq, enabled: true, preset: name, bands: [...bands] },
                });
              }}
            >
              {Object.keys(EQ_PRESETS).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
              {eq.preset === 'Custom' && <option value="Custom">Свой пресет</option>}
            </select>
            <button
              type="button"
              className="btn-secondary"
              style={{ height: 34 }}
              onClick={() =>
                void updateSettings({
                  eq: {
                    ...eq,
                    preset: 'Flat',
                    preampDb: 0,
                    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                  },
                })
              }
            >
              Сброс
            </button>
          </div>
        </div>

        <div className="eq-curve-box">
          <svg
            viewBox="0 0 560 76"
            width="100%"
            height="76"
            style={{ display: 'block', overflow: 'visible' }}
            aria-hidden="true"
          >
            <line x1="0" y1="38" x2="560" y2="38" stroke="var(--hairline-strong)" strokeDasharray="4 4" />
            <path
              d={curvePath}
              fill="none"
              stroke={eq.enabled ? 'var(--crimson)' : 'var(--text-tertiary)'}
              strokeWidth="2.6"
              strokeLinecap="round"
            />
          </svg>

          <div className="eq-bands-grid">
            {EQ_FREQUENCIES.map((freq, idx) => {
              const val = eq.bands[idx] ?? 0;
              return (
                <div key={freq} className="eq-band-col">
                  <span className="eq-val">
                    {val > 0 ? `+${val}` : val}
                  </span>
                  <div className="eq-slider-vertical-wrap">
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={val}
                      className="eq-vertical"
                      aria-label={`${FREQ_LABELS[idx]} Гц`}
                      onChange={(e) => {
                        const bands = [...eq.bands];
                        bands[idx] = Number(e.target.value);
                        void updateSettings({
                          eq: { ...eq, enabled: true, preset: 'Custom', bands },
                        });
                      }}
                    />
                  </div>
                  <span className="eq-freq">{FREQ_LABELS[idx]}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Предусиление (Preamp)</div>
            <div className="setting-desc">Защита от перегруза при усилении басов</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="range"
              min={-12}
              max={6}
              step={0.5}
              value={eq.preampDb}
              className="apple-slider"
              style={{ width: 120 }}
              onChange={(e) =>
                void updateSettings({ eq: { ...eq, preampDb: Number(e.target.value) } })
              }
            />
            <span className="eq-val" style={{ width: 42, textAlign: 'right' }}>
              {eq.preampDb > 0 ? `+${eq.preampDb}` : eq.preampDb} дБ
            </span>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Пространственное звучание</div>
            <div className="setting-desc">Мягкий объём и акустика зала (Spatial Audio)</div>
          </div>
          <button
            type="button"
            className={`toggle-btn ${settings.spatialAudio ? 'on' : ''}`}
            role="switch"
            aria-checked={settings.spatialAudio}
            onClick={() => void updateSettings({ spatialAudio: !settings.spatialAudio })}
          >
            <span className="toggle-knob" />
          </button>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Вокал тише (Караоке-минус)</div>
            <div className="setting-desc">Приглушает голос по центру, сохраняя бас</div>
          </div>
          <button
            type="button"
            className={`toggle-btn ${settings.vocalReduction ? 'on' : ''}`}
            role="switch"
            aria-checked={settings.vocalReduction}
            onClick={() => void updateSettings({ vocalReduction: !settings.vocalReduction })}
          >
            <span className="toggle-knob" />
          </button>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Скорость воспроизведения</div>
            <div className="setting-desc">Подходит для slowed, nightcore и подкастов</div>
          </div>
          <select
            className="eq-select"
            value={settings.playbackRate}
            onChange={(e) => void updateSettings({ playbackRate: Number(e.target.value) })}
          >
            {[0.5, 0.75, 0.85, 1, 1.15, 1.25, 1.5, 2].map((r) => (
              <option key={r} value={r}>
                {r}×{r === 1 ? ' (Обычная)' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Устройство вывода</div>
            <div className="setting-desc">Наушники или колонки отдельно от Windows</div>
          </div>
          <select
            className="eq-select"
            style={{ maxWidth: 210 }}
            value={settings.audioDeviceId}
            onChange={(e) => void updateSettings({ audioDeviceId: e.target.value })}
          >
            <option value="default">По умолчанию</option>
            {devices
              .filter((d) => d.deviceId && d.deviceId !== 'default')
              .map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Аудиоустройство'}
                </option>
              ))}
          </select>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Нормализация громкости</div>
            <div className="setting-desc">Выравнивает уровень звука между треками</div>
          </div>
          <button
            type="button"
            className={`toggle-btn ${settings.normalization ? 'on' : ''}`}
            role="switch"
            aria-checked={settings.normalization}
            onClick={() => void updateSettings({ normalization: !settings.normalization })}
          >
            <span className="toggle-knob" />
          </button>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Кроссфейд</div>
            <div className="setting-desc">Плавное затухание при переключении треков</div>
          </div>
          <select
            className="eq-select"
            value={settings.crossfadeSec}
            onChange={(e) => void updateSettings({ crossfadeSec: Number(e.target.value) })}
          >
            <option value={0}>Выключен</option>
            <option value={2}>2 сек</option>
            <option value={4}>4 сек</option>
            <option value={6}>6 сек</option>
            <option value={8}>8 сек</option>
          </select>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Качество аудио</div>
            <div className="setting-desc">Предпочтительный поток YouTube Music</div>
          </div>
          <select
            className="eq-select"
            value={settings.audioQuality}
            onChange={(e) =>
              void updateSettings({ audioQuality: e.target.value as AudioQuality })
            }
          >
            <option value="low">Экономия трафика</option>
            <option value="medium">Стандартное</option>
            <option value="high">Высокое</option>
            <option value="hd">Максимальное (HD)</option>
          </select>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Таймер сна</div>
            <div className="setting-desc">
              {sleepAfterTrack
                ? 'Остановится после текущего трека'
                : sleepTimerEnd
                  ? `Остановится через ~${Math.max(1, Math.ceil((sleepTimerEnd - Date.now()) / 60000))} мин`
                  : 'Отключён'}
            </div>
          </div>
          <select
            className="eq-select"
            value={sleepAfterTrack ? 'track' : sleepTimerEnd ? 'active' : 'off'}
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'off') setSleepTimerMinutes(null);
              else if (v === 'track') setSleepTimerMinutes('track');
              else setSleepTimerMinutes(Number(v));
            }}
          >
            <option value="off">Выключен</option>
            <option value="15">15 мин</option>
            <option value="30">30 мин</option>
            <option value="45">45 мин</option>
            <option value="60">60 мин</option>
            <option value="track">В конце трека</option>
            {sleepTimerEnd && <option value="active">Активен</option>}
          </select>
        </div>
      </div>
    </dialog>
  );
};
