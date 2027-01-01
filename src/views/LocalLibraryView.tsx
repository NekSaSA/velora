import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FolderOpen, FolderPlus, Music, Play, RefreshCw, Search, Shuffle, X } from 'lucide-react';
import type { Track } from '../../electron/services/types';
import { ArtistLinks } from '../components/ArtistLinks';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';

type SortKey = 'title' | 'artist' | 'album' | 'format';

export const LocalLibraryView: React.FC = () => {
  const { settings, updateSettings, showToast, t } = useApp();
  const { playTrack, currentTrack, playing } = usePlayer();
  const folders = settings.localFolders || [];

  const [tracks, setTracks] = useState<Track[]>([]);
  const [scanning, setScanning] = useState(false);
  const [filter, setFilter] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('title');

  const scan = useCallback(async (folderList: string[]) => {
    const localApi = window.sonora?.local;
    if (!localApi || folderList.length === 0) {
      setTracks([]);
      return;
    }
    setScanning(true);
    try {
      const items = await localApi.scanFolders(folderList);
      const mapped: Track[] = items.map((it) => {
        const encodedRel = it.relPath.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/');
        return {
          videoId: `local:${it.folderIndex}:${it.relPath}`,
          title: it.title || it.relPath,
          artists: [{ name: it.artist || 'Unknown Artist' }],
          album: it.album ? { name: it.album } : undefined,
          durationSec: 0,
          durationText: '',
          thumbnail: '',
          streamUrl: `https://local${it.folderIndex}.velora.app/${encodedRel}`,
          source: 'local',
          format: it.format.toUpperCase(),
        };
      });
      setTracks(mapped);
    } catch {
      showToast('Failed to scan local folders');
    } finally {
      setScanning(false);
    }
  }, [showToast]);

  useEffect(() => {
    void scan(folders);
  }, [folders.join('|'), scan]);

  const handleAddFolder = async () => {
    const localApi = window.sonora?.local;
    if (!localApi) {
      showToast('Local scanning is available in the desktop app');
      return;
    }
    const res = await localApi.pickFolder();
    if (!res.ok || !res.path) return;
    if (folders.includes(res.path)) {
      showToast('Folder is already added');
      return;
    }
    const next = [...folders, res.path];
    await updateSettings({ localFolders: next });
    showToast('Folder added');
  };

  const handleRemoveFolder = async (path: string) => {
    const next = folders.filter((f) => f !== path);
    await updateSettings({ localFolders: next });
  };

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = q
      ? tracks.filter(
          (tr) =>
            tr.title.toLowerCase().includes(q) ||
            tr.artists.some((a) => a.name.toLowerCase().includes(q)) ||
            (tr.album?.name || '').toLowerCase().includes(q) ||
            (tr.format || '').toLowerCase().includes(q)
        )
      : [...tracks];
    list.sort((a, b) => {
      if (sortBy === 'artist') return (a.artists[0]?.name || '').localeCompare(b.artists[0]?.name || '');
      if (sortBy === 'album') return (a.album?.name || '').localeCompare(b.album?.name || '');
      if (sortBy === 'format') return (a.format || '').localeCompare(b.format || '');
      return a.title.localeCompare(b.title);
    });
    return list;
  }, [tracks, filter, sortBy]);

  const handlePlayAll = () => {
    if (filtered.length > 0) void playTrack(filtered[0], filtered, 0);
  };

  const handleShuffle = () => {
    if (filtered.length === 0) return;
    const copy = [...filtered].sort(() => Math.random() - 0.5);
    void playTrack(copy[0], copy, 0);
  };

  return (
    <div className="source-view">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('local.title')}</h1>
          <p className="page-subtitle">{t('local.subtitle')}</p>
        </div>
        <div className="header-actions">
          <button type="button" className="btn-ghost" onClick={() => void scan(folders)} disabled={scanning || folders.length === 0}>
            <RefreshCw size={15} />
            <span>{t('local.rescan')}</span>
          </button>
          <button type="button" className="btn-primary" onClick={() => void handleAddFolder()}>
            <FolderPlus size={15} />
            <span>{t('local.addFolder')}</span>
          </button>
        </div>
      </div>

      {folders.length > 0 && (
        <div className="folder-list">
          {folders.map((dir) => (
            <div key={dir} className="folder-item">
              <FolderOpen size={14} />
              <span className="folder-path">{dir}</span>
              <button
                type="button"
                className="folder-remove"
                aria-label="Remove folder"
                onClick={() => void handleRemoveFolder(dir)}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}

      {folders.length === 0 ? (
        <div className="empty-state">
          <FolderOpen size={36} opacity={0.45} />
          <h3>{t('local.emptyTitle')}</h3>
          <p>{t('local.emptyBody')}</p>
          <button type="button" className="btn-primary" onClick={() => void handleAddFolder()}>
            <FolderPlus size={15} />
            <span>{t('local.addFolder')}</span>
          </button>
        </div>
      ) : (
        <>
          <div className="source-toolbar">
            <div className="source-search">
              <Search size={15} />
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter by title, artist, album, format…"
              />
            </div>
            <select
              className="source-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Sort tracks"
            >
              <option value="title">Sort: Title</option>
              <option value="artist">Sort: Artist</option>
              <option value="album">Sort: Album</option>
              <option value="format">Sort: Format</option>
            </select>
            <button type="button" className="btn-ghost" onClick={handlePlayAll} disabled={filtered.length === 0}>
              <Play size={14} />
              <span>Play All</span>
            </button>
            <button type="button" className="btn-ghost" onClick={handleShuffle} disabled={filtered.length === 0}>
              <Shuffle size={14} />
              <span>Shuffle</span>
            </button>
          </div>

          {scanning ? (
            <div className="empty-state">
              <p>Scanning folders…</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="empty-state">
              <Music size={32} opacity={0.45} />
              <h3>No audio files found</h3>
              <p>Supported formats: MP3, FLAC, WAV, OGG, M4A.</p>
            </div>
          ) : (
            <div className="local-track-table">
              <div className="local-track-head">
                <span>#</span>
                <span>Title</span>
                <span>Artist</span>
                <span>Album</span>
                <span>Format</span>
              </div>
              {filtered.map((tr, idx) => {
                const isCur = currentTrack?.videoId === tr.videoId;
                return (
                  <div
                    key={tr.videoId}
                    role="button"
                    tabIndex={0}
                    className={`local-track-row ${isCur ? 'active' : ''}`}
                    onClick={() => void playTrack(tr, filtered, idx)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void playTrack(tr, filtered, idx);
                      }
                    }}
                  >
                    <span className="local-col-num">{isCur && playing ? '▶' : idx + 1}</span>
                    <span className="local-col-title">{tr.title}</span>
                    <span className="local-col-muted">
                      <ArtistLinks artists={tr.artists} />
                    </span>
                    <span className="local-col-muted">{tr.album?.name || '—'}</span>
                    <span className="local-col-fmt">{tr.format || 'AUDIO'}</span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
