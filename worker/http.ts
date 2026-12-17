import type { StatusCode, ContentfulStatusCode } from 'hono/utils/http-status';

export class ApiException extends Error {
  constructor(readonly status: ContentfulStatusCode, readonly code: string, message: string) {
    super(message);
  }
}

export const securityHeaders = {
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://www.youtube.com",
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
    "img-src 'self' https://i.ytimg.com https://yt3.ggpht.com",
    "style-src 'self' 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': ['autoplay', 'fullscreen', 'encrypted-media', 'picture-in-picture']
    .map((feature) => `${feature}=(self "https://www.youtube.com" "https://www.youtube-nocookie.com")`)
    .join(', '),
};

export function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export function errorResponse(status: StatusCode, code: string, message: string) {
  return Response.json(errorBody(code, message), {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}
