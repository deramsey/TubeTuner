export const channelIcons = ['atom', 'cpu', 'chip', 'gamepad', 'gamepad-2', 'smile', 'laugh', 'fork', 'utensils', 'compass', 'hammer', 'landmark', 'car', 'palette'];

export function pickerColor(color: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  if (/^#[0-9a-f]{3}$/i.test(color)) return `#${[...color.slice(1)].map((digit) => digit + digit).join('')}`;
  return '#7c5cff';
}
