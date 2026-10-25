/**
 * Formats a duration in seconds into a human-readable string (e.g. "1d 4h 12m 30s")
 */
export function formatUptime(seconds: number): string {
  if (!seconds || isNaN(seconds) || seconds < 0) return '0s';

  const s = Math.floor(seconds);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;

  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0 || d > 0) parts.push(`${h}h`);
  if (m > 0 || h > 0 || d > 0) parts.push(`${m}m`);
  parts.push(`${sec}s`);

  return parts.join(' ');
}
