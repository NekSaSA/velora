import React from 'react';
import type { ArtistRef } from '../../electron/services/types';
import { useApp } from '../context/AppContext';

const IGNORED_NAMES = new Set([
  '',
  '—',
  'unknown artist',
  'неизвестный исполнитель',
  'исполнитель',
  'artist',
  'velora',
  'sonora',
]);

const SPLIT_RE = /,\s+|\s+&\s+|\s+feat\.\s+|\s+ft\.\s+|\s+×\s+/i;

export function splitArtistRefs(artists?: ArtistRef[], fallback?: string): ArtistRef[] {
  const source: ArtistRef[] =
    Array.isArray(artists) && artists.some((a) => a && (a.name?.trim() || a.id?.trim()))
      ? artists
      : fallback && fallback.trim()
        ? [{ name: fallback.trim() }]
        : [];

  if (source.length === 0) return [];

  if (source.length === 1 && !source[0].id?.trim()) {
    const raw = (source[0].name || '').trim();
    if (!raw) return [];
    const parts = raw
      .split(SPLIT_RE)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 1) {
      return parts.map((name) => ({ name }));
    }
    return [{ name: raw }];
  }

  return source
    .map((a) => ({
      name: (a?.name || '').trim(),
      ...(a?.id?.trim() ? { id: a.id.trim() } : {}),
    }))
    .filter((a) => Boolean(a.name));
}

export interface ArtistLinksProps {
  artists?: ArtistRef[];
  fallback?: string;
  onNavigate?: () => void;
  className?: string;
}

export const ArtistLinks: React.FC<ArtistLinksProps> = ({
  artists,
  fallback,
  onNavigate,
  className,
}) => {
  const { openArtist } = useApp();
  const refs = splitArtistRefs(artists, fallback);
  if (refs.length === 0) return null;

  const btnClass = className ? `artist-link ${className}` : 'artist-link';

  return (
    <>
      {refs.map((artist, idx) => {
        const isPlaceholder = !artist.id && IGNORED_NAMES.has(artist.name.toLowerCase());
        return (
          <React.Fragment key={`${artist.id || artist.name}-${idx}`}>
            {idx > 0 && ', '}
            {isPlaceholder ? (
              <span>{artist.name}</span>
            ) : (
              <button
                type="button"
                className={btnClass}
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigate?.();
                  openArtist(artist.name, artist.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.stopPropagation();
                  }
                }}
              >
                {artist.name}
              </button>
            )}
          </React.Fragment>
        );
      })}
    </>
  );
};
