// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ClientDate } from './ClientDate';

describe('ClientDate', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('renders in the reader locale after mount', async () => {
        vi.stubGlobal('navigator', { language: 'de-DE' });
        render(<ClientDate date={new Date(2026, 2, 12, 15)} format="monthYear" />);
        expect(await screen.findByText('März 2026')).toBeTruthy();
    });

    it('renders the compact hour', async () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        render(<ClientDate date={new Date(2026, 2, 12, 15)} format="hourCompact" />);
        expect(await screen.findByText('3p')).toBeTruthy();
    });
});
