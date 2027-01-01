import React, { useCallback, useEffect, useState } from 'react';
import { Globe, Play, Radio, RefreshCw, Search } from 'lucide-react';
import type { RadioStation, Track } from '../../electron/services/types';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';

interface RadioBrowserStation {
  stationuuid: string;
  name: string;
  url: string;
  url_resolved?: string;
  favicon?: string;
  country?: string;
  tags?: string;
  bitrate?: number;
}

function isSafeHttpUrl(raw: string | undefined): string {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
}

export const RadioView: React.FC = () => {
  const { provider, libraryRevision, showToast, t } = useApp();
  const { startMoodMix, playTrack, currentTrack, playing } = usePlayer();
  const [stations, setStations] = useState<RadioStation[]>([]);
  const [loading, setLoading] = useState(true);
  const [failedArtIds, setFailedArtIds] = useState<Set<string>>(() => new Set());
  const [globalStations, setGlobalStations] = useState<RadioBrowserStation[]>([]);
  const [globalLoading, setGlobalLoading] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const [globalQuery, setGlobalQuery] = useState('');

  const loadStations = async () => {
    setLoading(true);
    try {
      if (window.sonora?.provider) {
        const list = await window.sonora.provider.getRadioStations();
        setStations(list);
      } else {
        setStations([
          { id: 'focus', title: 'Focus & Flow', subtitle: 'Lo-fi and instrumentals', thumbnail: '', query: 'lofi instrumental study focus mix' },
          { id: 'night', title: 'Late Night', subtitle: 'Soft R&B and ambient', thumbnail: '', query: 'late night chill rnb ambient' },
          { id: 'drive', title: 'Night Drive', subtitle: 'Synthwave and hits', thumbnail: '', query: 'night drive synthwave hits' },
          { id: 'workout', title: 'Workout', subtitle: 'High energy tempo', thumbnail: '', query: 'workout energy phonk hip hop' },
        ]);
      }
    } catch {
      setStations([]);
    } finally {
      setLoading(false);
    }
  };

  const loadGlobalStations = useCallback(async (query?: string) => {
    const fetcher = window.sonora?.httpFetch;
    if (!fetcher) return;
    setGlobalLoading(true);
    setGlobalError('');
    try {
      const q = (query || '').trim();
      const url = q
        ? 'https://de1.api.radio-browser.info/json/stations/search?name=' +
          encodeURIComponent(q) +
          '&limit=24&hidebroken=true&order=votes&reverse=true'
        : 'https://de1.api.radio-browser.info/json/stations/topvote/24?hidebroken=true';
      const res = await fetcher(url, 8000);
      if (res.ok && res.body) {
        const parsed = JSON.parse(res.body) as RadioBrowserStation[];
        setGlobalStations(
          Array.isArray(parsed)
            ? parsed.filter((s) => Boolean(isSafeHttpUrl(s.url_resolved || s.url)))
            : []
        );
      } else {
        setGlobalError(`Radio directory error (HTTP ${res.status || 'network'})`);
        setGlobalStations([]);
      }
    } catch {
      setGlobalError('Could not reach Radio Browser directory');
      setGlobalStations([]);
    } finally {
      setGlobalLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStations();
  }, [provider, libraryRevision]);

  useEffect(() => {
    void loadGlobalStations();
  }, [loadGlobalStations]);

  const handlePlay = async (station: RadioStation) => {
    if (station.query) {
      await startMoodMix(station.query, station.title);
      return;
    }
    if (window.sonora?.provider) {
      const ok = await window.sonora.provider.playRadioStation(station);
      if (ok) showToast(`Radio: ${station.title}`);
      else showToast('Sign in with Apple ID to start live radio');
    }
  };

  const handlePlayGlobal = (st: RadioBrowserStation) => {
    const streamUrl = isSafeHttpUrl(st.url_resolved || st.url);
    if (!streamUrl) {
      showToast('Invalid radio stream URL');
      return;
    }
    const track: Track = {
      videoId: `radio-${st.stationuuid}`,
      title: st.name || 'Internet Radio',
      artists: [{ name: st.country || st.tags || 'Internet Radio' }],
      durationSec: 0,
      durationText: 'LIVE',
      thumbnail: isSafeHttpUrl(st.favicon),
      streamUrl,
      source: 'radio',
    };
    void playTrack(track);
    showToast(`LIVE: ${track.title}`);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('nav.radio')}</h1>
          <p className="page-subtitle">
            {provider === 'apple' ? 'Live stations & curated Apple Music radio' : 'Mood stations & global live streams'}
          </p>
        </div>
        <button type="button" className="btn-ghost" onClick={() => { void loadStations(); void loadGlobalStations(globalQuery); }}>
          <RefreshCw size={15} />
          <span>{t('home.refresh')}</span>
        </button>
      </div>

      {loading ? (
        <div className="radio-grid">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="skeleton" style={{ aspectRatio: '16/10' }} />
          ))}
        </div>
      ) : stations.length === 0 ? (
        <div className="empty-state">
          <Radio size={36} opacity={0.45} />
          <h3>Станции сейчас недоступны</h3>
          <p>Войдите в Apple ID или обновите страницу, чтобы загрузить эфир.</p>
          <button type="button" className="btn-primary" onClick={() => void loadStations()}>
            Повторить
          </button>
        </div>
      ) : (
        <div className="radio-grid">
          {stations.map((st) => (
            <button
              key={st.id}
              type="button"
              className="radio-card"
              onClick={() => void handlePlay(st)}
            >
              <div className="radio-art">
                {st.thumbnail && !failedArtIds.has(st.id) ? (
                  <img
                    src={st.thumbnail}
                    alt={st.title}
                    onError={() =>
                      setFailedArtIds((prev) => {
                        const next = new Set(prev);
                        next.add(st.id);
                        return next;
                      })
                    }
                  />
                ) : (
                  <div className="radio-art-fallback">
                    <Radio size={32} />
                  </div>
                )}
                <span className="radio-play-btn" aria-hidden="true">
                  <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />
                </span>
              </div>
              <div className="radio-meta">
                <div className="radio-title">{st.title}</div>
                <div className="radio-sub">{st.subtitle}</div>
              </div>
            </button>
          ))}
        </div>
      )}

      {Boolean(window.sonora?.httpFetch) && (
        <section style={{ marginTop: 32 }}>
          <div className="page-header" style={{ marginBottom: 14 }}>
            <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={18} />
              <span>{t('radio.globalTitle')}</span>
            </h2>
            <form
              className="source-toolbar"
              style={{ marginBottom: 0 }}
              onSubmit={(e) => {
                e.preventDefault();
                void loadGlobalStations(globalQuery);
              }}
            >
              <div className="source-search" style={{ minWidth: 240 }}>
                <Search size={14} />
                <input
                  type="text"
                  value={globalQuery}
                  onChange={(e) => setGlobalQuery(e.target.value)}
                  placeholder={t('radio.searchPlaceholder')}
                />
              </div>
              <button type="submit" className="btn-ghost">Search</button>
            </form>
          </div>
          {globalLoading ? (
            <div className="radio-grid">
              {[1, 2, 3, 4].map((k) => (
                <div key={k} className="skeleton" style={{ aspectRatio: '16/10' }} />
              ))}
            </div>
          ) : globalError ? (
            <p style={{ color: 'var(--text-tertiary)' }}>{globalError}</p>
          ) : globalStations.length === 0 ? (
            <p style={{ color: 'var(--text-tertiary)' }}>No internet radio stations matched your search.</p>
          ) : (
            <div className="radio-grid">
              {globalStations.map((st) => {
                const isLiveNow = currentTrack?.videoId === `radio-${st.stationuuid}` && playing;
                const safeFav = isSafeHttpUrl(st.favicon);
                return (
                <button
                  key={st.stationuuid}
                  type="button"
                  className="radio-card"
                  style={isLiveNow ? { outline: '2px solid var(--player-accent, var(--crimson))' } : undefined}
                  onClick={() => handlePlayGlobal(st)}
                >
                  <div className="radio-art">
                    {safeFav && !failedArtIds.has(st.stationuuid) ? (
                      <img
                        src={safeFav}
                        alt={st.name}
                        onError={() =>
                          setFailedArtIds((prev) => {
                            const next = new Set(prev);
                            next.add(st.stationuuid);
                            return next;
                          })
                        }
                      />
                    ) : (
                      <div className="radio-art-fallback">
                        <Globe size={28} />
                      </div>
                    )}
                    <span className="radio-play-btn" aria-hidden="true">
                      <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />
                    </span>
                  </div>
                  <div className="radio-meta">
                    <div className="radio-title">{st.name}</div>
                    <div className="radio-sub">
                      {isLiveNow ? 'Playing live' : (st.country || 'Global')}{st.bitrate ? ` · ${st.bitrate} kbps` : ''}
                    </div>
                  </div>
                </button>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
