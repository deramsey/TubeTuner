import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IngestWarning } from './IngestWarning';

describe('IngestWarning', () => {
  it('displays the missing-key warning among other warnings', () => {
    const markup = renderToStaticMarkup(<IngestWarning warnings={['other', 'missingYouTubeKey']} />);
    expect(markup).toContain('role="alert"');
    expect(markup).toContain('YouTube API key is missing.');
    expect(markup).toContain('Scheduled ingest and refresh are paused.');
    expect(markup).toContain('YOUTUBE_API_KEY');
  });

  it('does not display the warning for healthy or unrelated responses', () => {
    expect(renderToStaticMarkup(<IngestWarning warnings={[]} />)).toBe('');
    expect(renderToStaticMarkup(<IngestWarning warnings={['other']} />)).toBe('');
    expect(renderToStaticMarkup(<IngestWarning />)).toBe('');
  });
});
