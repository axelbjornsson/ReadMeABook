/**
 * Component: Series Editions Tests (one edition per book)
 * Documentation: documentation/features/watched-lists.md
 */

import { describe, expect, it } from 'vitest';
import {
  hasEditionChoice,
  narratorChoices,
  narratorMatch,
  narratorNames,
  oneEditionPerBook,
  seriesSlots,
  type EditionBook,
  type HeldEdition,
} from '@/lib/utils/series-editions';

const ADA = 'Ada Vale';
const ROOK = 'Rook Hale';
const CAST = 'Ada Vale, Rook Hale, Mina Sorrel';

const book = (asin: string, seriesPart: string | undefined, narrator: string, extra: Partial<EditionBook> = {}): EditionBook => ({
  asin, title: `The Glass Orchard ${seriesPart ?? ''}`.trim(), narrator, seriesPart, durationMinutes: 600, ...extra,
});

const picked = (books: EditionBook[], options: Parameters<typeof oneEditionPerBook>[1] = {}) =>
  oneEditionPerBook(books, options).picks.flatMap((pick) => pick.books.map((b) => b.asin));

const held = (entries: Array<[string, HeldEdition]>) => new Map(entries);

// Ada reads books 1-3; Rook re-recorded book 1 and 2
const SERIES = [
  book('B1ADA', '1', ADA), book('B1ROOK', '1', ROOK),
  book('B2ADA', '2', ADA), book('B2ROOK', '2', ROOK),
  book('B3ADA', '3', ADA),
];

describe('narratorNames / narratorMatch', () => {
  it('splits on commas, ampersands and "and", lowercased and sorted', () => {
    expect(narratorNames('Rook Hale, Ada  Vale')).toEqual(['ada vale', 'rook hale']);
    expect(narratorNames('Rook Hale & Ada Vale')).toEqual(['ada vale', 'rook hale']);
    expect(narratorNames('Rook Hale and Ada Vale')).toEqual(['ada vale', 'rook hale']);
    expect(narratorNames('Sandy Andrews')).toEqual(['sandy andrews']);
    expect(narratorNames(undefined)).toEqual([]);
  });

  it('2 for the same narrators, 1 for a name in common, 0 otherwise', () => {
    expect(narratorMatch(narratorNames(CAST), narratorNames('Mina Sorrel, Rook Hale, Ada Vale'))).toBe(2);
    expect(narratorMatch(narratorNames(CAST), narratorNames(ADA))).toBe(1);
    expect(narratorMatch(narratorNames(ROOK), narratorNames(ADA))).toBe(0);
    expect(narratorMatch([], narratorNames(ADA))).toBe(0);
  });
});

describe('seriesSlots', () => {
  it('groups editions by normalized position, in first-appearance order', () => {
    const { slots } = seriesSlots([book('A', '2', ADA), book('B', 'Book 1', ADA), book('C', '1.0', ROOK), book('D', '2', ROOK)]);
    expect(slots.map((s) => [s.position, s.editions.map((b) => b.asin)])).toEqual([['2', ['A', 'D']], ['1', ['B', 'C']]]);
  });

  it('keeps a book without a known position in a slot of its own', () => {
    const { slots } = seriesSlots([book('A', undefined, ADA), book('B', undefined, ROOK), book('C', 'Prequel', ADA)]);
    expect(slots.map((s) => s.editions.map((b) => b.asin))).toEqual([['A'], ['B'], ['C']]);
  });

  it('drops a box set only when every book it covers is listed on its own', () => {
    const covered = seriesSlots([book('BOX', '1-3', ADA), ...SERIES]);
    expect(covered.boxSets.map((b) => b.asin)).toEqual(['BOX']);

    const missingThree = seriesSlots([book('BOX', 'Books 1-3', ADA), book('B1', '1', ADA), book('B2', '2', ADA)]);
    expect(missingThree.boxSets).toEqual([]);
    expect(missingThree.slots.map((s) => s.editions[0].asin)).toContain('BOX');
  });
});

describe('oneEditionPerBook', () => {
  it('Auto: the narrator with the most books wins each book', () => {
    const result = oneEditionPerBook(SERIES);
    expect(result.picks.flatMap((p) => p.books.map((b) => b.asin))).toEqual(['B1ADA', 'B2ADA', 'B3ADA']);
    expect(result.skipped.map((b) => b.asin)).toEqual(['B1ROOK', 'B2ROOK']);
  });

  it('a chosen narrator wins where they recorded the book; other books fall back', () => {
    expect(picked(SERIES, { preferredNarrator: ROOK })).toEqual(['B1ROOK', 'B2ROOK', 'B3ADA']);
  });

  it('a full-cast narrator choice matches the same cast in any order before a shared name', () => {
    const books = [book('SOLO', '1', ADA), book('CAST', '1', 'Mina Sorrel, Ada Vale, Rook Hale')];
    expect(picked(books, { preferredNarrator: CAST })).toEqual(['CAST']);
  });

  it('an owned edition wins its book, even over the chosen narrator', () => {
    expect(picked(SERIES, { preferredNarrator: ROOK, held: held([['B1ADA', 'owned']]) })).toEqual(['B1ADA', 'B2ROOK', 'B3ADA']);
  });

  it('a requested edition wins its book; an owned one beats a requested one', () => {
    expect(picked(SERIES, { held: held([['B1ROOK', 'requested']]) })[0]).toBe('B1ROOK');
    expect(picked(SERIES, { held: held([['B1ROOK', 'requested'], ['B1ADA', 'owned']]) })[0]).toBe('B1ADA');
  });

  it('Auto prefers the narrator already held in the series over the most books', () => {
    // Rook's book 2 is owned: book 1 follows Rook although Ada reads more books
    expect(picked(SERIES, { held: held([['B2ROOK', 'owned']]) })).toEqual(['B1ROOK', 'B2ROOK', 'B3ADA']);
  });

  it('same narrator: the longer recording (unabridged) wins, then the score', () => {
    const abridged = [book('ABR', '1', ADA, { durationMinutes: 180 }), book('UNA', '1', ADA, { durationMinutes: 600 })];
    expect(picked(abridged)).toEqual(['UNA']);

    const twins = [book('PLAIN', '1', ADA), book('RICH', '1', ADA)];
    expect(picked(twins, { score: (b) => (b.asin === 'RICH' ? 5 : 1) })).toEqual(['RICH']);
    expect(picked(twins)).toEqual(['PLAIN']);
  });

  it('keeps every part of the picked production at one position', () => {
    const books = [
      book('SOLO', '1', ADA, { title: 'The Glass Orchard' }),
      book('P1', '1', CAST, { title: 'The Glass Orchard (Part 1 of 2) (Dramatized Adaptation)' }),
      book('P2', '1', CAST, { title: 'The Glass Orchard (Part 2 of 2) (Dramatized Adaptation)' }),
    ];
    expect(picked(books, { preferredNarrator: CAST })).toEqual(['P1', 'P2']);
    expect(picked(books, { preferredNarrator: ADA })).toEqual(['SOLO']);
  });

  it('keeps (1 of 3)/(2 of 3)/(3 of 3) dramatized parts together even when cast lists vary slightly', () => {
    const books = [
      book('SOLO', '5', ADA, { title: 'Dark Age', durationMinutes: 2038 }),
      book('P1', '5', 'Full Cast, Stewart Crank, Jenna Sharpe, Rayner Gabriel', { title: 'Dark Age (1 of 3) [Dramatized Adaptation]', durationMinutes: 684 }),
      book('P2', '5', 'Full Cast, Jenna Sharpe, Stewart Crank, Robb Moreira', { title: 'Dark Age (2 of 3) [Dramatized Adaptation]', durationMinutes: 665 }),
      book('P3', '5', 'Full Cast, Stewart Crank, Jenna Sharpe, Danny Montooth', { title: 'Dark Age (3 of 3) [Dramatized Adaptation]', durationMinutes: 661 }),
    ];
    expect(picked(books, { preferredNarrator: 'Full Cast' })).toEqual(['P1', 'P2', 'P3']);
    expect(picked(books, { preferredNarrator: ADA })).toEqual(['SOLO']);
  });

  it('does not treat "Book 1 of 3" in a title as a split-part production', () => {
    const books = [
      book('E1', '1', 'Full Cast, Ada Vale', { title: 'Saga: Book 1 of 3', durationMinutes: 600 }),
      book('E2', '1', 'Full Cast, Ada Vale', { title: 'Saga: Book 2 of 3', durationMinutes: 550 }),
    ];
    expect(picked(books)).toEqual(['E1']);
  });

  it('skips a covered box set and leaves unpositioned books as they are', () => {
    const result = oneEditionPerBook([book('BOX', '1-3', ADA), ...SERIES, book('NOPOS', undefined, ROOK)]);
    expect(result.picks.flatMap((p) => p.books.map((b) => b.asin))).toEqual(['B1ADA', 'B2ADA', 'B3ADA', 'NOPOS']);
    expect(result.skipped.map((b) => b.asin)).toEqual(['BOX', 'B1ROOK', 'B2ROOK']);
  });

  it('a book with one edition is always picked', () => {
    expect(picked([book('ONLY', '1', ROOK)], { preferredNarrator: ADA })).toEqual(['ONLY']);
  });
});

describe('narratorChoices / hasEditionChoice', () => {
  it('lists narrators of books with more than one edition, most books first, as Audible lists them', () => {
    expect(narratorChoices([...SERIES, book('B4MINA', '4', 'Mina Sorrel')])).toEqual([ADA, ROOK]);
  });

  it('is empty, and there is no choice, when every book has one edition', () => {
    const single = [book('B1', '1', ADA), book('B2', '2', ROOK)];
    expect(narratorChoices(single)).toEqual([]);
    expect(hasEditionChoice(single)).toBe(false);
  });

  it('a covered box set is a choice too', () => {
    expect(hasEditionChoice([book('BOX', '1-2', ADA), book('B1', '1', ADA), book('B2', '2', ADA)])).toBe(true);
    expect(hasEditionChoice(SERIES)).toBe(true);
  });
});
