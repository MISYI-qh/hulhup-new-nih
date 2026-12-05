import type { Metadata } from 'next';
import Link from 'next/link';
import { HomeScreen } from '@/components/home';
import { pub, type Post } from '@/lib/api';
import { enc } from '@/lib/code';
import { clip } from '@/lib/format';

export const revalidate = 60;
export const metadata: Metadata = {
  title: 'Hups — tulisan dan suara di Hulhup',
  description: 'Hups adalah linimasa Hulhup: tulisan, audio, foto, video, voting, komentar, dan balasan, dengan urutan berbeda untuk tiap akun.',
  alternates: { canonical: '/hups' },
};

export default async function Hups() {
  const feed = await pub<{ items: Post[] }>('/hups?f=public', 60);
  return (
    <>
      <HomeScreen mode0={1} initial={feed?.items} />
      <nav className="sr" aria-label="Hups terbaru">
        {(feed?.items ?? []).map((p) => <Link key={p.id} href={`/p/${enc(p.id)}`}>{p.owner_name}: {clip(p.text || p.desc || 'Audio', 80)}</Link>)}
      </nav>
    </>
  );
}
