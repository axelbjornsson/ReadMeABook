/**
 * Component: Edition Choice (One edition per book / All editions, narrator)
 * Documentation: documentation/features/watched-lists.md
 *
 * Radio group + narrator select used in the series Watch dialog (shown when the series lists
 * more than one edition of a book) and in the watched list's editions "Change" dialog.
 */

'use client';

import React, { useId } from 'react';
import type { WatchEditionFields } from '@/lib/utils/watch-mode';

interface EditionChoiceProps {
  value: WatchEditionFields;
  onChange: (value: WatchEditionFields) => void;
  /** Narrators to offer (narratorChoices); the select shows with two or more */
  narrators: string[];
  /** The narrator list is still loading (change dialog) */
  narratorsLoading?: boolean;
}

const OPTIONS = [
  {
    oneEditionPerBook: true,
    title: 'One edition per book',
    description:
      "When a book has more than one edition (another narrator, an abridged version, a box set), request only one. A book you already have in any edition isn't requested again.",
  },
  {
    oneEditionPerBook: false,
    title: 'All editions',
    description: 'Request every edition of every book.',
  },
];

export function EditionChoice({ value, onChange, narrators, narratorsLoading = false }: EditionChoiceProps) {
  const groupName = useId();
  const selectId = useId();
  // The saved narrator stays selectable even when the loaded books don't list it
  const saved = value.preferredNarrator;
  const options = saved && !narrators.includes(saved) ? [saved, ...narrators] : narrators;
  const showNarrator = value.oneEditionPerBook && (options.length >= 2 || narratorsLoading);

  return (
    <div className="space-y-3">
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-gray-900 dark:text-white mb-3">Which editions?</legend>
        {OPTIONS.map((option) => {
          const checked = value.oneEditionPerBook === option.oneEditionPerBook;
          return (
            <label
              key={option.title}
              className={`flex items-start p-3 border-2 rounded-lg cursor-pointer transition-all ${
                checked
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                  : 'border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700/50'
              }`}
            >
              <input
                type="radio"
                name={groupName}
                value={option.oneEditionPerBook ? 'one' : 'all'}
                checked={checked}
                onChange={() => onChange({ oneEditionPerBook: option.oneEditionPerBook, preferredNarrator: option.oneEditionPerBook ? value.preferredNarrator : null })}
                className="mt-1 h-4 w-4 text-blue-600 focus:ring-blue-500"
              />
              <span className="ml-3 flex-1">
                <span className="block font-medium text-gray-900 dark:text-white">{option.title}</span>
                <span className="block text-sm text-gray-500 dark:text-gray-400 mt-1">{option.description}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      {showNarrator && (
        <div>
          <label htmlFor={selectId} className="block text-sm font-medium text-gray-900 dark:text-white mb-1">
            Narrator or edition
          </label>
          <select
            id={selectId}
            value={saved ?? ''}
            onChange={(e) => onChange({ oneEditionPerBook: true, preferredNarrator: e.target.value || null })}
            className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white px-3 py-2 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          >
            <option value="">Auto: the narrator or edition you already have, else a standard edition by the narrator with the most books</option>
            {options.map((narrator) => (
              <option key={narrator} value={narrator}>{narrator}</option>
            ))}
          </select>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {narratorsLoading && options.length === 0
              ? 'Loading narrators…'
              : "A book this narrator or edition doesn't cover gets its other edition. Dramatized and full-cast editions count as one, whatever their cast."}
          </p>
        </div>
      )}
    </div>
  );
}
