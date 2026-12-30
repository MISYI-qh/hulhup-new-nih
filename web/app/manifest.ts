import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Hulhup', short_name: 'Hulhup', description: 'Hulhup adalah media sosial acak: ketuk satu tombol, lihat postingan acak dari siapa saja. Berisi tulisan, audio, foto, dan voting, plus Hups, chat, dan telepon suara. Produk Misyi.', id: '/', start_url: '/?src=pwa', scope: '/',
    display: 'standalone', orientation: 'portrait', background_color: '#ffffff', theme_color: '#ffffff', lang: 'id',
    icons: [
      { src: '/icons/Icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/Icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/Icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [{ name: 'Acak', url: '/?src=pwa-acak' }, { name: 'Hups', url: '/hups' }, { name: 'Notifikasi', url: '/notifications' }],
  };
}
