import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const isPublicRoute = createRouteMatcher([
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/api/webhook/(.*)', // Webhooks must be publicly accessible without auth
  '/api/settings/client-badge(.*)',
  '/api/settings/badge(.*)',
  '/api/settings/icon(.*)',
]);

export default clerkMiddleware(async (auth, request) => {
  const host = request.headers.get('host');
  
  // Force redirect from vercel domain to custom domain, except for webhooks to not break existing integrations
  if (
    host === 'lead-crmsss.vercel.app' &&
    !request.nextUrl.pathname.startsWith('/api/webhook/') &&
    !request.nextUrl.pathname.startsWith('/api/settings/client-badge') &&
    !request.nextUrl.pathname.startsWith('/api/settings/badge') &&
    !request.nextUrl.pathname.startsWith('/api/settings/icon')
  ) {
    const newUrl = new URL(request.url);
    newUrl.hostname = 'crm.rankved.com';
    return NextResponse.redirect(newUrl, 308);
  }

  const isBearerProtectedAdminApi =
    request.nextUrl.pathname === '/api/leads/resend-alert' &&
    Boolean(request.headers.get('authorization')?.startsWith('Bearer '));

  if (!isPublicRoute(request) && !isBearerProtectedAdminApi) {
    await auth.protect({
      unauthenticatedUrl: new URL('/sign-in', request.url).toString(),
    });
  }
});

export const config = {
  matcher: [
    // Skip Next.js internals, public webhooks/badge images, and all static files
    '/((?!_next|api/webhook/|api/settings/(?:client-badge|badge|icon)|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    // Run for authenticated API routes (skipping public webhooks and cacheable badge/icon endpoints)
    '/api/((?!webhook/|settings/(?:client-badge|badge|icon)).*)',
    '/trpc(.*)',
    // Always run for Clerk-specific frontend API routes (required for Next.js 16)
    '/__clerk/(.*)',
  ],
};
