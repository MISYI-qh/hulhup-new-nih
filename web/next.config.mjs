const API = process.env.NEXT_PUBLIC_API_URL || 'https://hulhup-api.vercel.app';
// CSP: skrip hanya dari situs sendiri (inline dibutuhkan Next untuk hidrasi); gambar lewat proxy API; media tautan boleh https.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://apis.google.com https://accounts.google.com/gsi/client",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  `img-src 'self' data: blob: https:`,
  "media-src 'self' blob: data: https:",
  "font-src 'self' data:",
  `connect-src 'self' ${API} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://apis.google.com https://accounts.google.com/gsi/`,
  "frame-src 'self' https://hulhup.firebaseapp.com https://accounts.google.com https://www.youtube.com https://www.youtube-nocookie.com https://www.instagram.com https://www.tiktok.com https://player.vimeo.com https://open.spotify.com https://w.soundcloud.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join('; ');

// satu ID untuk tiap build: dipakai klien untuk tahu ada versi baru lalu menyegarkan diri
process.env.HH_BUILD ||= process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || String(Date.now());

/** @type {import('next').NextConfig} */
export default {
  generateBuildId: async () => process.env.HH_BUILD,
  env: { NEXT_PUBLIC_BUILD: process.env.HH_BUILD },
  poweredByHeader: false,
  reactStrictMode: true,
  images: { unoptimized: true },
  async rewrites() { return [
    { source: '/hulhup.apk', destination: '/api/dl?f=hulhup.apk' },
    { source: '/hulhup-32.apk', destination: '/api/dl?f=hulhup.apk' },
    { source: '/version.json', destination: '/api/dl?f=version.json' },
    { source: '/__/auth/:path*', destination: 'https://hulhup.firebaseapp.com/__/auth/:path*' },
    { source: '/__/firebase/init.json', destination: 'https://hulhup.firebaseapp.com/__/firebase/init.json' },
    { source: '/@:username', destination: '/u/:username' }, { source: '/@:username/:path*', destination: '/u/:username/:path*' }]; },
  async redirects() { return [{ source: '/u/:username/:path*', destination: '/@:username/:path*', permanent: true }]; },
  async headers() {
    return [
      { source: '/_next/static/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }, { key: 'Content-Type', value: 'application/javascript; charset=utf-8' }] },
      { source: '/_f/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Cache-Control', value: 'no-store' }] },
      { source: '/_f/:path*.apk', headers: [{ key: 'Content-Type', value: 'application/vnd.android.package-archive' }, { key: 'Content-Disposition', value: 'attachment; filename=hulhup.apk' }] },
      { source: '/__/auth/:path*', headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }, { key: 'Cache-Control', value: 'no-store' }] },
      { source: '/((?!__/auth).*)', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
      { key: 'Permissions-Policy', value: 'microphone=(self), camera=(), geolocation=(), payment=(), usb=(), interest-cohort=()' },
      { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
      { key: 'Content-Security-Policy', value: CSP },
    ] }];
  },
};
