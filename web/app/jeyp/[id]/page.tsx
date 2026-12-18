import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JeypPage } from '@/components/jeyp';
import { pub, ORIGIN } from '@/lib/api';

export const revalidate = 120;
type Props = { params: Promise<{ id: string }> };
const load = async (id: string) => {
  if (!/^\d+$/.test(id)) return null;
  const j = await pub<{ items: { id: number; title: string; secs: number; created: number; owner: string; name: string }[] }>(`/jeyp?id=${id}`, 120);
  return j?.items?.[0] ?? null;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params; const j = await load(id);
  if (!j) return { title: 'Jeyp', robots: { index: false, follow: false } };
  const title = `${j.title} — Jeyp`, description = `Audio "${j.title}" oleh @${j.owner} di Jeyp Hulhup: bebas dipakai sebagai backsound.`;
  return { title, description, alternates: { canonical: `/jeyp/${id}` }, openGraph: { type: 'website', title, description, url: `${ORIGIN}/jeyp/${id}` } };
}

export default async function Page({ params }: Props) {
  const { id } = await params; const j = await load(id);
  if (!j) notFound();
  return <JeypPage id={Number(id)} initial={{ id: Number(j.id), title: `${j.title}`, secs: Number(j.secs ?? 0), created: Number(j.created ?? 0), owner: `${j.owner}`, name: `${j.name ?? ''}`, mine: false, album: false, cover: (j as any).cover === true, saved: false, liked: false, likes: Number((j as any).likes ?? 0), comments: Number((j as any).comments ?? 0), uses: Number((j as any).uses ?? 0), plays: Number((j as any).plays ?? 0) }} />;
}
