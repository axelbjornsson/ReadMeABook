/**
 * Component: Series Edition Control (Profile watched series)
 * Documentation: documentation/features/watched-lists.md
 *
 * Shows a series watch's editions ("One edition per book" [, narrator] / "All editions") with a
 * "Change" button that opens the editions dialog and saves it (PATCH). The narrator list comes
 * from the series' first page (useSeriesDetail), fetched only while the dialog is open.
 */

'use client';

import React, { useMemo, useState } from 'react';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { EditionChoice } from '@/components/ui/EditionChoice';
import { useSeriesDetail } from '@/lib/hooks/useSeries';
import { useUpdateWatchedSeries } from '@/lib/hooks/useWatchedSeries';
import { narratorChoices, preferredProduction } from '@/lib/utils/series-editions';
import type { WatchEditionFields } from '@/lib/utils/watch-mode';

interface SeriesEditionControlProps {
  id: string;
  seriesAsin: string;
  /** Series title */
  name: string;
  oneEditionPerBook: boolean;
  preferredNarrator: string | null;
}

export function editionLabel({ oneEditionPerBook, preferredNarrator }: WatchEditionFields): string {
  if (!oneEditionPerBook) return 'All editions';
  if (!preferredNarrator) return 'One edition per book';
  const production = preferredProduction(preferredNarrator);
  return production ? `One edition per book, ${production}` : `One edition per book, narrated by ${preferredNarrator}`;
}

export function SeriesEditionControl({ id, seriesAsin, name, oneEditionPerBook, preferredNarrator }: SeriesEditionControlProps) {
  const { setEditions, isLoading } = useUpdateWatchedSeries();
  const current: WatchEditionFields = { oneEditionPerBook, preferredNarrator: oneEditionPerBook ? preferredNarrator : null };
  const [isOpen, setIsOpen] = useState(false);
  const [selection, setSelection] = useState<WatchEditionFields>(current);
  const [error, setError] = useState<string | null>(null);
  const { series, isLoading: seriesLoading } = useSeriesDetail(isOpen ? seriesAsin : null);
  const books = series?.books;
  const narrators = useMemo(() => narratorChoices(books ?? []), [books]);

  const unchanged =
    selection.oneEditionPerBook === current.oneEditionPerBook && selection.preferredNarrator === current.preferredNarrator;

  const open = () => {
    setSelection(current);
    setError(null);
    setIsOpen(true);
  };

  const save = async () => {
    try {
      await setEditions(id, selection);
      setIsOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 mt-1">
        <span className="text-xs text-gray-500 dark:text-gray-400">{editionLabel(current)}</span>
        <button
          type="button"
          onClick={open}
          aria-label={`Change which editions are requested for ${name}`}
          className="px-2 py-0.5 text-xs font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300 rounded-md border border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors"
        >
          Change
        </button>
      </div>
      <ConfirmModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        onConfirm={save}
        title={`Editions for "${name}"`}
        message={
          <div className="space-y-3">
            <EditionChoice value={selection} onChange={setSelection} narrators={narrators} narratorsLoading={seriesLoading} />
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Applies from the next watched-list check. Requests already made stay as they are.
            </p>
            {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
          </div>
        }
        confirmText="Save"
        confirmDisabled={unchanged}
        isLoading={isLoading}
      />
    </>
  );
}
