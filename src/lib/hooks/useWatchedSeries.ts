/**
 * Component: Watched Series Hook
 * Documentation: documentation/features/watched-lists.md
 */

'use client';

import { useState } from 'react';
import useSWR, { mutate } from 'swr';
import { useAuth } from '@/contexts/AuthContext';
import { fetchWithAuth } from '@/lib/utils/api';
import type { WatchEditionFields } from '@/lib/utils/watch-mode';

export interface WatchedSeriesItem {
  id: string;
  seriesAsin: string;
  seriesTitle: string;
  coverArtUrl: string | null;
  lastCheckedAt: string | null;
  /** false = entire catalog; true = only books released since newReleasesSince */
  newReleasesOnly: boolean;
  newReleasesSince: string | null;
  /** true = one edition per book; false = all editions */
  oneEditionPerBook: boolean;
  /** One edition per book: the narrator to prefer; null = Auto */
  preferredNarrator: string | null;
  createdAt: string;
}

const fetcher = (url: string) =>
  fetchWithAuth(url).then((res) => res.json());

export function useWatchedSeries() {
  const { accessToken } = useAuth();

  const endpoint = accessToken ? '/api/user/watched-series' : null;

  const { data, error, isLoading } = useSWR(
    endpoint,
    fetcher,
    { refreshInterval: 60000 }
  );

  return {
    series: (data?.series || []) as WatchedSeriesItem[],
    isLoading,
    error,
  };
}

export function useAddWatchedSeries() {
  const { accessToken } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** `edition` omitted: the server default (one edition per book, Auto narrator) */
  const addSeries = async (
    seriesAsin: string,
    seriesTitle: string,
    coverArtUrl?: string,
    newReleasesOnly = false,
    edition?: WatchEditionFields
  ) => {
    if (!accessToken) throw new Error('Not authenticated');

    setIsLoading(true);
    setError(null);

    try {
      const response = await fetchWithAuth('/api/user/watched-series', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seriesAsin, seriesTitle, coverArtUrl, newReleasesOnly, ...edition }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || data.error || 'Failed to watch series');
      }

      // Revalidate watched series list
      mutate((key) => typeof key === 'string' && key.includes('/api/user/watched-series'));

      return data.series as WatchedSeriesItem;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  return { addSeries, isLoading, error };
}

export function useDeleteWatchedSeries() {
  const { accessToken } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const deleteSeries = async (id: string) => {
    if (!accessToken) throw new Error('Not authenticated');

    setIsLoading(true);
    setError(null);

    try {
      const response = await fetchWithAuth(`/api/user/watched-series/${id}`, {
        method: 'DELETE',
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || data.error || 'Failed to unwatch series');
      }

      // Revalidate watched series list
      mutate((key) => typeof key === 'string' && key.includes('/api/user/watched-series'));

      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  return { deleteSeries, isLoading, error };
}

export function useUpdateWatchedSeries() {
  const { accessToken } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = async (id: string, changes: Partial<WatchEditionFields> & { newReleasesOnly?: boolean }) => {
    if (!accessToken) throw new Error('Not authenticated');

    setIsLoading(true);
    setError(null);

    try {
      const response = await fetchWithAuth(`/api/user/watched-series/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || data.error || 'Failed to update watched series');
      }

      mutate((key) => typeof key === 'string' && key.includes('/api/user/watched-series'));

      return data.series as WatchedSeriesItem;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  /** Switch a watch between entire catalog (false) and new releases only (true). */
  const setNewReleasesOnly = (id: string, newReleasesOnly: boolean) => update(id, { newReleasesOnly });

  /** Switch a watch between one edition per book (with a narrator, null = Auto) and all editions. */
  const setEditions = (id: string, edition: WatchEditionFields) => update(id, edition);

  return { setNewReleasesOnly, setEditions, isLoading, error };
}
