import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const nav = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));
vi.mock('@/features/event-management/server/co-managers', () => ({
    addCoManager: vi.fn(),
    reissueCoManagerLink: vi.fn(),
    removeCoManager: vi.fn(),
    startCoManagerTelegramLink: vi.fn(),
    unlinkCoManagerPlatform: vi.fn(),
}));

import {
    addCoManager,
    reissueCoManagerLink,
    removeCoManager,
    startCoManagerTelegramLink,
    unlinkCoManagerPlatform,
} from '@/features/event-management/server/co-managers';
import { ManagersCard } from './ManagersCard';

const sam = { id: 'cm1', name: 'Sam', createdAt: new Date('2026-11-01'), lastUsedAt: null, hasTelegram: true, hasDiscord: false, addedByName: null, addedByViewer: false, addedCount: 0, canReissue: true, participantId: null, participantName: null };
const kim = { id: 'cm2', name: 'Kim', createdAt: new Date('2026-11-02'), lastUsedAt: null, hasTelegram: false, hasDiscord: true, addedByName: 'Sam', addedByViewer: false, addedCount: 0, canReissue: true, participantId: null, participantName: null };

function renderCard(over: Partial<React.ComponentProps<typeof ManagersCard>> = {}) {
    return render(
        <ManagersCard
            slug="evt"
            ownerHasTelegram={true}
            ownerHasDiscord={false}
            coManagers={[sam, kim]}
            viewerRole="owner"
            viewerCoManagerId={null}
            maxCoManagers={5}
            discordOAuthEnabled={true}
            {...over}
        />,
    );
}

beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('ManagersCard', () => {
    it('lists the original manager and every co-manager with linked badges', () => {
        renderCard();
        expect(screen.getByText('Original manager')).toBeTruthy();
        expect(screen.getByText('Sam')).toBeTruthy();
        expect(screen.getByText('Kim')).toBeTruthy();
        expect(screen.getAllByText('Telegram Synced')).toHaveLength(2); // owner + Sam
        expect(screen.getAllByText('Discord Synced')).toHaveLength(1); // Kim
        expect(screen.getAllByRole('button', { name: 'Reissue link' })).toHaveLength(2);
    });

    it('marks names as untranslatable for page translation', () => {
        renderCard({ coManagers: [{ ...sam, participantId: 7, participantName: 'Pat' }, kim] });
        expect(screen.getByText('Kim').getAttribute('translate')).toBe('no');
        expect(screen.getByText('Pat').getAttribute('translate')).toBe('no');
    });

    it('marks the owner row "You" for the owner and the viewer row for a co-manager', () => {
        const { unmount } = renderCard();
        expect(screen.getAllByText('You')).toHaveLength(1);
        expect(screen.getByText('Original manager').parentElement!.textContent).toContain('You');
        unmount();

        renderCard({ viewerRole: 'co-manager', viewerCoManagerId: 'cm2' });
        expect(screen.getAllByText('You')).toHaveLength(1);
        expect(screen.getByText('Kim').parentElement!.textContent).toContain('You');
    });

    it('labels a co-manager promoted from a player', () => {
        renderCard({ coManagers: [{ ...sam, participantId: 7, participantName: 'Pat' }, kim] });
        expect(screen.getAllByText('Pat')).toHaveLength(1);
        expect(screen.getByText('Pat').closest('p')?.textContent).toMatch(/Player: Pat/);
        expect(screen.queryAllByText(/Player:/)).toHaveLength(1);
    });

    it('hides the add form at the cap and shows it below it', () => {
        const { unmount } = renderCard({ maxCoManagers: 2 });
        expect(screen.queryByLabelText('Add co-manager')).toBeNull();
        expect(screen.getByText(/most co-managers it can have/)).toBeTruthy();
        unmount();

        renderCard({ maxCoManagers: 3 });
        expect(screen.getByLabelText('Add co-manager')).toBeTruthy();
    });

    it('adds a co-manager and shows the link once with the private-sharing note', async () => {
        vi.mocked(addCoManager).mockResolvedValue({
            success: true,
            coManager: { ...sam, id: 'cm3', name: 'Lee' },
            link: 'https://tt.example/api/event/evt/auth?token=abc',
        });
        renderCard();
        fireEvent.change(screen.getByLabelText('Add co-manager'), { target: { value: 'Lee' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));

        await waitFor(() => expect(addCoManager).toHaveBeenCalledWith('evt', 'Lee'));
        const link = (await screen.findByLabelText('Admin link for Lee')) as HTMLInputElement;
        expect(link.value).toBe('https://tt.example/api/event/evt/auth?token=abc');
        for (const el of screen.getAllByText('Lee')) expect(el.getAttribute('translate')).toBe('no');
        expect(screen.getByText(/works like their own admin link/)).toBeTruthy();
        expect(screen.getByText(/Share it privately/)).toBeTruthy();
        expect(screen.getByRole('button', { name: /Copy/ })).toBeTruthy();
        expect(nav.refresh).toHaveBeenCalled();
    });

    it('shows a server error and no link when adding fails', async () => {
        vi.mocked(addCoManager).mockResolvedValue({ error: 'An event can have at most 5 co-managers.', code: 'conflict' });
        renderCard();
        fireEvent.change(screen.getByLabelText('Add co-manager'), { target: { value: 'Lee' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(await screen.findByText('An event can have at most 5 co-managers.')).toBeTruthy();
        expect(screen.queryByLabelText('Admin link for Lee')).toBeNull();
    });

    it('reissues after a confirm and shows the new link', async () => {
        vi.mocked(reissueCoManagerLink).mockResolvedValue({ success: true, coManager: sam, link: 'https://tt.example/new' });
        renderCard();
        fireEvent.click(screen.getAllByRole('button', { name: 'Reissue link' })[0]);
        await waitFor(() => expect(reissueCoManagerLink).toHaveBeenCalledWith('evt', 'cm1'));
        expect(((await screen.findByLabelText('Admin link for Sam')) as HTMLInputElement).value).toBe('https://tt.example/new');
    });

    it('does nothing when the confirm is declined', () => {
        vi.mocked(window.confirm).mockReturnValue(false);
        renderCard();
        fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
        fireEvent.click(screen.getAllByRole('button', { name: 'Reissue link' })[0]);
        expect(removeCoManager).not.toHaveBeenCalled();
        expect(reissueCoManagerLink).not.toHaveBeenCalled();
    });

    it('removes a co-manager after a confirm and refreshes', async () => {
        vi.mocked(removeCoManager).mockResolvedValue({ success: true, removedSelf: false, removedCount: 1 });
        renderCard();
        fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1]);
        await waitFor(() => expect(removeCoManager).toHaveBeenCalledWith('evt', 'cm2'));
        await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
        expect(nav.push).not.toHaveBeenCalled();
    });

    it('sends a co-manager who removed themselves to the public event page', async () => {
        vi.mocked(removeCoManager).mockResolvedValue({ success: true, removedSelf: true, removedCount: 1 });
        renderCard({ viewerRole: 'co-manager', viewerCoManagerId: 'cm1' });
        fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
        expect(vi.mocked(window.confirm).mock.calls[0][0]).toMatch(/Remove yourself/);
        await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/e/evt'));
    });

    it('shows link and unlink buttons only on the own row of the viewer', () => {
        // Viewer is Sam (Telegram linked, Discord not): Unlink Telegram + Link Discord, nothing on Kim.
        renderCard({ viewerRole: 'co-manager', viewerCoManagerId: 'cm1' });
        expect(screen.getAllByRole('button', { name: 'Unlink Telegram' })).toHaveLength(1);
        expect(screen.queryByRole('button', { name: 'Link Telegram' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Unlink Discord' })).toBeNull();
        const discord = screen.getByRole('link', { name: 'Link Discord' }) as HTMLAnchorElement;
        expect(discord.getAttribute('href')).toBe(
            '/api/auth/discord?flow=login&intent=co-manager-link&returnTo=%2Fe%2Fevt%2Fmanage',
        );
    });

    it('shows no link buttons to the owner, and hides Link Discord when OAuth is off', () => {
        const { unmount } = renderCard();
        expect(screen.queryByRole('button', { name: /Link Telegram|Unlink/ })).toBeNull();
        expect(screen.queryByRole('link', { name: 'Link Discord' })).toBeNull();
        unmount();

        renderCard({ viewerRole: 'co-manager', viewerCoManagerId: 'cm1', discordOAuthEnabled: false });
        expect(screen.queryByRole('link', { name: 'Link Discord' })).toBeNull();
    });

    it('opens the bot deep link returned by the action when linking Telegram', async () => {
        vi.mocked(startCoManagerTelegramLink).mockResolvedValue({ success: true, link: 'https://t.me/TestBot?start=cml_tok123' });
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        renderCard({ viewerRole: 'co-manager', viewerCoManagerId: 'cm2' }); // Kim: no Telegram yet
        fireEvent.click(screen.getByRole('button', { name: 'Link Telegram' }));
        await waitFor(() => expect(open).toHaveBeenCalledWith('https://t.me/TestBot?start=cml_tok123', '_blank'));
        expect(startCoManagerTelegramLink).toHaveBeenCalledWith('evt');
    });

    it('unlinks the own platform of the viewer after a confirm and refreshes', async () => {
        vi.mocked(unlinkCoManagerPlatform).mockResolvedValue({ success: true });
        renderCard({ viewerRole: 'co-manager', viewerCoManagerId: 'cm1' });
        fireEvent.click(screen.getByRole('button', { name: 'Unlink Telegram' }));
        await waitFor(() => expect(unlinkCoManagerPlatform).toHaveBeenCalledWith('evt', 'telegram'));
        await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    });

    it('shows who added each co-manager', () => {
        renderCard({ viewerRole: 'co-manager', viewerCoManagerId: 'cm1', coManagers: [sam, { ...kim, addedByViewer: true }] });
        expect(screen.getByText('Sam').closest('li')!.textContent).toContain('Added by the original manager');
        expect(screen.getByText('Kim').closest('li')!.textContent).toContain('Added by you');
        const other = renderCard({ coManagers: [sam, kim] });
        expect(other.getAllByText(/Added by Sam/)).toHaveLength(1);
    });

    it('hides Reissue where the viewer is not allowed to reissue', () => {
        renderCard({ viewerRole: 'co-manager', viewerCoManagerId: 'cm2', coManagers: [{ ...sam, canReissue: false }, kim] });
        expect(screen.getAllByRole('button', { name: 'Reissue link' })).toHaveLength(1);
        expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
    });

    it('names how many people a removal also removes', async () => {
        vi.mocked(removeCoManager).mockResolvedValue({ success: true, removedSelf: false, removedCount: 3 });
        renderCard({ coManagers: [{ ...sam, addedCount: 2 }, kim] });
        fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
        expect(vi.mocked(window.confirm).mock.calls[0][0]).toMatch(/also removes the 2 people they added/);
        await waitFor(() => expect(removeCoManager).toHaveBeenCalledWith('evt', 'cm1'));
    });

    it('says a self reissue disconnects the linked identity and keeps the new link visible', async () => {
        vi.mocked(reissueCoManagerLink).mockResolvedValue({ success: true, coManager: sam, link: 'https://tt.example/mine', reissuedSelf: true });
        renderCard({ viewerRole: 'co-manager', viewerCoManagerId: 'cm1' });
        fireEvent.click(screen.getAllByRole('button', { name: 'Reissue link' })[0]);
        expect(vi.mocked(window.confirm).mock.calls[0][0]).toMatch(/Reissue your own link.*linked Telegram and Discord are disconnected/);
        expect(((await screen.findByLabelText('Admin link for Sam')) as HTMLInputElement).value).toBe('https://tt.example/mine');
    });

    it('has no em dashes in its copy', () => {
        const { container } = renderCard();
        expect(container.textContent).not.toContain(String.fromCharCode(0x2014));
    });
});
