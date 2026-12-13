/**
 * Component: Logout Route
 * Documentation: documentation/backend/services/auth.md
 */

import { NextResponse } from 'next/server';

/** Cookies the sign-in callbacks set; the HttpOnly refresh token can only be cleared here. */
const AUTH_COOKIES = ['accessToken', 'refreshToken', 'userData'] as const;

/**
 * POST /api/auth/logout
 * Logout user: the client clears its stored tokens, this clears the auth cookies
 * (stateless JWT, so tokens are not revoked server-side)
 */
export async function POST() {
  const response = NextResponse.json({
    success: true,
    message: 'Logged out successfully',
  });

  for (const name of AUTH_COOKIES) {
    response.cookies.set(name, '', {
      httpOnly: name === 'refreshToken',
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 0,
      path: '/',
    });
  }

  return response;
}
