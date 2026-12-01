import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Hulhup', short_name: 'Hulhup', description: 'Suara dan tulisan singkat.', id: '/', start_url: '/?src=pwa', scope: '/',
    display: 'standalone', orientation: 'portrait', background_color: '#ffffff', theme_color: '#0B0B0B', lang: 'id',
    icons: [
      { src: '/icons/Icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/Icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/Icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [{ name: 'Acak', url: '/?src=pwa-acak' }, { name: 'Hups', url: '/hups' }, { name: 'Notifikasi', url: '/notifications' }],
  };
}
