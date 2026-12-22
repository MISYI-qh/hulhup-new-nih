import type { Metadata } from 'next';
import { ChatScreen } from '@/components/chat';
export const metadata: Metadata = { title: 'Pesan', robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ user: string }> }) { const { user } = await params; const u = decodeURIComponent(user).replace(/^@/, ''); return <ChatScreen key={u} user={u} />; }
