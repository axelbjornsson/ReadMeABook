/**
 * Component: Watch Button Tests (Entire catalog / New releases only choice)
 * Documentation: documentation/features/watched-lists.md
 */

// @vitest-environment jsdom

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Plain holders: the config's mockReset clears vi.fn implementations per test
const calls = vi.hoisted(() => ({ addAuthor: [] as unknown[][], addSeries: [] as unknown[][] }));

vi.mock('@/lib/hooks/useWatchedAuthors', () => ({
  useWatchedAuthors: () => ({ authors: [] }),
  useAddWatchedAuthor: () => ({ addAuthor: async (...args: unknown[]) => { calls.addAuthor.push(args); }, isLoading: false }),
  useDeleteWatchedAuthor: () => ({ deleteAuthor: async () => true, isLoading: false }),
}));
vi.mock('@/lib/hooks/useWatchedSeries', () => ({
  useWatchedSeries: () => ({ series: [] }),
  useAddWatchedSeries: () => ({ addSeries: async (...args: unknown[]) => { calls.addSeries.push(args); }, isLoading: false }),
  useDeleteWatchedSeries: () => ({ deleteSeries: async () => true, isLoading: false }),
}));

import { WatchAuthorButton, WatchSeriesButton } from '@/components/ui/WatchButton';

beforeEach(() => {
  calls.addAuthor = [];
  calls.addSeries = [];
});

describe('Watch confirm dialog', () => {
  it('preselects (and focuses) Entire catalog, and watches with it', async () => {
    render(<WatchAuthorButton authorAsin="B0AUTHOR01" authorName="Quillon Varrow" coverArtUrl="https://x/c.jpg" />);
    fireEvent.click(screen.getByRole('button', { name: 'Watch Author' }));

    const entire = screen.getByRole('radio', { name: /Entire catalog/ });
    expect(entire).toBeChecked();
    expect(entire).toHaveFocus();
    expect(screen.getByRole('radio', { name: /New releases only/ })).not.toBeChecked();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Watch' })); });
    expect(calls.addAuthor).toEqual([['B0AUTHOR01', 'Quillon Varrow', 'https://x/c.jpg', false]]);
  });

  it('watches new releases only when that option is picked', async () => {
    render(<WatchSeriesButton seriesAsin="B0SERIES01" seriesTitle="The Glass Orchard" />);
    fireEvent.click(screen.getByRole('button', { name: 'Watch Series' }));
    fireEvent.click(screen.getByRole('radio', { name: /New releases only/ }));

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Watch' })); });
    expect(calls.addSeries).toEqual([['B0SERIES01', 'The Glass Orchard', undefined, true, { oneEditionPerBook: true, preferredNarrator: null }]]);
  });

  it('shows both options as one named radio group with their descriptions', () => {
    render(<WatchSeriesButton seriesAsin="B0SERIES01" seriesTitle="The Glass Orchard" />);
    fireEvent.click(screen.getByRole('button', { name: 'Watch Series' }));

    const group = screen.getByRole('group', { name: 'What should be requested?' });
    const radios = screen.getAllByRole('radio');
    expect(group).toContainElement(radios[0]);
    expect(radios).toHaveLength(2);
    expect(radios[0].getAttribute('name')).toBe(radios[1].getAttribute('name'));
    expect(screen.getByText(/Request every book in "The Glass Orchard" that isn't in your library/)).toBeInTheDocument();
    expect(screen.getByText("Request only books released from today on. Older books aren't requested.")).toBeInTheDocument();
  });

  it('starts at Entire catalog again each time the dialog opens', () => {
    render(<WatchAuthorButton authorAsin="B0AUTHOR01" authorName="Quillon Varrow" />);
    fireEvent.click(screen.getByRole('button', { name: 'Watch Author' }));
    fireEvent.click(screen.getByRole('radio', { name: /New releases only/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: 'Watch Author' }));
    expect(screen.getByRole('radio', { name: /Entire catalog/ })).toBeChecked();
  });
});

describe('Watch confirm dialog: editions (series)', () => {
  const book = (asin: string, seriesPart: string, narrator: string) => ({ asin, title: `The Glass Orchard, Book ${seriesPart}`, narrator, seriesPart });
  // Ada reads books 1-3; Rook re-recorded books 1 and 2
  const BOOKS = [
    book('B1ADA', '1', 'Ada Vale'), book('B1ROOK', '1', 'Rook Hale'),
    book('B2ADA', '2', 'Ada Vale'), book('B2ROOK', '2', 'Rook Hale'), book('B3ADA', '3', 'Ada Vale'),
  ];
  const openDialog = (books: ReturnType<typeof book>[]) => {
    render(<WatchSeriesButton seriesAsin="B0SERIES01" seriesTitle="The Glass Orchard" books={books} />);
    fireEvent.click(screen.getByRole('button', { name: 'Watch Series' }));
  };
  const watch = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Watch' })); });

  it('shows no edition choice when every book has one edition, and still watches one edition per book', async () => {
    openDialog([book('B1ADA', '1', 'Ada Vale'), book('B2ADA', '2', 'Ada Vale')]);
    expect(screen.queryByRole('group', { name: 'Which editions?' })).not.toBeInTheDocument();

    await watch();
    expect(calls.addSeries[0][4]).toEqual({ oneEditionPerBook: true, preferredNarrator: null });
  });

  it('offers one edition per book first, with the narrators of the books that have a choice', async () => {
    openDialog(BOOKS);
    expect(screen.getByRole('group', { name: 'Which editions?' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /One edition per book/ })).toBeChecked();

    const select = screen.getByRole('combobox', { name: 'Narrator or edition' });
    expect([...(select as HTMLSelectElement).options].map((o) => o.value)).toEqual(['', 'Ada Vale', 'Rook Hale']);

    fireEvent.change(select, { target: { value: 'Rook Hale' } });
    await watch();
    expect(calls.addSeries[0][4]).toEqual({ oneEditionPerBook: true, preferredNarrator: 'Rook Hale' });
  });

  it('All editions hides the narrator and sends none', async () => {
    openDialog(BOOKS);
    fireEvent.change(screen.getByRole('combobox', { name: 'Narrator or edition' }), { target: { value: 'Rook Hale' } });
    fireEvent.click(screen.getByRole('radio', { name: /All editions/ }));
    expect(screen.queryByRole('combobox', { name: 'Narrator or edition' })).not.toBeInTheDocument();

    await watch();
    expect(calls.addSeries[0][4]).toEqual({ oneEditionPerBook: false, preferredNarrator: null });
  });

  it('starts at one edition per book, Auto, again each time the dialog opens', () => {
    openDialog(BOOKS);
    fireEvent.click(screen.getByRole('radio', { name: /All editions/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: 'Watch Series' }));
    expect(screen.getByRole('radio', { name: /One edition per book/ })).toBeChecked();
    expect(screen.getByRole('combobox', { name: 'Narrator or edition' })).toHaveValue('');
  });
});
