// Single source of truth for category / Picks icons: the Worker validates against `ICON_IDS`,
// the admin pickers list `CHANNEL_ICONS`, and the badge draws `path`. 24x24 grid, stroked, no fill.
export interface ChannelIcon { id: string; label: string; path: string }

export const CHANNEL_ICONS: readonly ChannelIcon[] = [
  // Original set
  { id: 'atom', label: 'Science', path: 'M12 12h.01 M12 2c2.8 0 5 4.5 5 10s-2.2 10-5 10-5-4.5-5-10S9.2 2 12 2z M3.3 7c1.4-2.4 6.4-2.1 10.7.7s6.7 7.3 5.3 9.7-6.4 2.1-10.7-.7S1.9 9.4 3.3 7z M20.7 7c-1.4-2.4-6.4-2.1-10.7.7S3.3 15 4.7 17.4s6.4 2.1 10.7-.7S22.1 9.4 20.7 7z' },
  { id: 'cpu', label: 'Tech', path: 'M8 3v3m4-3v3m4-3v3M8 18v3m4-3v3m4-3v3M3 8h3m-3 4h3m-3 4h3m12-8h3m-3 4h3m-3 4h3M6 6h12v12H6z M9 9h6v6H9z' },
  { id: 'gamepad', label: 'Gaming', path: 'M7 8h10c2 0 3 2 4 6s0 5-2 5l-4-3H9l-4 3c-2 0-3-1-2-5s2-6 4-6z M7 12h4m-2-2v4m7-2h.01m2 2h.01' },
  { id: 'smile', label: 'Comedy', path: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M8 10h.01M16 10h.01M8 14c2 3 6 3 8 0' },
  { id: 'fork', label: 'Food', path: 'M5 3v6c0 2 3 2 3 0V3m-1.5 0v18M15 3c-2 3-2 8 1 8h2M18 3v18' },
  { id: 'compass', label: 'Explore', path: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M16 8l-2 6-6 2 2-6z' },
  { id: 'hammer', label: 'DIY', path: 'M14 4l3-2 5 5-3 3-2-2-9 12-3-3L17 6z' },
  { id: 'landmark', label: 'History', path: 'M3 9l9-6 9 6z M5 10v8m5-8v8m4-8v8m5-8v8M3 19h18M2 22h20' },
  { id: 'car', label: 'Cars', path: 'M4 16l1-5 2-4h10l2 4 1 5v3h-3v-2H7v2H4z M5 11h14 M7 14h.01M17 14h.01' },
  { id: 'palette', label: 'Art', path: 'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-3.7 1.5 1.5 0 0 1 1-2.8h2a4 4 0 0 0 4-4C21 6 17 3 12 3z M7 11h.01M9 7h.01M14 7h.01M17 10h.01' },
  // News and talk
  { id: 'news', label: 'News', path: 'M4 4h13v16H6a2 2 0 0 1-2-2z M17 8h3v10a2 2 0 0 1-2 2 M7 8h7 M7 12h7 M7 16h4' },
  { id: 'microphone', label: 'Talk / Podcasts', path: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z M5 11a7 7 0 0 0 14 0 M12 18v3 M9 21h6' },
  { id: 'globe', label: 'World', path: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3c3 3 3 15 0 18 M12 3c-3 3-3 15 0 18' },
  { id: 'radio', label: 'Radio', path: 'M4 9h16v11H4z M8 5l8 4 M8 13a2 2 0 1 0 .01 0 M14 13h4 M14 17h4' },
  { id: 'tv', label: 'TV', path: 'M3 8h18v12H3z M8 3l4 5 4-5' },
  // Sports and fighting
  { id: 'trophy', label: 'Sports', path: 'M8 4h8v6a4 4 0 0 1-8 0z M8 6H4v2a3 3 0 0 0 4 3 M16 6h4v2a3 3 0 0 1-4 3 M12 14v4 M8 21h8 M10 18h4' },
  { id: 'wrestling', label: 'Pro wrestling', path: 'M3 8h18v8H3z M12 6l3 2v8l-3 2-3-2V8z M6 12h.01 M18 12h.01' },
  { id: 'boxing', label: 'Boxing / MMA', path: 'M6 10a5 5 0 0 1 5-5h3a4 4 0 0 1 4 4v3a6 6 0 0 1-6 6H9a3 3 0 0 1-3-3z M6 13h6 M9 18v3h6v-3' },
  { id: 'swords', label: 'Martial arts', path: 'M5 19L19 5 M15 5h4v4 M19 19L5 5 M9 5H5v4 M7 17l-3 3 M17 17l3 3' },
  { id: 'basketball', label: 'Basketball', path: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3v18 M5.6 5.6c3 3 3 9.8 0 12.8 M18.4 5.6c-3 3-3 9.8 0 12.8' },
  { id: 'football', label: 'Football', path: 'M4 20C4 10 10 4 20 4c0 10-6 16-16 16z M9 15l6-6 M10.5 10.5l3 3' },
  { id: 'soccer', label: 'Soccer', path: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 8l3.5 2.5-1.3 4H9.8l-1.3-4z M12 8V3 M15.5 10.5L20 9 M14.2 14.5l2.8 4 M9.8 14.5L7 18.5 M8.5 10.5L4 9' },
  { id: 'baseball', label: 'Baseball', path: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M6 5c3 3 3 11 0 14 M18 5c-3 3-3 11 0 14' },
  { id: 'golf', label: 'Golf', path: 'M12 3v14 M12 3l7 3-7 3 M6 20a6 2 0 0 1 12 0z' },
  { id: 'flag', label: 'Racing', path: 'M5 21V4 M5 5h14l-3 4 3 4H5' },
  { id: 'dumbbell', label: 'Fitness', path: 'M6 7v10 M3 10v4 M18 7v10 M21 10v4 M6 12h12' },
  { id: 'bike', label: 'Cycling', path: 'M6 19a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M18 19a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M6 15.5l4-8h5 M10 7.5l4 8 M13 5h3' },
  // Entertainment
  { id: 'film', label: 'Movies', path: 'M4 8h16v12H4z M4 8l3-4h4L8 8 M11 8l3-4h4l-3 4 M4 12h16' },
  { id: 'music', label: 'Music', path: 'M9 18V5l12-2v13 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z' },
  { id: 'ghost', label: 'Horror / Spooky', path: 'M5 21V11a7 7 0 0 1 14 0v10l-3.5-2-3.5 2-3.5-2z M9 11h.01 M15 11h.01' },
  { id: 'search', label: 'Mystery', path: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M16 16l5 5' },
  { id: 'shield', label: 'True crime', path: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z' },
  { id: 'rocket', label: 'Space', path: 'M14 4c3-1 6-1 7-1 0 1 0 4-1 7l-6 6-5-5z M9 14l-3-1 3-4 M10 15l1 3 4-3 M5 15c-1 1-2 4-2 6 2 0 5-1 6-2' },
  // Learning and life
  { id: 'book', label: 'Books', path: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z M4 19V5 M19 19v2H6' },
  { id: 'graduation', label: 'Education', path: 'M2 9l10-5 10 5-10 5z M6 11v5c0 1.5 3 3 6 3s6-1.5 6-3v-5 M22 9v6' },
  { id: 'lightbulb', label: 'Ideas', path: 'M9 18h6 M10 21h4 M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z' },
  { id: 'dollar', label: 'Finance', path: 'M12 3v18 M16 7c-1-1.5-2.5-2-4-2-2.5 0-4 1.2-4 3s1.5 2.5 4 3 4 1.2 4 3-1.5 3-4 3c-1.8 0-3.3-.6-4.5-2' },
  { id: 'camera', label: 'Photography', path: 'M4 7h3l2-3h6l2 3h3v13H4z M12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z' },
  { id: 'coffee', label: 'Chill / Cozy', path: 'M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z M17 9h2a2 2 0 0 1 0 5h-2 M8 3v2 M12 3v2' },
  { id: 'heart', label: 'Wellness', path: 'M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.5A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11z' },
  { id: 'paw', label: 'Animals', path: 'M12 14c-3 0-5 2-5 4 0 1.5 1.5 2 3 1.5 1-.4 3-.4 4 0 1.5.5 3 0 3-1.5 0-2-2-4-5-4z M4.5 11a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0 M8.5 6.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0 M12.5 6.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0 M16.5 11a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0' },
  // Outdoors and nature
  { id: 'mountain', label: 'Outdoors', path: 'M3 20l6-11 4 6 2-3 6 8z' },
  { id: 'tent', label: 'Camping', path: 'M3 20L12 4l9 16z M12 4v16 M9 20l3-6 3 6' },
  { id: 'waves', label: 'Ocean / Surf', path: 'M2 8c2-2 4-2 6 0s4 2 6 0 4-2 6 0 M2 13c2-2 4-2 6 0s4 2 6 0 4-2 6 0 M2 18c2-2 4-2 6 0s4 2 6 0 4-2 6 0' },
  { id: 'sun', label: 'Weather', path: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M2 12h2 M20 12h2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4' },
  { id: 'moon', label: 'Sleep / Ambient', path: 'M20 14A8 8 0 1 1 10 4a6.5 6.5 0 0 0 10 10z' },
  // Seasonal and general purpose
  { id: 'tree', label: 'Christmas', path: 'M12 3l5 7h-3l4 6H6l4-6H7z M12 16v5' },
  { id: 'gift', label: 'Holidays', path: 'M4 11h16v10H4z M3 8h18v3H3z M12 8v13 M12 8c-3 0-4-4-1-4 2 0 1 4 1 4z M12 8c3 0 4-4 1-4-2 0-1 4-1 4z' },
  { id: 'flame', label: 'Trending / Fireplace', path: 'M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z' },
  { id: 'star', label: 'Featured', path: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z' },
  { id: 'crown', label: 'Best of', path: 'M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z' },
  { id: 'zap', label: 'Fast / Shorts', path: 'M13 2L4 14h7l-1 8 9-12h-7z' },
];

// Names saved before the icon list grew; still valid, drawn as their canonical icon.
export const ICON_ALIASES: Record<string, string> = { chip: 'cpu', 'gamepad-2': 'gamepad', laugh: 'smile', utensils: 'fork' };

export const ICON_IDS = [...CHANNEL_ICONS.map((icon) => icon.id), ...Object.keys(ICON_ALIASES)] as [string, ...string[]];

export function resolveIcon(icon: string | undefined): ChannelIcon {
  const key = icon ? (ICON_ALIASES[icon] ?? icon) : '';
  return CHANNEL_ICONS.find((item) => item.id === key) ?? CHANNEL_ICONS[0]!;
}
