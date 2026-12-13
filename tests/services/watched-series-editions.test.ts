/**
 * Component: Watched Series "One edition per book" Tests (service level)
 * Documentation: documentation/features/watched-lists.md
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrismaMock } from '../helpers/prisma';

const prismaMock = createPrismaMock();
const scrapeSeriesPage = vi.hoisted(() => vi.fn());
const createRequestForUser = vi.hoisted(() => vi.fn());
const getSiblingAsins = vi.hoisted(() => vi.fn());

vi.mock('@/lib/services/works-heal', () => ({ detachVetoedAsins: async (rows: unknown[]) => rows }));
vi.mock('@/lib/db', () => ({ prisma: prismaMock }));
vi.mock('@/lib/utils/logger', () => {
  const log = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });
  return { RMABLogger: { create: log, forJob: log } };
});
vi.mock('@/lib/integrations/audible-series', () => ({ scrapeSeriesPage }));
vi.mock('@/lib/integrations/audible.service', () => ({ AUDIBLE_PAGE_SIZE: 50, getAudibleService: () => ({ searchByAuthorAsin: vi.fn() }) }));
vi.mock('@/lib/services/works.service', () => ({
  persistDedupGroups: async () => undefined,
  getSiblingAsins: (...a: unknown[]) => getSiblingAsins(...a),
  collapseByExistingWorks: async (books: unknown[]) => books,
}));
vi.mock('@/lib/services/request-creator.service', () => ({ createRequestForUser }));

const SERIES = 'B0SERIES01';
const ADA = 'Ada Vale';
const ROOK = 'Rook Hale';
const CUTOFF = new Date('2026-10-26T18:00:00Z'); // new releases: dated 2026-10-25 or later

type Book = { asin: string; title: string; author: string; narrator: string; seriesPart: string; seriesAsin: string; durationMinutes: number; releaseDate: string };
const book = (asin: string, seriesPart: string, narrator: string, releaseDate = '2020-01-01'): Book => ({
  asin, title: `The Glass Orchard, Book ${seriesPart}`, author: 'Quillon Varrow', narrator, seriesPart, seriesAsin: SERIES, durationMinutes: 600, releaseDate,
});

// Ada reads books 1-3; Rook re-recorded book 1
const BOOKS = [book('B1ADA', '1', ADA), book('B1ROOK', '1', ROOK), book('B2ADA', '2', ADA), book('B3ADA', '3', ADA)];

const watch = (overrides: Record<string, unknown> = {}) => ({
  id: 'ws-1', userId: 'u1', seriesAsin: SERIES, seriesTitle: 'The Glass Orchard', newReleasesSince: null,
  oneEditionPerBook: true, preferredNarrator: null, user: { id: 'u1', plexUsername: 'u1' }, ...overrides,
});

function series(books: Book[]) {
  scrapeSeriesPage.mockResolvedValue({ asin: SERIES, title: 'The Glass Orchard', bookCount: books.length, books, hasMore: false, page: 1 });
}

/** ASINs passed to the request creator, per user */
function requested(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [userId, b] of createRequestForUser.mock.calls) (out[userId] ||= []).push(b.asin);
  return out;
}

async function run() {
  const { processWatchedLists } = await import('@/lib/services/watched-lists.service');
  const promise = processWatchedLists();
  await vi.runAllTimersAsync();
  return promise;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  prismaMock.watchedAuthor.findMany.mockResolvedValue([]);
  prismaMock.watchedSeries.update.mockResolvedValue({});
  prismaMock.plexLibrary.findMany.mockResolvedValue([]);
  prismaMock.request.findMany.mockResolvedValue([]);
  getSiblingAsins.mockResolvedValue(new Map());
  createRequestForUser.mockResolvedValue({ success: true, request: {} });
  series(BOOKS);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('watched series, one edition per book', () => {
  it('Auto: requests the edition of the narrator with the most books', async () => {
    prismaMock.watchedSeries.findMany.mockResolvedValue([watch()]);

    const stats = await run();

    expect(requested()).toEqual({ u1: ['B1ADA', 'B2ADA', 'B3ADA'] });
    expect(stats.skippedOtherEditions).toBe(1);
  });

  it('all editions (every watch made before the setting): requests every edition, looks up no requests', async () => {
    prismaMock.watchedSeries.findMany.mockResolvedValue([watch({ oneEditionPerBook: false })]);

    const stats = await run();

    expect(requested()).toEqual({ u1: ['B1ADA', 'B1ROOK', 'B2ADA', 'B3ADA'] });
    expect(stats.skippedOtherEditions).toBe(0);
    expect(prismaMock.request.findMany).not.toHaveBeenCalled();
  });

  it('a chosen narrator: their edition where they recorded the book, the other books as they are', async () => {
    prismaMock.watchedSeries.findMany.mockResolvedValue([watch({ preferredNarrator: ROOK })]);

    await run();

    expect(requested()).toEqual({ u1: ['B1ROOK', 'B2ADA', 'B3ADA'] });
  });

  it('a book in the library in another edition gets no second edition, whatever the narrator choice', async () => {
    prismaMock.watchedSeries.findMany.mockResolvedValue([watch({ preferredNarrator: ADA })]);
    prismaMock.plexLibrary.findMany.mockImplementation(async (args: { where: { asin: { in: string[] } } }) =>
      args.where.asin.in.filter((a) => a === 'B1ROOK').map((asin) => ({ asin })));

    const stats = await run();

    expect(requested()).toEqual({ u1: ['B2ADA', 'B3ADA'] });
    expect(stats.skippedOwned).toBe(1);
  });

  it('a requested edition holds its book: only that edition goes to the request creator', async () => {
    prismaMock.watchedSeries.findMany.mockResolvedValue([watch()]);
    prismaMock.request.findMany.mockResolvedValue([{ audiobook: { audibleAsin: 'B1ROOK' } }]);
    createRequestForUser.mockImplementation(async (_u: string, b: Book) =>
      b.asin === 'B1ROOK' ? { success: false, reason: 'duplicate' } : { success: true, request: {} });

    const stats = await run();

    expect(requested()).toEqual({ u1: ['B1ROOK', 'B2ADA', 'B3ADA'] });
    expect(stats.skippedExisting).toBe(1);
    // This user's requests in any status; another user's only while they hold the book
    expect(prismaMock.request.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        deletedAt: null,
        OR: [{ userId: 'u1' }, { status: { notIn: ['failed', 'warn', 'cancelled', 'denied'] } }],
      }),
    }));
  });

  it('a request for a works sibling of an edition holds that edition', async () => {
    prismaMock.watchedSeries.findMany.mockResolvedValue([watch()]);
    getSiblingAsins.mockImplementation(async (asins: string[]) =>
      new Map(asins.includes('B1ROOK') ? [['B1ROOK', ['B1ROOKOLD']]] : []));
    prismaMock.request.findMany.mockImplementation(async (args: { where: { audiobook: { audibleAsin: { in: string[] } } } }) =>
      args.where.audiobook.audibleAsin.in.includes('B1ROOKOLD') ? [{ audiobook: { audibleAsin: 'B1ROOKOLD' } }] : []);

    await run();

    expect(requested()).toEqual({ u1: ['B1ROOK', 'B2ADA', 'B3ADA'] });
  });

  it('new releases only: a new narration of an older book is not new; a new book is', async () => {
    series([
      book('B1ADA', '1', ADA, '2015-03-01'), book('B1ROOK', '1', ROOK, '2026-11-03'),
      book('B2ADA', '2', ADA, '2016-05-01'), book('B3ADA', '3', ADA, '2026-11-10'),
    ]);
    prismaMock.watchedSeries.findMany.mockResolvedValue([watch({ newReleasesSince: CUTOFF, preferredNarrator: ROOK })]);

    const stats = await run();

    expect(requested()).toEqual({ u1: ['B3ADA'] });
    expect(stats.skippedBeforeCutoff).toBe(2);
  });

  it('two watchers of one series: one scrape, each watch picks its own edition', async () => {
    prismaMock.watchedSeries.findMany.mockResolvedValue([
      watch(),
      watch({ id: 'ws-2', userId: 'u2', preferredNarrator: ROOK, user: { id: 'u2', plexUsername: 'u2' } }),
    ]);

    await run();

    expect(scrapeSeriesPage).toHaveBeenCalledTimes(1);
    expect(requested()).toEqual({ u1: ['B1ADA', 'B2ADA', 'B3ADA'], u2: ['B1ROOK', 'B2ADA', 'B3ADA'] });
  });
});
