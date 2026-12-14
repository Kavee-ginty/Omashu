import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LandingIntro } from '../src/components/LandingIntro';

afterEach(() => vi.unstubAllGlobals());

describe('landing intro', () => {
  it('shows only the original silent inline video and skip action before entry', () => {
    const html = renderToStaticMarkup(createElement(LandingIntro, null, 'Existing landing page'));
    expect(html).toContain('/videos/omashu-logo-intro-3s.mp4');
    expect(html).toContain('autoPlay=""');
    expect(html).toContain('muted=""');
    expect(html).toContain('playsInline=""');
    expect(html).toContain('Skip intro');
    expect(html).not.toContain('Existing landing page');
    expect(html).not.toContain('loop=');
  });

  it('enters the existing page immediately for reduced motion without loading video', () => {
    vi.stubGlobal('window', { matchMedia: (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }) });
    const html = renderToStaticMarkup(createElement(LandingIntro, null, 'Existing landing page'));
    expect(html).toBe('Existing landing page');
    expect(html).not.toContain('<video');
  });
});
