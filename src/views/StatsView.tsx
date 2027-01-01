import React, { useEffect, useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import type { ListeningStats } from '../../electron/services/types';
import { ArtistLinks } from '../components/ArtistLinks';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { formatListeningDuration } from '../utils/format';

export const StatsView: React.FC = () => {
  const { showToast, openArtist, t } = useApp();
  const { playTrack } = usePlayer();
  const [stats, setStats] = useState<ListeningStats | null>(null);

  const exportWrappedCard = async () => {
    if (!stats || stats.totalPlays === 0) {
      showToast('Listen to a few tracks before exporting Wrapped');
      return;
    }
    const W = 1080;
    const H = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Solid obsidian editorial surface
    ctx.fillStyle = '#0E0E12';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#FA243C';
    ctx.fillRect(0, 0, W, 14);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 68px "Segoe UI Variable Display", "Segoe UI", sans-serif';
    ctx.fillText('Velora Wrapped', 84, 146);

    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    ctx.font = '500 28px "Segoe UI", sans-serif';
    ctx.fillText('Personal Listening Summary · ' + new Date().getFullYear(), 84, 198);

    // KPI row
    const kpis = [
      { val: formatListeningDuration(stats.totalSeconds), label: 'Listening time' },
      { val: String(stats.totalPlays), label: 'Tracks played' },
      { val: String(stats.uniqueArtists), label: 'Unique artists' },
    ];
    kpis.forEach((k, idx) => {
      const x = 84 + idx * 316;
      ctx.fillStyle = '#18181F';
      ctx.fillRect(x, 256, 286, 148);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 44px "Segoe UI Variable Display", "Segoe UI", sans-serif';
      ctx.fillText(k.val, x + 28, 326, 232);
      ctx.fillStyle = 'rgba(255,255,255,0.58)';
      ctx.font = '500 22px "Segoe UI", sans-serif';
      ctx.fillText(k.label, x + 28, 368, 232);
    });

    // Top 5 Tracks
    ctx.fillStyle = '#FA243C';
    ctx.font = '600 24px "Segoe UI", sans-serif';
    ctx.fillText('Top tracks', 84, 488);
    (stats.topTracks || []).slice(0, 5).forEach((tr, i) => {
      const y = 550 + i * 74;
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.font = '600 28px "Segoe UI", sans-serif';
      ctx.fillText(String(i + 1), 84, y);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 30px "Segoe UI", sans-serif';
      ctx.fillText(String(tr.title || 'Untitled').slice(0, 40), 132, y, 760);
      ctx.fillStyle = 'rgba(255,255,255,0.58)';
      ctx.font = '400 22px "Segoe UI", sans-serif';
      ctx.fillText(String(tr.artist || '').slice(0, 48), 132, y + 30, 760);
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.font = '600 24px "Segoe UI", sans-serif';
      ctx.fillText(`${tr.plays || 0}x`, 930, y, 90);
    });

    // Top 5 Artists
    ctx.fillStyle = '#FA243C';
    ctx.font = '600 24px "Segoe UI", sans-serif';
    ctx.fillText('Top artists', 84, 962);
    (stats.topArtists || []).slice(0, 5).forEach((ar, i) => {
      const y = 1020 + i * 54;
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.font = '600 26px "Segoe UI", sans-serif';
      ctx.fillText(String(i + 1), 84, y);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 28px "Segoe UI", sans-serif';
      ctx.fillText(String(ar.artist || 'Unknown Artist').slice(0, 38), 132, y, 680);
      ctx.fillStyle = 'rgba(255,255,255,0.58)';
      ctx.font = '500 22px "Segoe UI", sans-serif';
      ctx.fillText(formatListeningDuration(ar.seconds || 0), 832, y, 180);
    });

    ctx.fillStyle = 'rgba(255,255,255,0.38)';
    ctx.font = '500 22px "Segoe UI", sans-serif';
    ctx.fillText('Made locally with Velora · Zero telemetry', 84, 1296);

    const dataUrl = canvas.toDataURL('image/png');
    try {
      const res = await window.sonora?.quote.savePng(dataUrl, 'velora-wrapped.png');
      if (res?.ok) showToast('Wrapped card saved');
      else if ((res as { error?: string } | undefined)?.error) showToast((res as { error?: string }).error!);
    } catch {
      showToast('Failed to export Wrapped card');
    }
  };

  const load = async () => {
    if (!window.sonora) return;
    const s = await window.sonora.stats.get();
    setStats(s);
  };

  useEffect(() => {
    void load();
  }, []);

  const maxHour = Math.max(1, ...(stats?.hourlyDistribution ?? [1]));

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('nav.stats')}</h1>
          <p className="page-subtitle">Your local listening history and favorite artists</p>
        </div>
        <div className="header-actions">
          {stats && stats.totalPlays > 0 && (
            <button type="button" className="btn-primary" onClick={() => void exportWrappedCard()}>
              <Download size={15} />
              <span>{t('stats.exportWrapped')}</span>
            </button>
          )}
          {stats && stats.totalPlays > 0 && (
            <button
              type="button"
              className="btn-ghost"
              onClick={async () => {
                const cleared = await window.sonora?.stats.clear();
                if (cleared) setStats(cleared);
                showToast('Stats cleared');
              }}
            >
              <Trash2 size={15} />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      <div className="stats-kpi-grid">
        <div className="stats-kpi">
          <div className="stats-kpi-val">
            {formatListeningDuration(stats?.totalSeconds ?? 0)}
          </div>
          <div className="stats-kpi-label">Общее время прослушивания</div>
        </div>
        <div className="stats-kpi">
          <div className="stats-kpi-val">{stats?.totalPlays ?? 0}</div>
          <div className="stats-kpi-label">Прослушано треков</div>
        </div>
        <div className="stats-kpi">
          <div className="stats-kpi-val">{stats?.uniqueArtists ?? 0}</div>
          <div className="stats-kpi-label">Разных исполнителей</div>
        </div>
      </div>

      <div className="stats-chart-card">
        <h2 className="section-title">Активность по часам</h2>
        <div className="hour-chart">
          {(stats?.hourlyDistribution ?? new Array(24).fill(0)).map((count, h) => (
            <div key={h} className="hour-bar-col" title={`${h}:00 — ${count} треков`}>
              <div
                className="hour-bar"
                style={{
                  height: `${Math.max(4, (count / maxHour) * 100)}%`,
                  opacity: count > 0 ? 1 : 0.16,
                }}
              />
              <span className="hour-label">{h % 3 === 0 ? h : ''}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="stats-split">
        <section>
          <h2 className="section-title" style={{ marginBottom: 12 }}>
            Топ треков
          </h2>
          {!stats || stats.topTracks.length === 0 ? (
            <p style={{ color: 'var(--text-tertiary)' }}>
              Послушайте несколько треков — здесь появится ваш личный топ
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {stats.topTracks.map((t, i) => (
                <div
                  key={t.videoId}
                  className="queue-item"
                  style={{ gridTemplateColumns: '24px 42px minmax(0,1fr) auto' }}
                  onClick={() =>
                    void playTrack({
                      videoId: t.videoId,
                      title: t.title,
                      artists: [{ name: t.artist }],
                      durationSec: 0,
                      durationText: '',
                      thumbnail: t.thumbnail,
                    })
                  }
                >
                  <span className="track-num" style={{ opacity: 1 }}>
                    {i + 1}
                  </span>
                  <img src={t.thumbnail} alt="" className="queue-art" />
                  <div className="track-main">
                    <div className="track-title">{t.title}</div>
                    <div className="track-artist">
                      <ArtistLinks fallback={t.artist} />
                    </div>
                  </div>
                  <span className="track-dur">{t.plays}×</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section>
          <h2 className="section-title" style={{ marginBottom: 12 }}>
            Топ исполнителей
          </h2>
          {!stats || stats.topArtists.length === 0 ? (
            <p style={{ color: 'var(--text-tertiary)' }}>Пока недостаточно данных</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {stats.topArtists.map((a, i) => (
                <div
                  key={a.artist}
                  className="queue-item"
                  style={{ gridTemplateColumns: '24px 42px minmax(0,1fr) auto', cursor: 'pointer' }}
                  role="button"
                  tabIndex={0}
                  onClick={() => openArtist(a.artist)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openArtist(a.artist);
                    }
                  }}
                >
                  <span className="track-num" style={{ opacity: 1 }}>
                    {i + 1}
                  </span>
                  <img
                    src={a.thumbnail}
                    alt=""
                    className="queue-art"
                    style={{ borderRadius: '50%' }}
                  />
                  <div className="track-main">
                    <div className="track-title">
                      <ArtistLinks fallback={a.artist} />
                    </div>
                    <div className="track-artist">{formatListeningDuration(a.seconds)}</div>
                  </div>
                  <span className="track-dur">{a.plays}×</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
