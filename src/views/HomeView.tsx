import React, { useEffect, useMemo, useState } from 'react';
import {
  Car,
  Dumbbell,
  Headphones,
  Moon,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
} from 'lucide-react';
import type { HomeData } from '../../electron/services/types';
import { ShelfRow } from '../components/ShelfRow';
import { TrackList } from '../components/TrackList';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';

const QUICK_MOODS = [
  { id: 'focus', label: 'Фокус', query: 'lofi instrumental focus study music', Icon: Headphones },
  { id: 'workout', label: 'Тренировка', query: 'high energy workout phonk hip hop', Icon: Dumbbell },
  { id: 'night', label: 'Ночь', query: 'late night chill rnb ambient vibe', Icon: Moon },
  { id: 'drive', label: 'Дорога', query: 'night drive synthwave pop hits', Icon: Car },
  { id: 'chill', label: 'Чилл', query: 'relaxing indie acoustic chill playlist', Icon: Sparkles },
];

export const HomeView: React.FC = () => {
  const { auth, login, provider, libraryRevision, updateSettings, t } = useApp();
  const { playTrack, startMoodMix } = usePlayer();
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  const quickMoods = useMemo(
    () => [
      { id: 'focus', label: t('home.moodFocus'), query: 'lofi instrumental focus study music', Icon: Headphones },
      { id: 'workout', label: t('home.moodWorkout'), query: 'high energy workout phonk hip hop', Icon: Dumbbell },
      { id: 'night', label: t('home.moodNight'), query: 'late night chill rnb ambient vibe', Icon: Moon },
      { id: 'drive', label: t('home.moodDrive'), query: 'night drive synthwave pop hits', Icon: Car },
      { id: 'chill', label: t('home.moodChill'), query: 'relaxing indie acoustic chill playlist', Icon: Sparkles },
    ],
    [t]
  );

  const loadHome = async () => {
    setLoading(true);
    setError(null);
    if (!window.sonora) {
      setLoading(false);
      return;
    }
    try {
      const res = await window.sonora.ytm.getHome();
      setData(res);
    } catch {
      setError('Не удалось загрузить главную страницу YouTube Music');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadHome();
  }, [auth.signedIn, libraryRevision]);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 6) return t('home.night');
    if (h < 12) return t('home.morning');
    if (h < 18) return t('home.afternoon');
    return t('home.evening');
  }, [t]);

  const filteredTracks = useMemo(() => {
    const tracks = data?.likedTracks ?? [];
    const q = filter.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artists.some((a) => a.name.toLowerCase().includes(q)) ||
        (t.album?.name ?? '').toLowerCase().includes(q)
    );
  }, [data?.likedTracks, filter]);

  const handlePlayAll = (shuffle: boolean) => {
    if (filteredTracks.length === 0) return;
    void updateSettings({ shuffle });
    const startIdx = shuffle ? Math.floor(Math.random() * filteredTracks.length) : 0;
    void playTrack(filteredTracks[startIdx], filteredTracks, startIdx);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('home.title')}</h1>
          <p className="page-subtitle">
            {greeting}
            {auth.signedIn && auth.accountName ? `, ${auth.accountName}` : ''}
          </p>
        </div>
        <button
          type="button"
          className="btn-ghost"
          onClick={() => void loadHome()}
          title={t('home.refresh')}
        >
          <RefreshCw size={15} />
          <span>{t('home.refresh')}</span>
        </button>
      </div>

      {/* Quick 1-click Mood Streams */}
      <div className="mood-strip" role="group" aria-label="Quick moods">
        {quickMoods.map(({ id, label, query, Icon }) => (
          <button
            key={id}
            type="button"
            className="mood-tile"
            onClick={() => void startMoodMix(query, label)}
          >
            <Icon size={17} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {!auth.signedIn && (
        <div className="auth-banner">
          <div>
            <h2 className="auth-banner-title">
              {provider === 'apple' ? t('home.connectAppleTitle') : t('home.connectYtmTitle')}
            </h2>
            <p className="auth-banner-sub">
              {provider === 'apple' ? t('home.connectAppleSub') : t('home.connectYtmSub')}
            </p>
          </div>
          <button type="button" className="btn-primary" onClick={() => void login()}>
            {provider === 'apple' ? t('home.signInApple') : t('home.signInYtm')}
          </button>
        </div>
      )}

      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16 }}>
            {[1, 2, 3].map((k) => (
              <div key={k} className="skeleton" style={{ height: 220 }} />
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 16 }}>
            {[1, 2, 3, 4, 5].map((k) => (
              <div key={k} className="skeleton" style={{ aspectRatio: '1/1' }} />
            ))}
          </div>
        </div>
      ) : error ? (
        <div className="empty-state">
          <h3>{error}</h3>
          <button type="button" className="btn-primary" onClick={() => void loadHome()}>
            Повторить
          </button>
        </div>
      ) : (
        <>
          {data?.shelves.slice(0, 6).map((shelf) => (
            <ShelfRow key={shelf.id} shelf={shelf} />
          ))}

          {/* Below the editorial showcase: All Tracks & Likes with instant filter */}
          <section className="section-block" style={{ marginTop: 12 }}>
            <div className="section-head">
              <h2 className="section-title">
                {auth.signedIn ? 'Your tracks and likes' : 'Trending right now'}
              </h2>
            </div>

            <div className="track-toolbar">
              <div className="track-toolbar-left">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={filteredTracks.length === 0}
                  onClick={() => handlePlayAll(false)}
                >
                  <Play size={15} fill="currentColor" />
                  <span>{t('player.play')}</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={filteredTracks.length === 0}
                  onClick={() => handlePlayAll(true)}
                >
                  <Shuffle size={15} />
                  <span>Shuffle</span>
                </button>
              </div>

              <div className="filter-input-wrap">
                <Search size={14} />
                <input
                  type="search"
                  className="filter-input"
                  placeholder="Quick filter tracks"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </div>
            </div>

            {filteredTracks.length === 0 ? (
              <div className="empty-state">
                <p>
                  {filter
                    ? 'По этому фильтру треки не найдены'
                    : 'Войдите в аккаунт или откройте поиск, чтобы добавить треки'}
                </p>
              </div>
            ) : (
              <TrackList tracks={filteredTracks} />
            )}
          </section>
        </>
      )}
    </div>
  );
};
