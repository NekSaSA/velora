import React, { useEffect, useState } from 'react';
import type { Shelf } from '../../electron/services/types';
import { ShelfRow } from '../components/ShelfRow';

export const ExploreView: React.FC = () => {
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!window.sonora) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void window.sonora.ytm
      .getExplore()
      .then(setShelves)
      .catch(() => setShelves([]))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Обзор</h1>
          <p className="page-subtitle">Новые релизы, чарты и подборки по настроению</p>
        </div>
      </div>

      {loading ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 18 }}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((k) => (
            <div key={k} className="skeleton" style={{ aspectRatio: '1/1' }} />
          ))}
        </div>
      ) : shelves.length === 0 ? (
        <div className="empty-state">
          <h3>Подборки сейчас недоступны</h3>
          <p>Проверьте подключение к интернету и попробуйте снова</p>
        </div>
      ) : (
        shelves.map((shelf) => <ShelfRow key={shelf.id} shelf={shelf} />)
      )}
    </div>
  );
};
