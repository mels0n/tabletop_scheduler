import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const nav = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));
vi.mock('@/features/event-management/server/co-managers', () => ({
    promoteParticipantToCoManager: vi.fn(),
}));

import { promoteParticipantToCoManager } from '@/features/event-management/server/co-managers';
import { ManageParticipants } from './ManageParticipants';

const player = (id: number, name: string) => ({
    id, name, status: 'PENDING', isHost: false, hasTelegram: false, hasDiscord: false, telegramHandle: null, discordUsername: null,
}) as never;
const players = [player(1, 'Pat'), player(2, 'Quinn')];

beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('ManageParticipants co-manager action', () => {
    it('shows Make co-manager next to Remove for every player', () => {
        render(<ManageParticipants slug="evt" participants={players} coManagerParticipantIds={[]} coManagersAtCap={false} />);
        expect(screen.getAllByRole('button', { name: 'Make co-manager' })).toHaveLength(2);
        expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
    });

    it('shows a badge instead of the action for a player who is already a co-manager', () => {
        render(<ManageParticipants slug="evt" participants={players} coManagerParticipantIds={[1]} coManagersAtCap={false} />);
        expect(screen.getByText('Co-manager')).toBeTruthy();
        expect(screen.getAllByRole('button', { name: 'Make co-manager' })).toHaveLength(1);
    });

    it('hides the action at the cap but keeps the badge', () => {
        render(<ManageParticipants slug="evt" participants={players} coManagerParticipantIds={[1]} coManagersAtCap />);
        expect(screen.queryByRole('button', { name: 'Make co-manager' })).toBeNull();
        expect(screen.getByText('Co-manager')).toBeTruthy();
    });

    it('confirms, promotes, and shows the one-time link', async () => {
        vi.mocked(promoteParticipantToCoManager).mockResolvedValue({
            success: true,
            coManager: { id: 'cm1', name: 'Pat' } as never,
            link: 'https://tt.example/api/event/evt/auth?token=abc',
        });
        render(<ManageParticipants slug="evt" participants={players} coManagerParticipantIds={[]} coManagersAtCap={false} />);
        fireEvent.click(screen.getAllByRole('button', { name: 'Make co-manager' })[0]);

        expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('link their own Telegram or Discord from the Managers card'));
        expect(window.confirm).toHaveBeenCalledWith(expect.not.stringContaining('carries over'));
        await waitFor(() => expect(promoteParticipantToCoManager).toHaveBeenCalledWith('evt', 1));
        const link = (await screen.findByLabelText('Admin link for Pat')) as HTMLInputElement;
        expect(link.value).toBe('https://tt.example/api/event/evt/auth?token=abc');
        expect(nav.refresh).toHaveBeenCalled();
    });

    it('does nothing when the confirm is declined', () => {
        vi.mocked(window.confirm).mockReturnValue(false);
        render(<ManageParticipants slug="evt" participants={players} coManagerParticipantIds={[]} coManagersAtCap={false} />);
        fireEvent.click(screen.getAllByRole('button', { name: 'Make co-manager' })[0]);
        expect(promoteParticipantToCoManager).not.toHaveBeenCalled();
    });

    it('shows the server error and no link when promoting fails', async () => {
        vi.mocked(promoteParticipantToCoManager).mockResolvedValue({ error: 'That player is already a co-manager.', code: 'conflict' });
        render(<ManageParticipants slug="evt" participants={players} coManagerParticipantIds={[]} coManagersAtCap={false} />);
        fireEvent.click(screen.getAllByRole('button', { name: 'Make co-manager' })[0]);
        expect(await screen.findByText('That player is already a co-manager.')).toBeTruthy();
        expect(screen.queryByLabelText(/Admin link for/)).toBeNull();
    });

    it('drops the one-time link once the new co-manager has appeared and then goes away', async () => {
        vi.mocked(promoteParticipantToCoManager).mockResolvedValue({
            success: true,
            coManager: { id: 'cm1', name: 'Pat' } as never,
            link: 'https://tt.example/api/event/evt/auth?token=abc',
        });
        const { rerender } = render(<ManageParticipants slug="evt" participants={players} coManagerParticipantIds={[]} coManagersAtCap={false} />);
        fireEvent.click(screen.getAllByRole('button', { name: 'Make co-manager' })[0]);
        await screen.findByLabelText('Admin link for Pat');
        // The refresh brings the co-manager in: the notice stays.
        rerender(<ManageParticipants slug="evt" participants={players} coManagerParticipantIds={[1]} coManagersAtCap={false} />);
        expect(screen.getByLabelText('Admin link for Pat')).toBeTruthy();
        // The co-manager is removed: the notice goes.
        rerender(<ManageParticipants slug="evt" participants={players} coManagerParticipantIds={[]} coManagersAtCap={false} />);
        await waitFor(() => expect(screen.queryByLabelText('Admin link for Pat')).toBeNull());
    });
});
