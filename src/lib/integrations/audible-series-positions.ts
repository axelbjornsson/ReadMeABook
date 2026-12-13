/**
 * Component: Audible Series Positions (fallback when a series page row has no label)
 * Documentation: documentation/integrations/audible.md
 *
 * Only for unlabelled rows local dedup would merge or a work links to another row in view (#599):
 * one catalog batch call per 50 such rows (3 s deadline each) reads the `series[]` entry of this
 * very series, plus `publisher_name` (product_attrs: tells GraphicAudio productions apart, same call).
 * 24 h cache per region:series:ASIN (a 400 is cached as unknown); 15 min pause after a
 * 429/5xx/timeout, apart from SeriesFill's; a failure leaves positions unknown (no veto, no persist).
 */

import { getAudibleService, type AudibleAudiobook } from './audible.service';
import { deduplicateAndCollectGroups, normalizeTitle } from '../utils/deduplicate-audiobooks';
import { normalizePosition, parseSeriesPositionLabel } from '../utils/series-volume';
import { RMABLogger } from '../utils/logger';
import {
  catalogBudget, isAbort, isTransient, SERIES_CACHE_MAX_ENTRIES, SERIES_CACHE_TTL_MS, SERIES_FILL_COOLDOWN_MS,
  type CatalogSeriesEntry, type FetchError,
} from './audible-series-fill';

const logger = RMABLogger.create('Audible.SeriesPositions');

const CATALOG_PRODUCTS = '/1.0/catalog/products';
const CHUNK_SIZE = 50;
/** Each batch call gets 3 s, no retry: the user may be waiting on the page */
const DEADLINE_MS = 3000;

let pausedUntil = 0;
/** region:seriesAsin:ASIN -> normalized position (null: the catalog lists none for this series) and publisher */
const cache = new Map<string, { position: string | null; publisher?: string; expiresAt: number }>();
const keyOf = (region: string, seriesAsin: string, asin: string) => `${region}:${seriesAsin}:${asin}`;

function remember(key: string, position: string | null, publisher?: string): void {
  cache.delete(key);
  cache.set(key, { position, publisher, expiresAt: Date.now() + SERIES_CACHE_TTL_MS });
  while (cache.size > SERIES_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function cached(key: string): { position: string | null; publisher?: string } | undefined {
  const hit = cache.get(key);
  return hit && hit.expiresAt > Date.now() ? hit : undefined;
}

function reason(error: FetchError): string {
  const status = error.response?.status;
  if (typeof status === 'number') return `HTTP ${status}`;
  if (isAbort(error)) return `timeout (${DEADLINE_MS / 1000} s)`;
  return typeof error.message === 'string' && error.message ? error.message : String(error);
}

/** Unlabelled rows that need a catalog position:
 *  - every unlabelled row when the page already carries any position (Audible puts series-header only on the
 *    first row of each position, leaving alternate editions and box sets unlabelled)
 *  - otherwise: rows local dedup would merge, rows linked by a work, or rows sharing a normalized title
 *    across narrators (all-unlabelled multi-edition pages); completely unnumbered distinct-title pages make 0 calls */
function mergeCandidates(rows: AudibleAudiobook[], linked: ReadonlySet<string>): string[] {
  const unlabelled = rows.filter((r) => !r.seriesPart);
  if (unlabelled.length === 0) return [];

  if (rows.some((r) => normalizePosition(r.seriesPart) !== undefined)) {
    return [...new Set(unlabelled.map((r) => r.asin))];
  }

  const unlabelledSet = new Set(unlabelled.map((r) => r.asin));
  const { groups } = deduplicateAndCollectGroups(rows);

  const titleCounts = new Map<string, number>();
  for (const row of rows) {
    const t = normalizeTitle(row.title);
    if (t) titleCounts.set(t, (titleCounts.get(t) ?? 0) + 1);
  }
  const sharedTitleAsins = rows
    .filter((r) => (titleCounts.get(normalizeTitle(r.title)) ?? 0) > 1)
    .map((r) => r.asin);

  return [...new Set([...groups.flatMap((g) => g.allAsins), ...linked, ...sharedTitleAsins])]
    .filter((asin) => unlabelledSet.has(asin));
}

/** One batch call for up to CHUNK_SIZE ASINs; throws on failure */
async function fetchPositions(asins: string[], seriesAsin: string, region: string): Promise<void> {
  const budget = catalogBudget(DEADLINE_MS);
  try {
    const params = { asins: asins.join(','), num_results: asins.length, response_groups: 'series,product_attrs' };
    const { data: response } = await getAudibleService().fetch(
      CATALOG_PRODUCTS, { params, signal: budget.signal, timeout: DEADLINE_MS }, { catalog: true });
    type Product = { asin?: string; series?: CatalogSeriesEntry[]; publisher_name?: string };
    const products = (response?.data as { products?: Product[] } | undefined)?.products;
    const byAsin = new Map((Array.isArray(products) ? products : []).map((p) => [p?.asin, p]));
    for (const asin of asins) {
      const product = byAsin.get(asin);
      const entry = product?.series?.find((s) => s?.asin === seriesAsin);
      const publisher = typeof product?.publisher_name === 'string' && product.publisher_name.trim()
        ? product.publisher_name.trim() : undefined;
      remember(keyOf(region, seriesAsin, asin), parseSeriesPositionLabel(entry?.sequence) ?? null, publisher);
    }
  } finally {
    budget.done();
  }
}

async function fill(rows: AudibleAudiobook[], seriesAsin: string, linked: ReadonlySet<string>): Promise<AudibleAudiobook[]> {
  const candidates = mergeCandidates(rows, linked);
  if (candidates.length === 0) return rows;

  const region = getAudibleService().getRegion();
  const missing = candidates.filter((asin) => !cached(keyOf(region, seriesAsin, asin)));
  if (missing.length > 0 && Date.now() < pausedUntil) {
    logger.debug(`Series positions for ${seriesAsin} skipped: Audible catalog lookups are paused`);
  } else {
    for (let i = 0; i < missing.length; i += CHUNK_SIZE) {
      const chunk = missing.slice(i, i + CHUNK_SIZE);
      try {
        await fetchPositions(chunk, seriesAsin, region);
      } catch (caught) {
        const error = (caught ?? {}) as FetchError;
        if (!isTransient(error)) {
          chunk.forEach((asin) => remember(keyOf(region, seriesAsin, asin), null)); // no repeat call on every view
          logger.debug(`Series position lookup for ${seriesAsin} failed (${reason(error)}); positions stay unknown`);
          continue;
        }
        pausedUntil = Date.now() + SERIES_FILL_COOLDOWN_MS;
        logger.warn(`Series position lookups paused for 15 min after: ${reason(error)} (series ${seriesAsin})`);
        break;
      }
    }
  }

  let found = 0;
  const out = rows.map((row) => {
    const hit = candidates.includes(row.asin) ? cached(keyOf(region, seriesAsin, row.asin)) : undefined;
    const publisherName = row.publisherName || hit?.publisher;
    const filled = publisherName && publisherName !== row.publisherName ? { ...row, publisherName } : row;
    if (!hit?.position) return filled;
    found++;
    return { ...filled, seriesPart: hit.position };
  });
  logger.debug(`Series ${seriesAsin}: ${candidates.length} unlabelled rows to tell apart, ${found} positions found`);
  return out;
}

/**
 * Fill missing positions on series page rows (all stamped with `seriesAsin`). `linked`: ASINs a work
 * links to another row in view (the heal's lookup). No call when no unlabelled row is a candidate. Never throws.
 */
export async function fillSeriesPositions(
  rows: AudibleAudiobook[], seriesAsin: string, linked: ReadonlySet<string> = new Set(),
): Promise<AudibleAudiobook[]> {
  try {
    return await fill(rows, seriesAsin, linked);
  } catch (error) {
    logger.warn(`Series positions for ${seriesAsin} skipped: ${error instanceof Error ? error.message : String(error)}`);
    return rows;
  }
}
