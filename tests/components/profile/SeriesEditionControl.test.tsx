/**
 * Component: Series Edition Control Tests (Profile watched series)
 * Documentation: documentation/features/watched-lists.md
 */

// @vitest-environment jsdom

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Plain holders: the config's mockReset clears vi.fn implementations per test
const state = vi.hoisted(() => ({
  saved: [] as unknown[][],
  detailAsins: [] as Array<string | null>,
  loading: false,
  fail: false,
}));

const book = (asin: string, seriesPart: string, narrator: string) => ({ asin, title: `The Glass Orchard, Book ${seriesPart}`, narrator, seriesPart });
const BOOKS = [book('B1ADA', '1', 'Ada Vale'), book('B1ROOK', '1', 'Rook Hale'), book('B2ADA', '2', 'Ada Vale')];

vi.mock('@/lib/hooks/useWatchedSeries', () => ({
  useUpdateWatchedSeries: () => ({
    setEditions: async (...args: unknown[]) => {
      if (state.fail) throw new Error('Could not save');
      state.saved.push(args);
    },
    isLoading: false,
  }),
}));
vi.mock('@/lib/hooks/useSeries', () => ({
  useSeriesDetail: (asin: string | null) => {
    state.detailAsins.push(asin);
    if (!asin || state.loading) return { series: undefined, isLoading: !!asin && state.loading };
    return { series: { books: BOOKS }, isLoading: false };
  },
}));

import { SeriesEditionControl } from '@/components/profile/SeriesEditionControl';

const renderControl = (props: Partial<React.ComponentProps<typeof SeriesEditionControl>> = {}) =>
  render(<SeriesEditionControl id="ws-1" seriesAsin="B0SERIES01" name="The Glass Orchard" oneEditionPerBook preferredNarrator={null} {...props} />);
const openDialog = () => fireEvent.click(screen.getByRole('button', { name: /Change which editions are requested/ }));
const save = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });

beforeEach(() => {
  state.saved = [];
  state.detailAsins = [];
  state.loading = false;
  state.fail = false;
});

describe('SeriesEditionControl', () => {
  it.each([
    [{ oneEditionPerBook: true, preferredNarrator: null }, 'One edition per book'],
    [{ oneEditionPerBook: true, preferredNarrator: 'Rook Hale' }, 'One edition per book, narrated by Rook Hale'],
    [{ oneEditionPerBook: true, preferredNarrator: 'Dramatized Adaptation' }, 'One edition per book, Dramatized Adaptation'],
    [{ oneEditionPerBook: false, preferredNarrator: null }, 'All editions'],
  ])('labels %o as "%s"', (props, label) => {
    renderControl(props);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('loads the series only once the dialog opens', () => {
    renderControl();
    expect(state.detailAsins.every((asin) => asin === null)).toBe(true);
    openDialog();
    expect(state.detailAsins.at(-1)).toBe('B0SERIES01');
  });

  it('picks a narrator from the series and saves it; Save waits for a change', async () => {
    renderControl();
    openDialog();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    const select = screen.getByRole('combobox', { name: 'Narrator or edition' });
    expect([...(select as HTMLSelectElement).options].map((o) => o.value)).toEqual(['', 'Ada Vale', 'Rook Hale']);
    fireEvent.change(select, { target: { value: 'Rook Hale' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

    await save();
    expect(state.saved).toEqual([['ws-1', { oneEditionPerBook: true, preferredNarrator: 'Rook Hale' }]]);
  });

  it('an all-editions watch switches to one edition per book', async () => {
    renderControl({ oneEditionPerBook: false });
    openDialog();
    expect(screen.getByRole('radio', { name: /All editions/ })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /One edition per book/ }));

    await save();
    expect(state.saved).toEqual([['ws-1', { oneEditionPerBook: true, preferredNarrator: null }]]);
  });

  it('keeps a saved narrator selectable while the series is loading', () => {
    state.loading = true;
    renderControl({ preferredNarrator: 'Rook Hale' });
    openDialog();

    const select = screen.getByRole('combobox', { name: 'Narrator or edition' });
    expect(select).toHaveValue('Rook Hale');
  });

  it('shows a failed save and keeps the dialog open', async () => {
    state.fail = true;
    renderControl();
    openDialog();
    fireEvent.click(screen.getByRole('radio', { name: /All editions/ }));

    await save();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save');
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });
});
