import { describe, expect, it } from 'vitest';
import { initialPath, shareUrl, toLocalInput } from './platform';

describe('Mini App navigation and sharing', () => {
  it('routes valid event codes without allowing arbitrary paths', () => {
    expect(initialPath('e_AbC123')).toBe('/e/AbC123');
    expect(initialPath('e_../../admin')).toBe('/admin');
    expect(initialPath('admin')).toBe('/admin');
  });
  it('preserves the complete invite URL and title when sharing', () => {
    const link = 'https://t.me/+A_B-c';
    const url = new URL(shareUrl(link, 'Friends & neighbors 🌱'));
    expect(url.searchParams.get('url')).toBe(link);
    expect(url.searchParams.get('text')).toContain('Friends & neighbors 🌱');
  });
  it('converts a local datetime input back to the same minute', () => {
    const date = new Date(2026, 11, 2, 15, 45);
    expect(new Date(toLocalInput(date)).getTime()).toBe(date.getTime());
  });
});
