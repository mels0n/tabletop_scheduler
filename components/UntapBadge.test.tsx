import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import UntapBadge from './UntapBadge';

vi.mock('next/navigation', () => ({ usePathname: () => '/' })); // the homepage was the followed case

describe('UntapBadge', () => {
    it('is nofollow on every page', () => {
        const html = renderToStaticMarkup(<UntapBadge />);
        expect(html).toMatch(/<a href="https:\/\/untapweb\.com"[^>]*rel="nofollow noopener noreferrer"/);
    });
});
