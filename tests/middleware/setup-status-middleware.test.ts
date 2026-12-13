/**
 * Component: Setup Middleware Tests
 * Documentation: documentation/backend/middleware.md
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware, resetSetupStatusCache } from '@/middleware';

const statusResponse = (setupComplete: boolean) =>
  ({ ok: true, json: async () => ({ setupComplete }) }) as Response;

describe('setup middleware', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetSetupStatusCache();
    delete process.env.SETUP_CHECK_BASE_URL;
    process.env.PORT = '3030';
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks the loopback origin first, not the Host header of the request', async () => {
    fetchMock.mockResolvedValue(statusResponse(false));

    await middleware(new NextRequest('http://attacker.example/'));

    expect(String(fetchMock.mock.calls[0][0])).toBe('http://127.0.0.1:3030/api/setup/status');
  });

  it('falls back to the request origin only when loopback fails', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED')).mockResolvedValueOnce(statusResponse(false));

    await middleware(new NextRequest('http://rmab.local/'));

    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      'http://127.0.0.1:3030/api/setup/status',
      'http://rmab.local/api/setup/status',
    ]);
  });

  it('redirects to /setup while setup is incomplete and keeps checking', async () => {
    fetchMock.mockResolvedValue(statusResponse(false));

    const first = await middleware(new NextRequest('http://localhost/'));
    await middleware(new NextRequest('http://localhost/search'));

    expect(first.headers.get('location')).toBe('http://localhost/setup');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('stops checking once setup is complete and still sends /setup home', async () => {
    fetchMock.mockResolvedValue(statusResponse(true));

    await middleware(new NextRequest('http://localhost/'));
    await middleware(new NextRequest('http://localhost/search'));
    const setupPage = await middleware(new NextRequest('http://localhost/setup'));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(setupPage.headers.get('location')).toBe('http://localhost/');
  });
});
