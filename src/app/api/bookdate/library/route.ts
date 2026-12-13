/**
 * Component: BookDate Library API
 * Documentation: documentation/features/bookdate.md
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, AuthenticatedRequest } from '@/lib/middleware/auth';
import { prisma } from '@/lib/db';
import { getConfigService } from '@/lib/services/config.service';
import { RMABLogger } from '@/lib/utils/logger';

const logger = RMABLogger.create('API.BookDate.Library');

/**
 * GET /api/bookdate/library
 * Get user's full library for book picker modal
 * Returns: id, title, author, coverUrl (thumbnail)
 */
async function getLibraryBooks(req: AuthenticatedRequest) {
  try {
    const userId = req.user!.id;

    // Get library ID based on backend mode
    const configService = getConfigService();
    const backendMode = await configService.getBackendMode();

    let libraryId: string;
    if (backendMode === 'audiobookshelf') {
      const absLibraryId = await configService.get('audiobookshelf.library_id');
      if (!absLibraryId) {
        return NextResponse.json(
          { error: 'No Audiobookshelf library ID configured' },
          { status: 400 }
        );
      }
      libraryId = absLibraryId;
    } else {
      // Plex mode
      const plexConfig = await configService.getPlexConfig();
      if (!plexConfig.libraryId) {
        return NextResponse.json(
          { error: 'No Plex library ID configured' },
          { status: 400 }
        );
      }
      libraryId = plexConfig.libraryId;
    }

    // Fetch ALL books from library (no limit - client handles pagination/infinite scroll)
    // Join with AudibleCache to get cached cover images
    const books = await prisma.plexLibrary.findMany({
      where: { plexLibraryId: libraryId },
      select: {
        id: true,
        title: true,
        author: true,
        asin: true, // For joining with AudibleCache
        cachedLibraryCoverPath: true, // For library cached covers
      },
      orderBy: { addedAt: 'desc' },
    });

    logger.info(`Fetched ${books.length} books from library for user ${userId}`);

    // ASINs of books that have no library cover: only they fall back to the Audible cache
    const asins = books
      .filter(b => !b.cachedLibraryCoverPath)
      .map(b => b.asin)
      .filter((asin): asin is string => !!asin);

    // Fetch cached covers from AudibleCache (skipped when every book has a library cover)
    const cachedCovers = asins.length === 0 ? [] : await prisma.audibleCache.findMany({
      where: {
        asin: { in: asins },
      },
      select: {
        asin: true,
        coverArtUrl: true,
      },
    });

    // Create ASIN -> coverUrl map
    const coverMap = new Map<string, string>();
    cachedCovers.forEach(cache => {
      if (cache.coverArtUrl) {
        coverMap.set(cache.asin, cache.coverArtUrl);
      }
    });

    logger.info(`Found ${coverMap.size} Audible covers for ${asins.length} books without a library cover`);

    // Map books with their covers (priority: library cache > Audible cache > null)
    return NextResponse.json({
      books: books.map(book => {
        let coverUrl: string | null = null;

        // Priority 1: Library cached cover (most books should have this)
        if (book.cachedLibraryCoverPath) {
          const filename = book.cachedLibraryCoverPath.split('/').pop();
          coverUrl = `/api/cache/library/${filename}`;
        }
        // Priority 2: Audible cache (fallback for books with ASIN but no library cache)
        else if (book.asin && coverMap.has(book.asin)) {
          coverUrl = coverMap.get(book.asin)!;
        }
        // Priority 3: null (show placeholder)

        return {
          id: book.id,
          title: book.title,
          author: book.author,
          coverUrl,
        };
      }),
    });

  } catch (error: any) {
    logger.error('Get library books error', { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json(
      { error: error.message || 'Failed to fetch library books' },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return requireAuth(req, getLibraryBooks);
}
