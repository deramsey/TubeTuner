import { z } from 'zod';
import { ICON_IDS } from '../../shared/icons';

export function presentationFields(label: 'genre' | 'channel') {
  return {
    color: z.string().trim().regex(/^#[0-9A-Fa-f]{3}(?:[0-9A-Fa-f]{3})?$/, 'Use a hex color such as #357 or #3366CC'),
    icon: z.enum(ICON_IDS, { error: 'Choose a supported ' + label + ' icon from the icon list' }),
  };
}
