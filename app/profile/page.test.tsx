import { describe, it, expect, vi, beforeEach } from 'vitest';
import prisma from '@/shared/lib/prisma';

vi.mock('@/shared/lib/prisma');
vi.mock('next/headers', () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));
vi.mock('@/shared/lib/session', () => ({ readIdentity: vi.fn(() => ({ chatId: '777', discordId: 'd-9' })) }));
vi.mock('@/features/telegram', () => ({ getBotUsername: vi.fn(async () => null) }));
vi.mock('@/shared/config/server', () => ({ getServerConfig: () => ({ telegram: { token: null } }) }));
vi.mock('@/features/auth', () => ({ getDmPreferences: vi.fn(async () => ({ telegram: null, discord: null })) }));
vi.mock('@/features/integrations/discord', () => ({ isDiscordOAuthConfigured: () => false }));
vi.mock('./ProfileDashboard', () => ({ ProfileDashboard: () => null }));

import ProfilePage from './page';

const mockPrisma = prisma as unknown as {
    event: { findMany: ReturnType<typeof vi.fn> };
    participant: { findMany: ReturnType<typeof vi.fn> };
};

const ev = (slug: string) => ({
    id: 1,
    slug,
    title: slug,
    updatedAt: new Date('2026-11-01T00:00:00Z'),
    status: 'OPEN',
    finalizedSlotId: null,
    timeSlots: [],
    finalizedSessions: [],
});

beforeEach(() => {
    vi.resetAllMocks();
    mockPrisma.participant.findMany.mockResolvedValue([]);
});

describe('ProfilePage events I manage', () => {
    it('queries events where the viewer identity matches a co-manager row, as well as the owner', async () => {
        mockPrisma.event.findMany.mockResolvedValue([]);

        await ProfilePage();

        const wheres = mockPrisma.event.findMany.mock.calls.map((c) => c[0].where);
        expect(wheres).toContainEqual({
            OR: [{ managerChatId: '777' }, { coManagers: { some: { chatId: '777' } } }],
        });
        expect(wheres).toContainEqual({
            OR: [{ managerDiscordId: 'd-9' }, { coManagers: { some: { discordId: 'd-9' } } }],
        });
    });

    it('hands the dashboard de-duplicated DTOs with the MANAGER role', async () => {
        mockPrisma.event.findMany.mockResolvedValue([ev('co-managed')]);

        const el = (await ProfilePage()) as { props: { serverEvents: Record<string, unknown>[] } };

        expect(el.props.serverEvents).toHaveLength(1);
        expect(el.props.serverEvents[0]).toMatchObject({ slug: 'co-managed', role: 'MANAGER' });
        expect(el.props.serverEvents[0]).not.toHaveProperty('coManagers');
    });
});
