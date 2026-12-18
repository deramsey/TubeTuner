import { CHANNEL_ICONS, resolveIcon } from '../../shared/icons';

export const channelIcons = CHANNEL_ICONS.map((icon) => icon.id);
export const channelIconOptions = CHANNEL_ICONS;
/** Map a stored icon name (including legacy aliases) to one the picker lists. */
export const pickerIcon = (icon: string) => resolveIcon(icon).id;

export function pickerColor(color: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  if (/^#[0-9a-f]{3}$/i.test(color)) return `#${[...color.slice(1)].map((digit) => digit + digit).join('')}`;
  return '#7c5cff';
}
