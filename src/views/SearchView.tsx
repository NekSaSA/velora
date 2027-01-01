import React, { useEffect, useRef, useState } from 'react';
import { Play, Search, X } from 'lucide-react';
import type { SearchResults } from '../../electron/services/types';
import { TrackList } from '../components/TrackList';
import { ArtistLinks } from '../components/ArtistLinks';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';

type SearchTab = 'all' | 'songs' | 'albums' | 'artists' | 'playlists' | 'videos';

const TABS: Array<{ id: SearchTab; label: string }> = [
  { id: 'all', label: 'Все' },
  { id: 'songs', label: 'Треки' },
  { id: 'albums', label: 'Альбомы' },
  { id: 'artists', label: 'Исполнители' },
  { id: 'playlists', label: 'Плейлисты' },
  { id: 'videos', label: 'Клипы' },
];

export const SearchView: React.FC<{ initialQuery?: string }> = ({ initialQuery = '' }) => {
  const { navigate } = useApp();
  const { playTrack } = usePlayer();
  const [query, setQuery] = useState(initialQuery);
  const [tab, setTab] = useState<SearchTab>('all');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (initialQuery && initialQuery.trim()) {
      setQuery(initialQuery);
      void runSearch(initialQuery, tab);
    }
  }, [initialQuery]);

  const runSearch = async (q: string, activeTab: SearchTab = tab) => {
    const trimmed = q.trim();
    if (!trimmed || !window.sonora) return;
    setShowSuggestions(false);
    setLoading(true);
    try {
      const filter = activeTab === 'all' ? undefined : activeTab;
      const res = await window.sonora.ytm.search(trimmed, filter);
      setResults(res);
    } catch {
      setResults(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const q = query.trim();
    if (!q || !window.sonora) {
      setSuggestions([]);
      return;
    }
    const t = window.setTimeout(() => {
      void window.sonora?.ytm
        .getSearchSuggestions(q)
        .then(setSuggestions)
        .catch(() => setSuggestions([]));
    }, 220);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (query.trim()) {
      void runSearch(query, tab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Поиск</h1>
          <p className="page-subtitle">Треки, альбомы, исполнители, плейлисты и видеоклипы</p>
        </div>
      </div>

      <form
        className="search-box-large"
        onSubmit={(e) => {
          e.preventDefault();
          void runSearch(query, tab);
        }}
      >
        <Search size={18} className="search-lead" />
        <input
          ref={inputRef}
          type="search"
          className="search-input-large"
          placeholder="Исполнитель, трек или альбом…"
          value={query}
          onFocus={() => setShowSuggestions(true)}
          onBlur={() => window.setTimeout(() => setShowSuggestions(false), 180)}
          onChange={(e) => {
            setQuery(e.target.value);
            setShowSuggestions(true);
          }}
        />
        {query && (
          <button
            type="button"
            className="search-clear-btn"
            aria-label="Очистить"
            onClick={() => {
              setQuery('');
              setResults(null);
              setSuggestions([]);
              inputRef.current?.focus();
            }}
          >
            <X size={16} />
          </button>
        )}

        {showSuggestions && suggestions.length > 0 && (
          <div className="search-suggestions">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                className="suggestion-item"
                onMouseDown={() => {
                  setQuery(s);
                  void runSearch(s, tab);
                }}
              >
                <Search size={14} style={{ color: 'var(--text-tertiary)' }} />
                <span>{s}</span>
              </button>
            ))}
          </div>
        )}
      </form>

      <div className="segment-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`segment-tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {[1, 2, 3, 4, 5].map((k) => (
            <div key={k} className="skeleton" style={{ height: 52 }} />
          ))}
        </div>
      ) : !results ? (
        <div className="empty-state">
          <h3>Найдите любимую музыку</h3>
          <p>Введите запрос и нажмите Enter — результаты появятся мгновенно</p>
        </div>
      ) : (
        <>
          {tab === 'all' && (results.topResult || results.tracks.length > 0) && (
            <div className="search-top-grid">
              {results.topResult && (
                <div
                  className="top-result-card"
                  onClick={() => {
                    const tr = results.topResult!;
                    if (tr.kind === 'artist' && tr.browseId)
                      navigate({ page: 'artist', browseId: tr.browseId });
                    else if (tr.kind === 'album' && tr.browseId)
                      navigate({ page: 'album', browseId: tr.browseId });
                    else if (tr.kind === 'playlist' && tr.browseId)
                      navigate({ page: 'playlist', id: tr.browseId });
                    else if (tr.videoId) {
                      void playTrack({
                        videoId: tr.videoId,
                        title: tr.title,
                        artists: [{ name: tr.subtitle }],
                        durationSec: 0,
                        durationText: '',
                        thumbnail: tr.thumbnail,
                      });
                    }
                  }}
                >
                  <img
                    src={results.topResult.thumbnail}
                    alt=""
                    className={`top-result-art ${
                      results.topResult.kind === 'artist' ? 'artist' : ''
                    }`}
                  />
                  <div>
                    <div className="top-result-title">{results.topResult.title}</div>
                    <div className="top-result-sub">
                      {results.topResult.kind === 'track' ||
                      results.topResult.kind === 'album' ||
                      results.topResult.kind === 'video' ? (
                        <ArtistLinks
                          artists={
                            results.topResult.artists && results.topResult.artists.length > 0
                              ? results.topResult.artists
                              : results.topResult.subtitle
                                ? [{ name: results.topResult.subtitle, id: results.topResult.artistId }]
                                : undefined
                          }
                          fallback={results.topResult.subtitle}
                        />
                      ) : (
                        results.topResult.subtitle
                      )}
                    </div>
                  </div>
                </div>
              )}
              <div>
                <h2 className="section-title" style={{ marginBottom: 10 }}>
                  Треки
                </h2>
                <TrackList tracks={results.tracks.slice(0, 5)} showHeader={false} />
              </div>
            </div>
          )}

          {tab === 'songs' && results.tracks.length > 0 && (
            <section className="section-block">
              <TrackList tracks={results.tracks} />
            </section>
          )}

          {tab === 'videos' && results.videos.length > 0 && (
            <section className="section-block">
              <TrackList tracks={results.videos} />
            </section>
          )}

          {(tab === 'all' || tab === 'artists') && results.artists.length > 0 && (
            <section className="section-block">
              <h2 className="section-title" style={{ marginBottom: 14 }}>
                Исполнители
              </h2>
              <div className="card-grid">
                {results.artists.slice(0, tab === 'all' ? 6 : 24).map((a) => (
                  <div
                    key={a.browseId}
                    className="media-card artist"
                    onClick={() => navigate({ page: 'artist', browseId: a.browseId })}
                  >
                    <div className="media-card-art">
                      <img src={a.thumbnail} alt="" loading="lazy" />
                    </div>
                    <div className="media-card-title">{a.name}</div>
                    <div className="media-card-sub">{a.subscribers || 'Исполнитель'}</div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {(tab === 'all' || tab === 'albums') && results.albums.length > 0 && (
            <section className="section-block">
              <h2 className="section-title" style={{ marginBottom: 14 }}>
                Альбомы
              </h2>
              <div className="card-grid">
                {results.albums.slice(0, tab === 'all' ? 6 : 24).map((al) => (
                  <div
                    key={al.browseId}
                    className="media-card"
                    onClick={() => navigate({ page: 'album', browseId: al.browseId })}
                  >
                    <div className="media-card-art">
                      <img src={al.thumbnail} alt="" loading="lazy" />
                      <button
                        type="button"
                        className="card-play-fab"
                        aria-label={`Открыть ${al.title}`}
                      >
                        <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
                      </button>
                    </div>
                    <div className="media-card-title">{al.title}</div>
                    <div className="media-card-sub">
                      <ArtistLinks
                        artists={al.artist ? [{ name: al.artist, id: al.artistId }] : undefined}
                      />
                      {al.year ? ` · ${al.year}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {(tab === 'all' || tab === 'playlists') && results.playlists.length > 0 && (
            <section className="section-block">
              <h2 className="section-title" style={{ marginBottom: 14 }}>
                Плейлисты
              </h2>
              <div className="card-grid">
                {results.playlists.slice(0, tab === 'all' ? 6 : 24).map((pl) => (
                  <div
                    key={pl.browseId}
                    className="media-card"
                    onClick={() => navigate({ page: 'playlist', id: pl.browseId })}
                  >
                    <div className="media-card-art">
                      <img src={pl.thumbnail} alt="" loading="lazy" />
                      <button
                        type="button"
                        className="card-play-fab"
                        aria-label={`Открыть ${pl.title}`}
                      >
                        <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
                      </button>
                    </div>
                    <div className="media-card-title">{pl.title}</div>
                    <div className="media-card-sub">{pl.subtitle}</div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
};
