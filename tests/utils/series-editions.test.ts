/**
 * Component: Series Editions Tests (one edition per book)
 * Documentation: documentation/features/watched-lists.md
 */

import { describe, expect, it } from 'vitest';
import {
  editionProduction,
  hasEditionChoice,
  narratorChoices,
  narratorMatch,
  narratorNames,
  oneEditionPerBook,
  preferredProduction,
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

// Real-shaped ACOTAR: Elizabeth Evans standard editions, GraphicAudio recasts every book and part
const GA = (asin: string, part: string, title: string, cast: string, extra: Partial<EditionBook> = {}) =>
  book(asin, part, cast, { title, ...extra });
const ACOTAR = [
  book('A1EE', '1', 'Elizabeth Evans', { title: 'A Court of Thorns and Roses' }),
  GA('A1GA1', '1', 'A Court of Thorns and Roses (Part 1 of 2) (Dramatized Adaptation)', 'Bradley Foster Smith, Amanda Forstrom, Colleen Delany, Nora Achrati'),
  GA('A1GA2', '1', 'A Court of Thorns and Roses (Part 2 of 2) (Dramatized Adaptation)', 'Amanda Forstrom, Melody Muze, Jeff Gurner, Alejandro Ruiz'),
  book('A2EE', '2', 'Elizabeth Evans', { title: 'A Court of Mist and Fury' }),
  GA('A2GA1', '2', 'A Court of Mist and Fury (Part 1 of 2) (Dramatized Adaptation)', 'Melody Muze, Colleen Delany, Rich Lawrence, Thomas Penny'),
  GA('A2GA2', '2', 'A Court of Mist and Fury (Part 2 of 2) (Dramatized Adaptation)', 'Colleen Delany, Neil Hellegers, Mark Sanderlin'),
  book('A3EE', '3', 'Elizabeth Evans', { title: 'A Court of Wings and Ruin' }),
  GA('A3GA1', '3', 'A Court of Wings and Ruin (1 of 3) [Dramatized Adaptation]', 'Ken Jackson, Tamara Fernandez, Rodney Lizcano'),
  GA('A3GA2', '3', 'A Court of Wings and Ruin (2 of 3) [Dramatized Adaptation]', 'Scott McCormick, Sarah Mollo-Christensen'),
  GA('A3GA3', '3', 'A Court of Wings and Ruin (3 of 3) [Dramatized Adaptation]', 'Bryan Vance, Jenna Sharpe, Kevin Collins'),
];

describe('editionProduction', () => {
  it('classifies dramatized and full-cast productions by title, narrator and publisher', () => {
    expect(editionProduction({ title: 'Onyx Storm (Part 1 of 2) (Dramatized Adaptation)', narrator: 'Robb Moreira' })).toBe('Dramatized Adaptation');
    expect(editionProduction({ title: 'Red Rising [Dramatized Adaptation]' })).toBe('Dramatized Adaptation');
    expect(editionProduction({ title: 'Dune (Audio Drama)' })).toBe('Dramatized Adaptation');
    expect(editionProduction({ title: 'Iron Gold', narrator: 'Ken Jackson, Jenna Sharpe', publisherName: 'Graphic Audio LLC' })).toBe('Dramatized Adaptation');
    expect(editionProduction({ title: 'Golden Son', publisherName: 'GraphicAudio' })).toBe('Dramatized Adaptation');
    expect(editionProduction({ title: "Harry Potter and the Philosopher's Stone (Full-Cast Edition)", narrator: 'Hugh Laurie, Full Cast' })).toBe('Full Cast');
    expect(editionProduction({ title: 'Wing and Claw', narrator: 'Ensemble Cast' })).toBe('Full Cast');
  });

  it('leaves standard editions, multi-narrator ones included, to their narrators', () => {
    expect(editionProduction({ title: 'Dune', narrator: 'Scott Brick, Orlagh Cassidy, Euan Morton, Simon Vance' })).toBeNull();
    expect(editionProduction({ title: 'A Court of Thorns and Roses', narrator: 'Jennifer Ikeda', publisherName: 'Recorded Books' })).toBeNull();
    expect(editionProduction({ title: 'Casting Shadows' })).toBeNull();
  });

  it('reads a stored production preference, case-insensitively', () => {
    expect(preferredProduction('dramatized adaptation')).toBe('Dramatized Adaptation');
    expect(preferredProduction('Full Cast')).toBe('Full Cast');
    expect(preferredProduction('Elizabeth Evans')).toBeNull();
    expect(preferredProduction(null)).toBeNull();
  });
});

describe('dramatized productions across a series', () => {
  it('offers one "Dramatized Adaptation" choice instead of every cast list', () => {
    expect(narratorChoices(ACOTAR)).toEqual(['Dramatized Adaptation', 'Elizabeth Evans']);
  });

  it('"Dramatized Adaptation" picks every book of the production, all parts, whatever the cast', () => {
    expect(picked(ACOTAR, { preferredNarrator: 'Dramatized Adaptation' }))
      .toEqual(['A1GA1', 'A1GA2', 'A2GA1', 'A2GA2', 'A3GA1', 'A3GA2', 'A3GA3']);
  });

  it('Auto prefers the standard edition when nothing is held', () => {
    expect(picked(ACOTAR)).toEqual(['A1EE', 'A2EE', 'A3EE']);
  });

  it('Auto follows a held dramatized book to the rest of the series', () => {
    expect(picked(ACOTAR, { held: held([['A1GA1', 'owned'], ['A1GA2', 'owned']]) }))
      .toEqual(['A1GA1', 'A1GA2', 'A2GA1', 'A2GA2', 'A3GA1', 'A3GA2', 'A3GA3']);
  });

  it('a narrator choice still picks that narrator', () => {
    expect(picked(ACOTAR, { preferredNarrator: 'Elizabeth Evans' })).toEqual(['A1EE', 'A2EE', 'A3EE']);
  });

  it('keeps parts with no shared actor together (Onyx Storm)', () => {
    const books = [
      book('OSSTD', '3', 'Rebecca Soler', { title: 'Onyx Storm', durationMinutes: 1500 }),
      GA('OSGA1', '3', 'Onyx Storm (Part 1 of 2) (Dramatized Adaptation)', "Robb Moreira, Torian Brackett, k'Lai Rivera"),
      GA('OSGA2', '3', 'Onyx Storm (Part 2 of 2) (Dramatized Adaptation)', 'Megan Poppy, Laura C. Harris, Su Ling Chan'),
    ];
    expect(picked(books, { preferredNarrator: 'Dramatized Adaptation' })).toEqual(['OSGA1', 'OSGA2']);
  });

  it('detects a GraphicAudio edition by publisher alone', () => {
    const books = [
      book('RR1TGR', '1', 'Tim Gerard Reynolds', { title: 'Red Rising' }),
      book('RR1GA', '1', 'Ken Jackson, Jenna Sharpe, Bryan Vance', { title: 'Red Rising', publisherName: 'Graphic Audio LLC' }),
    ];
    expect(narratorChoices(books)).toEqual(['Dramatized Adaptation', 'Tim Gerard Reynolds']);
    expect(picked(books)).toEqual(['RR1TGR']);
    expect(picked(books, { preferredNarrator: 'Dramatized Adaptation' })).toEqual(['RR1GA']);
  });
});
