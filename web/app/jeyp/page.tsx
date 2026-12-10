import type { Metadata } from 'next';
import { HomeScreen } from '@/components/home';

export const metadata: Metadata = {
  title: 'Jeyp — galeri audio Hulhup',
  description: 'Jeyp adalah galeri audio Hulhup: audio dari pengguna yang bebas dipakai siapa pun sebagai backsound.',
  alternates: { canonical: '/jeyp' },
};

export default function Jeyp() { return <HomeScreen mode0={2} />; }
