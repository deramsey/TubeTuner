import { z } from 'zod';

const icons = ['atom', 'cpu', 'chip', 'gamepad', 'gamepad-2', 'smile', 'laugh', 'fork',
  'utensils', 'compass', 'hammer', 'landmark', 'car', 'palette'] as const;

export function presentationFields(label: 'genre' | 'channel') {
  return {
    color: z.string().trim().regex(/^#[0-9A-Fa-f]{3}(?:[0-9A-Fa-f]{3})?$/, 'Use a hex color such as #357 or #3366CC'),
    icon: z.enum(icons, { error: 'Choose a supported ' + label + ' icon: ' + icons.join(', ') }),
  };
}
