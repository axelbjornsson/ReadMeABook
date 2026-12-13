# Watched Authors & Series

**Status:** ✅ Implemented | Per-user author/series watches that auto-request books; Entire catalog or New releases only (#302); series: One edition per book or All editions

## Overview
A user watches an author (author page) or series (series page). The `check_watched_lists` job scans each watched author/series on Audible and requests books that aren't in the library, through `createRequestForUser(..., { automatic: true })`. Each watch is either **Entire catalog** (default) or **New releases only**. A series watch also takes **One edition per book** (default for new watches, optional narrator) or **All editions**.

## Data Model (`prisma/schema.prisma`)
| Table | Fields |
|---|---|
| `watched_series` | `id`, `user_id` (FK, cascade), `series_asin`, `series_title`, `cover_art_url?`, `last_checked_at?`, `new_releases_since?`, `one_edition_per_book` (bool, default false), `preferred_narrator?`, `created_at`, `updated_at`; unique `(user_id, series_asin)` |
| `watched_authors` | same with `author_asin`, `author_name`; unique `(user_id, author_asin)` |
- `new_releases_since` (DateTime, nullable): **null = Entire catalog** (every watch made before #302); a date = New releases only, cutoff = moment the option was picked. Added by the startup `prisma db push`, no migration file.
- `one_edition_per_book` (Boolean, NOT NULL, default false): **false = All editions** (every series watch made before this field: additive `db push`, existing rows false); true = One edition per book. New watches: true unless the request says otherwise.
- `preferred_narrator` (String, nullable): One edition per book only; narrator string as Audible lists it (from the series' books), or a production `Dramatized Adaptation` / `Full Cast` (case-insensitive); null = Auto. Cleared when a watch is set to All editions; the API returns null for an All-editions watch.

## API (`src/app/api/user/watched-{authors,series}/`)
JWT sessions only; not on the API-token allowlist (`src/lib/constants/api-tokens.ts`).
| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/api/user/watched-authors` | - | `{authors: [{id, authorAsin, authorName, coverArtUrl, lastCheckedAt, newReleasesOnly, newReleasesSince, createdAt}]}` |
| POST | `/api/user/watched-authors` | `{authorAsin, authorName, coverArtUrl?, newReleasesOnly?}` | 201; 409 `AlreadyWatching`; `newReleasesOnly: true` stores cutoff = now; queues the immediate targeted check either way |
| PATCH | `/api/user/watched-authors/[id]` | `{newReleasesOnly: boolean}` (strict) | 400/404/403; Entire→New: cutoff = now; New→New: cutoff kept; New→Entire: null. **Queues no job** |
| DELETE | `/api/user/watched-authors/[id]` | - | ownership check |
Series routes are identical with `seriesAsin`, `seriesTitle`, response key `series`, plus editions:
- Series responses add `oneEditionPerBook` (bool), `preferredNarrator` (string|null).
- POST adds `oneEditionPerBook?` (default **true**), `preferredNarrator?` (trimmed, 1-500 chars, or null; stored only with one edition per book).
- PATCH body (strict): any of `newReleasesOnly?`, `oneEditionPerBook?`, `preferredNarrator?` (string|null); `{}` → 400. Only the fields sent change; `oneEditionPerBook: false` also clears the narrator. Queues no job: applies from the next check; requests already made stay.
- Helpers: `src/lib/utils/watch-mode.ts` (`nextNewReleasesSince`, `watchModeFields`, `watchEditionFields`, `newReleaseFloorDay`, `isNewRelease`).

## Sync Flow (`src/lib/services/watched-lists.service.ts`)
- Job `check_watched_lists`: daily `0 0 * * *` (scheduler) + targeted run on POST (`addCheckWatchedItemJob(userId, seriesAsin?, authorAsin?)`).
- **Targeted run (#429):** a run with `seriesAsin` runs only the series pass for that series; with `authorAsin` only the author pass. It never re-checks the user's other watched lists. Scheduled runs (no ASIN) run both passes.
- **Deleted users (#504):** watches whose user is soft-deleted (`User.deletedAt` set) are dropped right after the load (`withoutDeletedUsers()`, `src/lib/utils/deleted-user-skip.ts`): no scrape, no request, no `lastCheckedAt` write, also on a run scoped to that user. A series or author watched only by deleted users is not scraped. One info line per pass when any are skipped: `Skipped N watched series|authors whose user is deleted`. Rows and existing requests are kept.
- Grouped by ASIN: one scan per series/author serves all its watchers; 2 s between series/authors.
- **Series:** `scrapeSeriesPage()` pages up to 200 books (series order, no early stop; the scraper has no newest-first order) → dedup → works-table collapse (`collapseByExistingWorks`, as the series page) → per watcher `seriesBooksForWatch()` (one edition per book, below; All editions: unchanged) → `booksForWatch()` → requests. Language filter on: other-language rows dropped; the 200 cap and the stop count raw rows ([audible-language-filter.md](../integrations/audible-language-filter.md)).
  - **Limit:** a series with more than 200 books is only checked through its first 200 in series order, so a new-only watch can miss its newest books; such a run logs one warning per series (only when it has a new-only watcher).
- **Authors** (`src/lib/services/watched-lists-releases.ts` `scanAuthorLegs`):
  - Entire-catalog watchers: relevance scan as before (`searchByAuthorAsin` without sort), ≤4 pages of 50 raw products, stops when Audible has no more pages; a page with no matching books doesn't end it (#310).
  - New-only watchers: separate newest-first scan (`searchByAuthorAsin(..., { newestFirst: true })` → `products_sort_by=-ReleaseDate`), stops after the first page holding a book older than the earliest new-only cutoff's floor day, or when `totalResults <= page*50`; a page with no matching books (namesakes, other languages) doesn't end it; ≤4 pages.
  - An author with only entire-catalog watchers gets exactly the old scan. A mixed group gets both scans, each watcher fed from its own, unless the relevance scan read the whole catalog (Audible reported no more pages within the cap): then the new-only watchers are fed from it (`booksForWatch` applies each cutoff) and no newest-first call is made.
  - The two scans never write the works table concurrently: the new-only list is healed and persisted (`healDedupeAndPersist`) only after the entire list's groups are written.
- Before dedup, both paths run `healDedupeAndPersist()`: series positions filled (series only) and wrongly linked volumes detached (#599), awaited so the owned check sees the split. Volumes hidden by an old false merge are then requested like any other missing book.
- Owned check: library ASIN + works-table siblings, for the card's ASIN and every edition dedup merged into it (`collapsed-card-editions.ts`; no wait for the background persist). Then `createRequestForUser` (cancelled requests never replaced; failures back off: [release-blocklist.md](../admin-features/release-blocklist.md#automatic-re-requests-409)).
- Stats: `seriesChecked, authorsChecked, booksFound, requestsCreated, skippedOwned, skippedExisting, skippedBeforeCutoff, skippedOtherEditions, errors`.

## One Edition per Book (series)
Code: `src/lib/utils/series-editions.ts` (pure, client-safe), `src/lib/services/watched-series-editions.ts` (`seriesBooksForWatch`, `heldEditions`, `getOwnedAsins`).
- **Slots:** books grouped by `normalizePosition(seriesPart)` ("1", "Book 1", "1.0" = one book). No known position → left as is (own slot). A range position ("1-3", "Books 1-3") is a box set: dropped when every whole number it covers is listed on its own, else kept as its own slot.
- **Held editions** (per watcher): owned = library ASIN + works siblings + editions dedup merged into the card (same as the owned check); requested = a non-deleted request for the card, a merged edition or a works sibling: any of this user's (cancelled too), or another user's not `failed|warn|cancelled|denied`.
- **Production** (`editionProduction`): `Dramatized Adaptation` = title marker `(Dramatized Adaptation)` / `[Dramatized Adaptation]` / `(Audio Drama)`, or publisher matching `/graphic\s*audio/i`; `Full Cast` = title marker `(Full Cast…)` / `(Full-Cast Edition)` or narrator "Full Cast" / "Ensemble Cast"; else null (standard: matched by narrators). Productions recast every book (and part), so a production is matched as one identity (`#Dramatized Adaptation`), never by its actor list. Narrator count is no signal (anthologies, multi-POV).
- **Pick per slot** (lexicographic): 1. held edition (owned > requested), so a book held in any edition never gets a second; 2. chosen narrator (same name set > a shared name) or chosen production (that production > the other production); 3. narrator/production held most in this series; 4. standard edition over a production; 5. narrator/production with the most positions in the series; 6. longer duration (unabridged); 7. `metadataScore`; 8. list order. A chosen narrator who didn't record a book → that book falls through to 3-8 (narrator changes mid-series still get every book). Auto with nothing held → standard editions; a held dramatized/full-cast book carries that production to the rest of the series. A narrator preference matches the listed names (so a cast list saved before productions were offered still works).
- Narrator names: split on `,` `;` `&` `and`, lowercased, sorted; full casts match in any order.
- **Parts:** when the pick's title has "Part N" / "(N of M)", other editions at that position with another part number are kept too: same production when the pick is dramatized/full cast (cast may share no one, e.g. Onyx Storm Part 1 + 2), else the same narrators (or a shared name for multi-narrator editions).
- The picked held edition still goes through the owned check and `createRequestForUser` (owned → `skippedOwned`; requested → duplicate / cancelled / back-off as today), so the other edition is never requested.
- **New releases only:** a slot with any edition dated before the floor day isn't new (a new narration of an old book is not requested); then `booksForWatch()` on the picks. Counted in `skippedBeforeCutoff`.
- Stats: `skippedOtherEditions` (other editions + dropped box sets); one info line per watch when > 0.
- Narrator list (UI, `narratorChoices`): narrators of positions with more than one edition, most positions first; each production is one entry (`Dramatized Adaptation`, `Full Cast`) instead of one per cast list (ACOTAR: Auto, Dramatized Adaptation, Elizabeth Evans, …); `hasEditionChoice` = such a position or a dropped box set.

## New Releases Only: Cutoff Rules
- Requested iff `toReleaseDay(book.releaseDate) >= newReleaseFloorDay(newReleasesSince)` = cutoff's **UTC day minus one** (one day of grace keeps "from today on" true for evening watches in the Americas). Future dates (preorders) count.
- **Future-dated requests** (any watch mode), with `indexer.skip_unreleased` ON: auto-approved → `awaiting_release`, no search until release day; needs approval → listed for approval now, and approving it also gives `awaiting_release` with no search (#556, [request-approval.md](../admin-features/request-approval.md#approval-logic)). The daily `retry_missing_torrents` job starts the search on the release day (UTC).
- **Undated books are skipped** (counted in `skippedBeforeCutoff`; one log line per watch with older/undated counts). Without seen-rows, treating undated as new would request the whole backlog whenever a series page comes back in the legacy layout (no dates). A skipped book is picked up on a later run that gets a dated layout; a book that is never dated is never auto-requested (request it by hand).
- Date sources: catalog `release_date` `YYYY-MM-DD`; modern series row JSON `releaseDate` `YYYY-MM-DD`; legacy series rows have no parsed date (label `MM-DD-YY` not read); Audnexus `releaseDate` ISO datetime (details only). `toReleaseDay()` (`src/lib/utils/release-date.ts`) accepts ISO date/datetime/Date only, anything else → null.
- **Re-listings can count as new:** an old book relisted under a new ASIN with a new release date (publisher move, back catalogue newly added) can be requested under new-only. Dedup runs before the cutoff, so the copy kept after duplicates are merged decides.
- Switching a watch to new-only does not cancel requests already made. Switching back to entire catalog requests the backlog on the next watched-list check run (the dialog warns: "The next watched-list check requests every book …").

## UI
- `src/components/ui/WatchButton.tsx`: Watch confirm dialog (author + series pages) holds `WatchModeChoice`; Entire catalog preselected each open. Series (`books` prop = the page's loaded books, from `SeriesDetailCard`): `EditionChoice` shown only when `hasEditionChoice(books)`; One edition per book + Auto preselected each open and always sent (hidden choice → that default).
- `src/components/ui/EditionChoice.tsx`: `<fieldset>` "Which editions?" (One edition per book / All editions radios, no autofocus) + "Narrator or edition" `<select>` (Auto + `narratorChoices`) shown with one edition per book and 2+ narrators (or while loading); a saved narrator missing from the list stays as an option.
- `src/components/ui/WatchModeChoice.tsx`: `<fieldset>` "What should be requested?" with two native radios (`useId()` name, checked radio autofocused); amber `aria-live="polite"` backlog note when changing New → Entire.
- `src/components/profile/WatchModeControl.tsx`: on Profile's watched cards (`WatchedListsSection.tsx`), "Entire catalog" / "New releases since <date>" (cutoff's UTC day) + bordered **Change** button → `ConfirmModal` with "Save" (disabled until the selection changes) → PATCH.
- `src/components/profile/SeriesEditionControl.tsx`: on Profile's watched series cards, "One edition per book" / "…, narrated by X" / "…, Dramatized Adaptation" / "All editions" + **Change** → `ConfirmModal` with `EditionChoice` (narrators from `useSeriesDetail(asin)` page 1, fetched only while open) → PATCH.
- Hooks: `useWatchedAuthors.ts` / `useWatchedSeries.ts` (`useAdd…(…, newReleasesOnly)`, series `addSeries(…, newReleasesOnly, edition?)`, `useUpdateWatched…().setNewReleasesOnly(id, bool)`, series `setEditions(id, {oneEditionPerBook, preferredNarrator})`).

## Critical Issues
- **Downgrade:** an older image's `db push --accept-data-loss` drops `new_releases_since`; every new-only watch then reads as entire catalog and the next run requests its backlog. Before going back: turn off "Check Watched Lists" in Admin → Jobs, then remove or switch the new-only watches.
- **Safe code revert:** keep the column and add `newReleasesSince: null` to both watch `findMany` calls, so new-only watches pause instead of requesting their backlog.
- **Downgrade (editions):** an older image drops `one_edition_per_book` / `preferred_narrator`; every series watch then requests all editions on its next run. Before going back: turn off "Check Watched Lists", or unwatch series with alternate editions.

## Related: [integrations/audible.md](../integrations/audible.md), [backend/services/jobs.md](../backend/services/jobs.md), [backend/database.md](../backend/database.md)
