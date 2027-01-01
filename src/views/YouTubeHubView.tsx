import React, { useEffect, useState } from 'react';
import {
  Headphones,
  ListVideo,
  Play,
  RefreshCw,
  Search,
  Tv,
  X,
} from 'lucide-react';
import type {
  YtChannelDetail,
  YtHubTab,
  YtPlaylistItem,
  YtVideoCard,
} from '../../electron/services/types';
import { useApp } from '../context/AppContext';
import { useYouTube } from '../context/YouTubeContext';
import { formatTime } from '../utils/format';

const TABS: Array<{ id: YtHubTab; label: string }> = [
  { id: 'home', label: 'Главная' },
  { id: 'subscriptions', label: 'Подписки' },
  { id: 'history', label: 'История' },
  { id: 'watchLater', label: 'Смотреть позже' },
  { id: 'playlists', label: 'Плейлисты' },
];

const VideoCardTile: React.FC<{ card: YtVideoCard }> = ({ card }) => {
  const { navigate } = useApp();
  const { openVideo } = useYouTube();

  return (
    <article className="yt-card">
      <div
        className="yt-thumb-wrap"
        role="button"
        tabIndex={0}
        onClick={() => void openVideo(card, { audioOnly: false })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            void openVideo(card, { audioOnly: false });
          }
        }}
      >
        {card.thumbnail ? (
          <img src={card.thumbnail} alt={card.title} loading="lazy" />
        ) : (
          <div className="yt-thumb-fallback">
            <Tv size={28} />
          </div>
        )}
        {card.durationText && (
          <span className={`yt-duration ${card.isLive ? 'live' : ''}`}>
            {card.durationText}
          </span>
        )}
        <button
          type="button"
          className="yt-audio-fab"
          title="Слушать как подкаст (только аудио)"
          aria-label="Только аудио"
          onClick={(e) => {
            e.stopPropagation();
            void openVideo(card, { audioOnly: true });
          }}
        >
          <Headphones size={15} />
        </button>
      </div>

      <div className="yt-card-body">
        {card.channelAvatar ? (
          <button
            type="button"
            className="yt-avatar-btn"
            onClick={() => {
              if (card.channelId) navigate({ page: 'yt-channel', browseId: card.channelId });
            }}
            aria-label={card.channelName}
          >
            <img src={card.channelAvatar} alt="" className="yt-avatar" />
          </button>
        ) : (
          <span className="yt-avatar-placeholder" aria-hidden="true">
            {(card.channelName || 'Y')[0]}
          </span>
        )}
        <div className="yt-card-meta">
          <button
            type="button"
            className="yt-card-title"
            onClick={() => void openVideo(card, { audioOnly: false })}
          >
            {card.title}
          </button>
          <button
            type="button"
            className="yt-card-channel"
            onClick={() => {
              if (card.channelId) navigate({ page: 'yt-channel', browseId: card.channelId });
            }}
          >
            {card.channelName}
          </button>
          {(card.viewCountText || card.publishedText) && (
            <div className="yt-card-stats">
              {[card.viewCountText, card.publishedText].filter(Boolean).join(' · ')}
            </div>
          )}
        </div>
      </div>
    </article>
  );
};

export const YouTubeHubView: React.FC<{ initialTab?: YtHubTab; initialQuery?: string }> = ({ initialTab = 'home', initialQuery = '' }) => {
  const { navigate, setShowLoginModal, libraryRevision, t } = useApp();
  const { resumeHistory, openVideo, removeResumeEntry } = useYouTube();
  const [tab, setTab] = useState<YtHubTab>(initialTab);
  const [query, setQuery] = useState(initialQuery);
  const [activeSearch, setActiveSearch] = useState(initialQuery.trim());
  const [videos, setVideos] = useState<YtVideoCard[]>([]);
  const [playlists, setPlaylists] = useState<YtPlaylistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery);
      setActiveSearch(initialQuery.trim());
    }
  }, [initialQuery]);

  const loadData = async (nextTab: YtHubTab, searchTerm: string) => {
    const yt = window.sonora?.youtube;
    if (!yt) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (searchTerm.trim()) {
        const res = await yt.search(searchTerm.trim());
        setVideos(res);
        setPlaylists([]);
      } else if (nextTab === 'playlists') {
        const list = await yt.getPlaylists();
        setPlaylists(list);
        setVideos([]);
      } else if (nextTab === 'subscriptions') {
        setVideos(await yt.getSubscriptions());
        setPlaylists([]);
      } else if (nextTab === 'history') {
        setVideos(await yt.getHistory());
        setPlaylists([]);
      } else if (nextTab === 'watchLater') {
        setVideos(await yt.getWatchLater());
        setPlaylists([]);
      } else {
        setVideos(await yt.getHome());
        setPlaylists([]);
      }
    } catch {
      setError(t('yt.emptyBody'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData(tab, activeSearch);
  }, [tab, activeSearch, libraryRevision]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveSearch(query.trim());
  };

  const tabs: Array<{ id: YtHubTab; label: string }> = [
    { id: 'home', label: t('yt.tabHome') },
    { id: 'subscriptions', label: t('yt.tabSubs') },
    { id: 'history', label: t('yt.tabHistory') },
    { id: 'watchLater', label: t('yt.tabWatchLater') },
    { id: 'playlists', label: t('yt.tabPlaylists') },
  ];

  return (
    <div className="yt-hub">
      <div className="page-header yt-hub-head">
        <div>
          <h1 className="page-title">{t('nav.youtube')}</h1>
          <p className="page-subtitle">
            {activeSearch ? `Search: "${activeSearch}"` : t('yt.subtitle')}
          </p>
        </div>

        <form className="yt-search-form" onSubmit={handleSearchSubmit}>
          <Search size={15} className="yt-search-icon" />
          <input
            type="search"
            className="yt-search-input"
            placeholder={t('yt.searchPlaceholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {(query || activeSearch) && (
            <button
              type="button"
              className="yt-search-clear"
              aria-label="Clear search"
              onClick={() => {
                setQuery('');
                setActiveSearch('');
              }}
            >
              <X size={14} />
            </button>
          )}
        </form>
      </div>

      <div className="yt-tabs-row">
        <div className="skin-quick-toggle" role="tablist" aria-label="YouTube sections">
          {tabs.map((tb) => (
            <button
              key={tb.id}
              type="button"
              role="tab"
              aria-selected={!activeSearch && tab === tb.id}
              className={!activeSearch && tab === tb.id ? 'active' : ''}
              onClick={() => {
                setActiveSearch('');
                setTab(tb.id);
              }}
            >
              {tb.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => void window.sonora?.youtube?.openWindow()}
            title="Open YouTube window"
          >
            <Tv size={15} />
            <span>{t('yt.openWindow')}</span>
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => void loadData(tab, activeSearch)}
          >
            <RefreshCw size={15} />
            <span>{t('home.refresh')}</span>
          </button>
        </div>
      </div>

      {tab === 'home' && !activeSearch && resumeHistory.length > 0 && (
        <section className="yt-resume-section" aria-label={t('yt.continueWatching')}>
          <div className="yt-resume-head">
            <h2 className="section-title">{t('yt.continueWatching')}</h2>
          </div>
          <div className="yt-resume-strip">
            {resumeHistory.slice(0, 8).map((entry) => {
              const pct =
                entry.duration > 0
                  ? Math.min(100, Math.max(2, (entry.currentTime / entry.duration) * 100))
                  : 0;
              return (
                <article key={entry.card.videoId} className="yt-resume-card">
                  <button
                    type="button"
                    className="yt-resume-thumb-btn"
                    onClick={() =>
                      void openVideo(entry.card, {
                        audioOnly: entry.audioOnly,
                        startSec: entry.currentTime,
                      })
                    }
                  >
                    {entry.card.thumbnail ? (
                      <img src={entry.card.thumbnail} alt={entry.card.title} loading="lazy" />
                    ) : (
                      <div className="yt-thumb-fallback">
                        <Tv size={22} />
                      </div>
                    )}
                    <span className="yt-duration">
                      {entry.duration > 0
                        ? `${formatTime(entry.currentTime)} / ${formatTime(entry.duration)}`
                        : formatTime(entry.currentTime)}
                    </span>
                    <div className="yt-resume-progress">
                      <div className="yt-resume-progress-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </button>
                  <button
                    type="button"
                    className="yt-resume-remove"
                    title="Убрать из сохранённых"
                    aria-label="Убрать из сохранённых"
                    onClick={() => removeResumeEntry(entry.card.videoId)}
                  >
                    <X size={12} />
                  </button>
                  <button
                    type="button"
                    className="yt-resume-title"
                    onClick={() =>
                      void openVideo(entry.card, {
                        audioOnly: entry.audioOnly,
                        startSec: entry.currentTime,
                      })
                    }
                  >
                    {entry.card.title}
                  </button>
                  <div className="yt-card-stats">{entry.card.channelName}</div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {loading ? (
        <div className="yt-grid">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((k) => (
            <div key={k} className="skeleton" style={{ aspectRatio: '16/11' }} />
          ))}
        </div>
      ) : error ? (
        <div className="empty-state">
          <Tv size={36} opacity={0.45} />
          <h3>{error}</h3>
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn-primary" onClick={() => setShowLoginModal(true)}>
              Подключить Google
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void window.sonora?.youtube?.openWindow()}
            >
              Открыть YouTube
            </button>
          </div>
        </div>
      ) : tab === 'playlists' && !activeSearch ? (
        playlists.length === 0 ? (
          <div className="empty-state">
            <ListVideo size={36} opacity={0.45} />
            <h3>Плейлисты не найдены</h3>
            <p>Подключите аккаунт Google, чтобы увидеть ваши плейлисты YouTube.</p>
          </div>
        ) : (
          <div className="yt-grid">
            {playlists.map((pl) => (
              <button
                key={pl.playlistId}
                type="button"
                className="yt-card yt-playlist-card"
                onClick={() => navigate({ page: 'yt-playlist', id: pl.playlistId, title: pl.title })}
              >
                <div className="yt-thumb-wrap">
                  {pl.thumbnail ? (
                    <img src={pl.thumbnail} alt={pl.title} loading="lazy" />
                  ) : (
                    <div className="yt-thumb-fallback">
                      <ListVideo size={28} />
                    </div>
                  )}
                  {pl.videoCountText && <span className="yt-duration">{pl.videoCountText}</span>}
                </div>
                <div className="yt-card-meta" style={{ paddingTop: 10 }}>
                  <div className="yt-card-title">{pl.title}</div>
                  {pl.subtitle && <div className="yt-card-channel">{pl.subtitle}</div>}
                </div>
              </button>
            ))}
          </div>
        )
      ) : videos.length === 0 ? (
        <div className="empty-state">
          <Tv size={36} opacity={0.45} />
          <h3>{t('yt.emptyTitle')}</h3>
          <p>
            {t('yt.emptyBody')}
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              className="btn-primary"
              onClick={() => setShowLoginModal(true)}
            >
              {t('yt.updateCookies')}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void window.sonora?.youtube?.openWindow()}
            >
              <Play size={14} fill="currentColor" />
              <span>{t('yt.openWindow')}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="yt-grid">
          {videos.map((v) => (
            <VideoCardTile key={v.videoId} card={v} />
          ))}
        </div>
      )}
    </div>
  );
};

export const YouTubeChannelView: React.FC<{ browseId: string }> = ({ browseId }) => {
  const [channel, setChannel] = useState<YtChannelDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const yt = window.sonora?.youtube;
    if (!yt) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void yt
      .getChannel(browseId)
      .then(setChannel)
      .catch(() => setChannel(null))
      .finally(() => setLoading(false));
  }, [browseId]);

  if (loading) {
    return (
      <div className="yt-hub">
        <div className="skeleton" style={{ height: 180, marginBottom: 24 }} />
        <div className="yt-grid">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="skeleton" style={{ aspectRatio: '16/11' }} />
          ))}
        </div>
      </div>
    );
  }

  if (!channel) {
    return (
      <div className="empty-state">
        <h3>Канал не загрузился</h3>
      </div>
    );
  }

  return (
    <div className="yt-hub">
      {channel.banner && (
        <div className="yt-channel-banner">
          <img src={channel.banner} alt="" />
        </div>
      )}
      <div className="yt-channel-header">
        {channel.avatar && <img src={channel.avatar} alt={channel.name} className="yt-channel-avatar" />}
        <div>
          <h1 className="page-title">{channel.name}</h1>
          <p className="page-subtitle">
            {[channel.handle, channel.subscribers].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>
      <div className="yt-grid">
        {channel.videos.map((v) => (
          <VideoCardTile key={v.videoId} card={v} />
        ))}
      </div>
    </div>
  );
};

export const YouTubePlaylistView: React.FC<{ id: string; title?: string }> = ({ id, title }) => {
  const [videos, setVideos] = useState<YtVideoCard[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const yt = window.sonora?.youtube;
    if (!yt) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void yt
      .getPlaylistVideos(id)
      .then(setVideos)
      .catch(() => setVideos([]))
      .finally(() => setLoading(false));
  }, [id]);

  return (
    <div className="yt-hub">
      <div className="page-header">
        <div>
          <h1 className="page-title">{title || 'Плейлист YouTube'}</h1>
          <p className="page-subtitle">{loading ? 'Загрузка…' : `${videos.length} видео`}</p>
        </div>
      </div>

      {loading ? (
        <div className="yt-grid">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="skeleton" style={{ aspectRatio: '16/11' }} />
          ))}
        </div>
      ) : (
        <div className="yt-grid">
          {videos.map((v) => (
            <VideoCardTile key={v.videoId} card={v} />
          ))}
        </div>
      )}
    </div>
  );
};
