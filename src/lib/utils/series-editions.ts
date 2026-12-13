/**
 * Component: Series Editions (one edition per book)
 * Documentation: documentation/features/watched-lists.md
 *
 * Pure rules for a series watch set to "One edition per book" (client-safe: the watch dialog
 * uses them for its narrator list). Books are grouped by series position; each position gets one
 * edition, ranked:
 *   1. an edition the user holds (owned, then requested): a held book never gets a second edition
 *   2. the chosen narrator (same narrators, then any shared name) or production
 *   3. the narrator or production the user already holds in this series (most positions)
 *   4. a standard edition over a dramatized / full-cast production
 *   5. the narrator or production with the most positions in the series
 *   6. the longer recording (unabridged over abridged), 7. the caller's score, 8. list order
 * Dramatized and full-cast productions (editionProduction) recast every book, so they are matched
 * as one production ("Dramatized Adaptation", "Full Cast"), never by their actor lists.
 * Parts of one production at one position ("Part 1 of 2", "Part 2 of 2") are all kept.
 * A box set ("1-3") is dropped when every book it covers is listed on its own.
 * Books without a known position are left as they are.
 */

import { normalizePosition } from './series-volume';

export interface EditionBook {
  asin: string;
  title: string;
  narrator?: string;
  seriesPart?: string;
  durationMinutes?: number;
  /** Audible publisher ("Graphic Audio LLC"), when known */
  publisherName?: string;
}

/** A multi-cast production matched as one edition across a series, whatever its cast */
export type EditionProduction = 'Dramatized Adaptation' | 'Full Cast';
export const EDITION_PRODUCTIONS: readonly EditionProduction[] = ['Dramatized Adaptation', 'Full Cast'];

export type HeldEdition = 'owned' | 'requested';

export interface EditionOptions<T> {
  /** A narrator string as Audible lists it; null/empty = Auto */
  preferredNarrator?: string | null;
  /** Editions the user already holds, by ASIN */
  held?: ReadonlyMap<string, HeldEdition>;
  /** Last tie-break (higher wins), e.g. metadataScore */
  score?: (book: T) => number;
}

export interface EditionSlot<T> {
  /** Normalized series position; undefined = no known position (a slot of one book) */
  position?: string;
  editions: T[];
}

export interface EditionPick<T> {
  slot: EditionSlot<T>;
  /** The picked edition, then any other parts of the same production */
  books: T[];
}

export interface OneEditionResult<T> {
  picks: EditionPick<T>[];
  /** Other editions and covered box sets: not requested */
  skipped: T[];
}

const NARRATOR_SPLIT_RE = /\s*(?:,|;|&|\band\b)\s*/i;
const RANGE_RE = /^\D*?(\d+)\s*[-–—]\s*(\d+)\D*$/;
const PART_RE = /(?:\bpart\s*(\d+)|[([,:\-–—]\s*(\d+)\s+of\s+\d+\s*[)\]])/i;
const MAX_RANGE = 100;
const DRAMATIZED_TITLE_RE = /[([]\s*(?:dramati[sz]ed(?:\s+adaptation)?|audio\s+drama)\s*[)\]]/i;
const GRAPHIC_AUDIO_RE = /graphic\s*audio/i;
const FULL_CAST_TITLE_RE = /[([]\s*full[-\s]*cast\b[^)\]]*[)\]]/i;
const FULL_CAST_NARRATOR_RE = /\b(?:full|ensemble)[-\s]+cast\b/i;

/**
 * "Dramatized Adaptation" (title marker or GraphicAudio publisher), "Full Cast" (title marker, or a
 * "Full Cast" / "Ensemble Cast" narrator), else null: a standard edition, matched by its narrators.
 * Narrator count alone is no signal: anthologies and multi-POV editions also list many narrators.
 */
export function editionProduction(book: Pick<EditionBook, 'title' | 'narrator' | 'publisherName'>): EditionProduction | null {
  if (DRAMATIZED_TITLE_RE.test(book.title ?? '') || GRAPHIC_AUDIO_RE.test(book.publisherName ?? '')) return 'Dramatized Adaptation';
  if (FULL_CAST_TITLE_RE.test(book.title ?? '') || FULL_CAST_NARRATOR_RE.test(book.narrator ?? '')) return 'Full Cast';
  return null;
}

/** The production a stored preference names ("dramatized adaptation" -> "Dramatized Adaptation"), else null */
export function preferredProduction(preferred?: string | null): EditionProduction | null {
  const wanted = (preferred ?? '').trim().toLowerCase();
  return EDITION_PRODUCTIONS.find((p) => p.toLowerCase() === wanted) ?? null;
}

/** What a book is matched by: its production, else its narrator names */
function identityNames(book: EditionBook): string[] {
  const production = editionProduction(book);
  return production ? [`#${production}`] : narratorNames(book.narrator);
}

/** Lowercased, sorted, unique narrator names ("Kate Reading, Michael Kramer" -> 2 names) */
export function narratorNames(narrator?: string | null): string[] {
  const names = (narrator ?? '')
    .toLowerCase()
    .split(NARRATOR_SPLIT_RE)
    .map((name) => name.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return [...new Set(names)].sort();
}

/** 2 = the same narrators, 1 = a name in common, 0 = none (or either unknown) */
export function narratorMatch(a: string[], b: string[]): 0 | 1 | 2 {
  if (a.length === 0 || b.length === 0) return 0;
  if (a.length === b.length && a.every((name, i) => name === b[i])) return 2;
  return a.some((name) => b.includes(name)) ? 1 : 0;
}

/** A range position ("1-3", "Books 1-3") whose every whole number is a listed position */
function isCoveredBoxSet(seriesPart: string | undefined, positions: ReadonlySet<string>): boolean {
  const match = (seriesPart ?? '').trim().match(RANGE_RE);
  if (!match) return false;
  const lo = Number(match[1]);
  const hi = Number(match[2]);
  if (!(lo < hi) || hi - lo > MAX_RANGE) return false;
  for (let n = lo; n <= hi; n++) {
    if (!positions.has(String(n))) return false;
  }
  return true;
}

/** Books grouped by series position (first-appearance order), and the box sets left out */
export function seriesSlots<T extends EditionBook>(books: T[]): { slots: EditionSlot<T>[]; boxSets: T[] } {
  const positions = new Set(books.map((b) => normalizePosition(b.seriesPart)).filter((p): p is string => !!p));
  const slots: EditionSlot<T>[] = [];
  const byPosition = new Map<string, EditionSlot<T>>();
  const boxSets: T[] = [];

  for (const book of books) {
    const position = normalizePosition(book.seriesPart);
    if (position) {
      let slot = byPosition.get(position);
      if (!slot) {
        slot = { position, editions: [] };
        byPosition.set(position, slot);
        slots.push(slot);
      }
      slot.editions.push(book);
    } else if (isCoveredBoxSet(book.seriesPart, positions)) {
      boxSets.push(book);
    } else {
      slots.push({ editions: [book] });
    }
  }
  return { slots, boxSets };
}

/** Names -> number of positions with an edition read by that name */
function positionsByName<T extends EditionBook>(slots: EditionSlot<T>[], include: (book: T) => boolean): Map<string, number> {
  const counts = new Map<string, number>();
  for (const slot of slots) {
    const names = new Set(slot.editions.filter(include).flatMap(identityNames));
    names.forEach((name) => counts.set(name, (counts.get(name) ?? 0) + 1));
  }
  return counts;
}

function compareRanks(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function partNumber(title: string): string | undefined {
  const match = title.match(PART_RE);
  return match?.[1] ?? match?.[2];
}

/** One edition per series position (see the header for the ranking) */
export function oneEditionPerBook<T extends EditionBook>(books: T[], options: EditionOptions<T> = {}): OneEditionResult<T> {
  const { slots, boxSets } = seriesSlots(books);
  const held = options.held ?? new Map<string, HeldEdition>();
  const preferredAs = preferredProduction(options.preferredNarrator);
  const preferred = preferredAs ? [] : narratorNames(options.preferredNarrator);
  const reads = positionsByName(slots, () => true);
  const heldReads = positionsByName(slots, (b) => held.has(b.asin));
  const mostPositions = (names: string[], counts: Map<string, number>) =>
    names.reduce((max, name) => Math.max(max, counts.get(name) ?? 0), 0);

  const rank = (book: T): number[] => {
    const production = editionProduction(book);
    const names = identityNames(book);
    const heldAs = held.get(book.asin);
    return [
      heldAs === 'owned' ? 2 : heldAs === 'requested' ? 1 : 0,
      // A production preference: that production, then the other multi-cast one. A narrator preference
      // (also a cast list saved before productions were offered) matches the listed names
      preferredAs ? (production === preferredAs ? 2 : production ? 1 : 0) : narratorMatch(narratorNames(book.narrator), preferred),
      mostPositions(names, heldReads),
      production ? 0 : 1,
      mostPositions(names, reads),
      book.durationMinutes ?? -1,
      options.score?.(book) ?? 0,
    ];
  };

  const picks: EditionPick<T>[] = [];
  const skipped: T[] = [...boxSets];

  for (const slot of slots) {
    let best = slot.editions[0];
    let bestRank = rank(best);
    for (const book of slot.editions.slice(1)) {
      const bookRank = rank(book);
      if (compareRanks(bookRank, bestRank) > 0) {
        best = book;
        bestRank = bookRank;
      }
    }

    // Other parts of the picked production: the same dramatized / full-cast production (the cast may
    // change between parts), else the same narrators, or a shared name for multi-narrator editions
    const picked = [best];
    const bestNames = narratorNames(best.narrator);
    const bestProduction = editionProduction(best);
    const bestPart = partNumber(best.title);
    if (bestPart) {
      const parts = new Set([bestPart]);
      for (const book of slot.editions) {
        const part = partNumber(book.title);
        if (book === best || !part || parts.has(part)) continue;
        const bookProduction = editionProduction(book);
        if (bestProduction || bookProduction) {
          if (bookProduction === bestProduction) {
            picked.push(book);
            parts.add(part);
          }
          continue;
        }
        const bookNames = narratorNames(book.narrator);
        const match = narratorMatch(bookNames, bestNames);
        if (match === 2 || (match === 1 && (bestNames.length > 1 || bookNames.length > 1))) {
          picked.push(book);
          parts.add(part);
        }
      }
    }

    picks.push({ slot, books: picked });
    skipped.push(...slot.editions.filter((book) => !picked.includes(book)));
  }

  return { picks, skipped };
}

/**
 * Narrators to offer for a series: those reading a position that has more than one edition,
 * most positions first, as Audible lists them; a dramatized / full-cast production is one choice
 * ("Dramatized Adaptation", "Full Cast"), not one per cast list. [] when no position has a choice.
 */
export function narratorChoices<T extends EditionBook>(books: T[]): string[] {
  const { slots } = seriesSlots(books);
  const offered = new Map<string, { label: string; inChoice: boolean; positions: number }>();

  for (const slot of slots) {
    const hasChoice = slot.editions.length > 1;
    const seen = new Set<string>();
    for (const book of slot.editions) {
      const production = editionProduction(book);
      const key = identityNames(book).join('|');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const entry = offered.get(key) ?? { label: production ?? book.narrator!.trim(), inChoice: false, positions: 0 };
      entry.positions++;
      entry.inChoice ||= hasChoice;
      offered.set(key, entry);
    }
  }

  return [...offered.values()]
    .filter((entry) => entry.inChoice)
    .sort((a, b) => b.positions - a.positions || a.label.localeCompare(b.label))
    .map((entry) => entry.label);
}

/** Whether a series lists more than one edition of a book (or a box set of listed books) */
export function hasEditionChoice<T extends EditionBook>(books: T[]): boolean {
  const { slots, boxSets } = seriesSlots(books);
  return boxSets.length > 0 || slots.some((slot) => slot.editions.length > 1);
}
