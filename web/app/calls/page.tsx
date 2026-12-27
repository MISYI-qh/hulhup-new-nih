import type { Metadata } from 'next';
import { CallHistoryScreen } from '@/components/callhistory';
export const metadata: Metadata = { title: 'Riwayat telepon', robots: { index: false, follow: false } };
export default async function Page({ searchParams }: { searchParams: Promise<{ u?: string }> }) { const { u } = await searchParams; return <CallHistoryScreen key={u ?? ''} user={(u ?? '').replace(/^@/, '')} />; }
