export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatListeningDuration(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec < 60) return `${Math.round(totalSec)} сек`;
  const mins = Math.floor(totalSec / 60);
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours > 0) return `${hours} ч ${remMins} мин`;
  return `${mins} мин`;
}

export function artistText(artists?: Array<{ name: string }>): string {
  if (!artists || artists.length === 0) return 'Неизвестный исполнитель';
  return artists.map((a) => a.name).join(', ');
}
