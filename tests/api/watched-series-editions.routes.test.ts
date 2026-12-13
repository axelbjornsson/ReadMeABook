/**
 * Component: Watched Series Edition Route Tests (one edition per book / all editions, narrator)
 * Documentation: documentation/features/watched-lists.md
 */

import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrismaMock } from '../helpers/prisma';

const prismaMock = createPrismaMock();

// Plain holders: the config's mockReset clears vi.fn implementations per test
const state = vi.hoisted(() => ({ body: undefined as unknown }));
const request = vi.hoisted(() => ({
  user: { id: 'user-1', sub: 'user-1', username: 'someone', role: 'user' },
  json: async () => state.body,
}));

vi.mock('@/lib/db', () => ({ prisma: prismaMock }));
vi.mock('@/lib/middleware/auth', () => ({
  requireAuth: (_req: unknown, handler: (req: unknown) => unknown) => handler(request),
}));
vi.mock('@/lib/services/job-queue.service', () => ({
  getJobQueueService: () => ({ addCheckWatchedItemJob: async () => 'job-1' }),
}));

const routeRequest = request as unknown as NextRequest;
const BASE = { seriesAsin: 'B0BXN9QJ9T', seriesTitle: 'The Glass Orchard' };
const EARLIER = new Date('2026-01-15T12:00:00Z');

type Handler = (req: NextRequest, ctx?: { params: Promise<{ id: string }> }) => Promise<Response>;

async function call(handler: Handler, body?: unknown, id?: string) {
  state.body = body;
  const response = await handler(routeRequest, id ? { params: Promise.resolve({ id }) } : undefined);
  return { status: response.status, payload: await response.json() };
}

const watch = (overrides: Record<string, unknown> = {}) => ({
  id: 'w-1', userId: 'user-1', coverArtUrl: null, lastCheckedAt: null, newReleasesSince: null,
  oneEditionPerBook: false, preferredNarrator: null,
  createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date(), ...BASE, ...overrides,
});

const list = () => import('@/app/api/user/watched-series/route');
const item = () => import('@/app/api/user/watched-series/[id]/route');

beforeEach(() => {
  state.body = undefined;
  prismaMock.watchedSeries.findUnique.mockResolvedValue(null);
  prismaMock.watchedSeries.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => watch(data));
  prismaMock.watchedSeries.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => watch(data));
});

describe('POST /api/user/watched-series editions', () => {
  it('a new watch takes one edition per book with the Auto narrator by default', async () => {
    const { POST } = await list();
    const { status, payload } = await call(POST, BASE);

    expect(status).toBe(201);
    expect(prismaMock.watchedSeries.create.mock.calls[0][0].data).toMatchObject({ oneEditionPerBook: true, preferredNarrator: null });
    expect(payload.series).toMatchObject({ oneEditionPerBook: true, preferredNarrator: null });
  });

  it('stores the chosen narrator, trimmed', async () => {
    const { POST } = await list();
    const { payload } = await call(POST, { ...BASE, oneEditionPerBook: true, preferredNarrator: '  Rook Hale ' });

    expect(prismaMock.watchedSeries.create.mock.calls[0][0].data.preferredNarrator).toBe('Rook Hale');
    expect(payload.series.preferredNarrator).toBe('Rook Hale');
  });

  it('all editions stores no narrator', async () => {
    const { POST } = await list();
    await call(POST, { ...BASE, oneEditionPerBook: false, preferredNarrator: 'Rook Hale' });

    expect(prismaMock.watchedSeries.create.mock.calls[0][0].data).toMatchObject({ oneEditionPerBook: false, preferredNarrator: null });
  });

  it.each([
    ['a non-boolean edition flag', { oneEditionPerBook: 'yes' }, 'oneEditionPerBook'],
    ['an empty narrator', { preferredNarrator: '   ' }, 'preferredNarrator'],
  ])('rejects %s', async (_label, extra, path) => {
    const { POST } = await list();
    const { status, payload } = await call(POST, { ...BASE, ...extra });

    expect(status).toBe(400);
    expect(payload.details[0].path).toEqual([path]);
    expect(prismaMock.watchedSeries.create).not.toHaveBeenCalled();
  });
});

describe('GET /api/user/watched-series editions', () => {
  it('lists each watch with its editions; an all-editions watch shows no narrator', async () => {
    prismaMock.watchedSeries.findMany.mockResolvedValue([
      watch({ id: 'a' }),
      watch({ id: 'b', oneEditionPerBook: true, preferredNarrator: 'Rook Hale' }),
      watch({ id: 'c', oneEditionPerBook: false, preferredNarrator: 'Left Over' }),
    ]);
    const { GET } = await list();
    const { payload } = await call(GET);

    expect(payload.series.map((s: { id: string; oneEditionPerBook: boolean; preferredNarrator: string | null }) =>
      [s.id, s.oneEditionPerBook, s.preferredNarrator])).toEqual([['a', false, null], ['b', true, 'Rook Hale'], ['c', false, null]]);
  });
});

describe('PATCH /api/user/watched-series/[id] editions', () => {
  it('changes only the editions: the release mode and cutoff stay', async () => {
    prismaMock.watchedSeries.findUnique.mockResolvedValue(watch({ newReleasesSince: EARLIER }));
    const { PATCH } = await item();
    const { status, payload } = await call(PATCH, { oneEditionPerBook: true, preferredNarrator: 'Rook Hale' }, 'w-1');

    expect(status).toBe(200);
    expect(prismaMock.watchedSeries.update.mock.calls[0][0].data).toEqual({ oneEditionPerBook: true, preferredNarrator: 'Rook Hale' });
    expect(payload.series).toMatchObject({ oneEditionPerBook: true, preferredNarrator: 'Rook Hale' });
  });

  it('back to the Auto narrator', async () => {
    prismaMock.watchedSeries.findUnique.mockResolvedValue(watch({ oneEditionPerBook: true, preferredNarrator: 'Rook Hale' }));
    const { PATCH } = await item();
    await call(PATCH, { preferredNarrator: null }, 'w-1');

    expect(prismaMock.watchedSeries.update.mock.calls[0][0].data).toEqual({ preferredNarrator: null });
  });

  it('all editions clears the narrator', async () => {
    prismaMock.watchedSeries.findUnique.mockResolvedValue(watch({ oneEditionPerBook: true, preferredNarrator: 'Rook Hale' }));
    const { PATCH } = await item();
    const { payload } = await call(PATCH, { oneEditionPerBook: false }, 'w-1');

    expect(prismaMock.watchedSeries.update.mock.calls[0][0].data).toEqual({ oneEditionPerBook: false, preferredNarrator: null });
    expect(payload.series).toMatchObject({ oneEditionPerBook: false, preferredNarrator: null });
  });

  it('the mode change alone leaves the editions alone', async () => {
    prismaMock.watchedSeries.findUnique.mockResolvedValue(watch({ oneEditionPerBook: true }));
    const { PATCH } = await item();
    await call(PATCH, { newReleasesOnly: true }, 'w-1');

    expect(Object.keys(prismaMock.watchedSeries.update.mock.calls[0][0].data)).toEqual(['newReleasesSince']);
  });

  it.each([
    ['a non-boolean edition flag', { oneEditionPerBook: 1 }],
    ['an empty narrator', { preferredNarrator: '' }],
  ])('rejects %s', async (_label, body) => {
    prismaMock.watchedSeries.findUnique.mockResolvedValue(watch());
    const { PATCH } = await item();
    const { status } = await call(PATCH, body, 'w-1');

    expect(status).toBe(400);
    expect(prismaMock.watchedSeries.update).not.toHaveBeenCalled();
  });
});
