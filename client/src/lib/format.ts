export function duration(seconds: number): string {
  if (seconds >= 86400)
    return Math.floor(seconds / 86400) + "d " + Math.floor((seconds % 86400) / 3600) + "h";
  if (seconds >= 3600) return Math.floor(seconds / 3600) + "h " + Math.floor((seconds % 3600) / 60) + "m";
  return seconds >= 60 ? Math.floor(seconds / 60) + "m" : Math.floor(seconds) + "s";
}

export function size(bytes: number): string {
  const i = Math.min(4, Math.floor(Math.log2(Math.max(bytes, 1)) / 10));
  return +(bytes / 1024 ** i).toFixed(1) + " " + ["B", "KB", "MB", "GB", "TB"][i];
}

export function relativeTime(date: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(date)) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + " min ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + " hr ago";
  const days = Math.floor(minutes / 1440);
  return days + (days === 1 ? " day ago" : " days ago");
}
