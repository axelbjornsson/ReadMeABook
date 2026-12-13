/**
 * Component: Watched Series Editions (one edition per book)
 * Documentation: documentation/features/watched-lists.md
 *
 * A series watch set to one edition per book requests one edition of each book
 * (series-editions.ts). An edition the user already holds wins its book: owned (library, works
 * siblings, editions dedup merged into the card) or requested (any request of this user's, a
 * cancelled one too; another user's request that isn't failed, cancelled or denied).
 * New releases only: a book with an edition released before the cutoff isn't new, so a new
 * narration of an old book is not requested.
 */

import { prisma } from '@/lib/db';
import type { AudibleAudiobook } from '@/lib/integrations/audible.service';
import { getSiblingAsins } from '@/lib/services/works.service';
import { booksForWatch } from '@/lib/services/watched-lists-releases';
import { isCardOwned, withEditionAsins, type CardEditions } from '@/lib/utils/collapsed-card-editions';
import { metadataScore } from '@/lib/utils/deduplicate-audiobooks';
import { oneEditionPerBook, type HeldEdition } from '@/lib/utils/series-editions';
import { toReleaseDay } from '@/lib/utils/release-date';
import { newReleaseFloorDay } from '@/lib/utils/watch-mode';
import type { RMABLogger } from '@/lib/utils/logger';

/** Another user's request in these statuses doesn't hold the book */
const NOT_HOLDING_STATUSES = ['failed', 'warn', 'cancelled', 'denied'];

export interface SeriesWatch {
  newReleasesSince?: Date | null;
  oneEditionPerBook?: boolean | null;
  preferredNarrator?: string | null;
}

export interface SeriesWatchStats {
  skippedBeforeCutoff: number;
  skippedOtherEditions: number;
}

/**
 * Get the set of ASINs that are already in the library (direct match + sibling expansion).
 */
export async function getOwnedAsins(asins: string[]): Promise<Set<string>> {
  const owned = new Set<string>();

  // Direct library lookup
  const libraryItems = await prisma.plexLibrary.findMany({
    where: { asin: { in: asins } },
    select: { asin: true },
  });
  for (const item of libraryItems) {
    if (item.asin) owned.add(item.asin);
  }

  // Sibling expansion via works table
  try {
    const siblingMap = await getSiblingAsins(asins);
    const allSiblings = new Set<string>();
    for (const siblings of siblingMap.values()) {
      for (const s of siblings) allSiblings.add(s);
    }

    if (allSiblings.size > 0) {
      const siblingLibrary = await prisma.plexLibrary.findMany({
        where: { asin: { in: [...allSiblings] } },
        select: { asin: true },
      });

      for (const item of siblingLibrary) {
        if (!item.asin) continue;
        // Mark the original ASIN as owned (not the sibling)
        for (const [originalAsin, siblings] of siblingMap) {
          if (siblings.includes(item.asin)) owned.add(originalAsin);
        }
      }
    }
  } catch {
    // Works table expansion is best-effort
  }

  return owned;
}

/** ASINs (of `asins`) with a request that holds the book for this user */
async function requestedAsins(userId: string, asins: string[]): Promise<Set<string>> {
  const rows = await prisma.request.findMany({
    where: {
      type: 'audiobook',
      deletedAt: null,
      audiobook: { audibleAsin: { in: asins } },
      OR: [{ userId }, { status: { notIn: NOT_HOLDING_STATUSES } }],
    },
    select: { audiobook: { select: { audibleAsin: true } } },
  });
  return new Set(rows.map((row) => row.audiobook?.audibleAsin).filter((asin): asin is string => !!asin));
}

/** Card ASIN -> how the user holds it: owned first, else requested (card, merged editions, works siblings) */
export async function heldEditions(books: AudibleAudiobook[], editions: CardEditions, userId: string): Promise<Map<string, HeldEdition>> {
  const cards = books.map((book) => book.asin);
  const lookup = withEditionAsins(cards, editions);
  const owned = await getOwnedAsins(lookup);
  const siblings = await getSiblingAsins(lookup).catch(() => new Map<string, string[]>());

  // Every ASIN that stands for a card -> the cards it stands for
  const cardsByAsin = new Map<string, string[]>();
  for (const card of cards) {
    for (const asin of [card, ...(editions.get(card) ?? [])]) {
      for (const standIn of [asin, ...(siblings.get(asin) ?? [])]) {
        cardsByAsin.set(standIn, [...(cardsByAsin.get(standIn) ?? []), card]);
      }
    }
  }
  const requested = await requestedAsins(userId, [...cardsByAsin.keys()]);

  const held = new Map<string, HeldEdition>();
  for (const card of cards) {
    if (isCardOwned(card, owned, editions)) held.set(card, 'owned');
  }
  for (const asin of requested) {
    for (const card of cardsByAsin.get(asin) ?? []) {
      if (!held.has(card)) held.set(card, 'requested');
    }
  }
  return held;
}

/**
 * The books a series watch requests from: every card (all editions), or one edition per book.
 * Either way the watch's release cutoff applies after (booksForWatch).
 */
export async function seriesBooksForWatch(
  books: AudibleAudiobook[],
  editions: CardEditions,
  userId: string,
  watch: SeriesWatch,
  label: string,
  stats: SeriesWatchStats,
  log: RMABLogger
): Promise<AudibleAudiobook[]> {
  if (!watch.oneEditionPerBook || books.length === 0) return booksForWatch(books, watch, label, stats, log);

  const held = await heldEditions(books, editions, userId);
  const { picks, skipped } = oneEditionPerBook(books, { preferredNarrator: watch.preferredNarrator, held, score: metadataScore });
  if (skipped.length > 0) {
    stats.skippedOtherEditions += skipped.length;
    log.info(`One edition per book for ${label}: skipped ${skipped.length} other editions or box sets`);
  }

  let kept = picks;
  const since = watch.newReleasesSince;
  if (since != null) {
    const floor = newReleaseFloorDay(since);
    const releasedBefore = (book: AudibleAudiobook) => {
      const day = toReleaseDay(book.releaseDate);
      return day !== null && day < floor;
    };
    kept = picks.filter((pick) => !pick.slot.editions.some(releasedBefore));
    const older = picks.length - kept.length;
    if (older > 0) {
      stats.skippedBeforeCutoff += older;
      log.info(`New releases only for ${label}: skipped ${older} books with an edition released before ${floor}`);
    }
  }

  return booksForWatch(kept.flatMap((pick) => pick.books), watch, label, stats, log);
}
