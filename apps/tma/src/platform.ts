export interface TelegramWebApp {
  initData: string;
  initDataUnsafe: { start_param?: string };
  colorScheme?: 'light' | 'dark';
  ready(): void;
  expand(): void;
  openTelegramLink(url: string): void;
  shareMessage?: (id: string, callback?: (success: boolean) => void) => void;
  BackButton?: {
    show(): void;
    hide(): void;
    onClick(callback: () => void): void;
    offClick(callback: () => void): void;
  };
  onEvent?: (event: string, callback: () => void) => void;
  offEvent?: (event: string, callback: () => void) => void;
}
declare global {
  interface Window {
    Telegram?: { WebApp: TelegramWebApp };
  }
}

export const telegram = () => window.Telegram?.WebApp;
export function initialPath(startParam?: string): string {
  // This selects a page, never a user or role. The server verifies identity
  // from signed initData and checks management permissions independently.
  return startParam && /^e_[A-Za-z0-9_-]{1,32}$/.test(startParam)
    ? `/e/${startParam.slice(2)}`
    : '/admin';
}
export function shareUrl(link: string, title: string) {
  return `https://t.me/share/url?${new URLSearchParams({ url: link, text: `Join ${title} with my invite link.` })}`;
}
export function toLocalInput(date: Date): string {
  // datetime-local expects the viewer's wall-clock time, without a timezone.
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
}
export function timeLeft(value: string): string {
  const minutes = Math.max(
    0,
    Math.ceil((Date.parse(value) - Date.now()) / 60000),
  );
  if (!minutes) return 'Closing';
  if (minutes >= 1440)
    return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h left`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m left`;
}
