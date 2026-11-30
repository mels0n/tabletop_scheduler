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
        render(<ManageParticipants slug="evt" participants={players} />);
        expect(screen.getAllByRole('button', { name: 'Make co-manager' })).toHaveLength(2);
        expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
    });

    it('shows a badge instead of the action for a player who is already a co-manager', () => {
        render(<ManageParticipants slug="evt" participants={players} coManagerParticipantIds={[1]} />);
        expect(screen.getByText('Co-manager')).toBeTruthy();
        expect(screen.getAllByRole('button', { name: 'Make co-manager' })).toHaveLength(1);
    });

    it('hides the action at the cap but keeps the badge', () => {
        render(<ManageParticipants slug="evt" participants={players} coManagerParticipantIds={[1]} coManagersAtCap />);
        expect(screen.queryByRole('button', { name: 'Make co-manager' })).toBeNull();
        expect(screen.getByText('Co-manager')).toBeTruthy();
    });

    it('confirms, promotes, and shows the one-time link with what carried over', async () => {
        vi.mocked(promoteParticipantToCoManager).mockResolvedValue({
            success: true,
            coManager: { id: 'cm1', name: 'Pat' } as never,
            link: 'https://tt.example/api/event/evt/auth?token=abc',
            carriedOver: { telegram: true, discord: false },
            skipped: [],
        });
        render(<ManageParticipants slug="evt" participants={players} />);
        fireEvent.click(screen.getAllByRole('button', { name: 'Make co-manager' })[0]);

        expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('carries over when it is verified'));
        await waitFor(() => expect(promoteParticipantToCoManager).toHaveBeenCalledWith('evt', 1));
        const link = (await screen.findByLabelText('Admin link for Pat')) as HTMLInputElement;
        expect(link.value).toBe('https://tt.example/api/event/evt/auth?token=abc');
        expect(screen.getByText(/verified Telegram carried over/)).toBeTruthy();
        expect(nav.refresh).toHaveBeenCalled();
    });

    it('does nothing when the confirm is declined', () => {
        vi.mocked(window.confirm).mockReturnValue(false);
        render(<ManageParticipants slug="evt" participants={players} />);
        fireEvent.click(screen.getAllByRole('button', { name: 'Make co-manager' })[0]);
        expect(promoteParticipantToCoManager).not.toHaveBeenCalled();
    });

    it('shows the server error and no link when promoting fails', async () => {
        vi.mocked(promoteParticipantToCoManager).mockResolvedValue({ error: 'That player is already a co-manager.', code: 'conflict' });
        render(<ManageParticipants slug="evt" participants={players} />);
        fireEvent.click(screen.getAllByRole('button', { name: 'Make co-manager' })[0]);
        expect(await screen.findByText('That player is already a co-manager.')).toBeTruthy();
        expect(screen.queryByLabelText(/Admin link for/)).toBeNull();
    });
});
