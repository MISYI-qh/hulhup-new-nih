import type { Metadata } from 'next';
import { ChatSettingsScreen } from '@/components/chatset';
export const metadata: Metadata = { title: 'Pengaturan Chat', robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ user: string }> }) { const { user } = await params; return <ChatSettingsScreen user={decodeURIComponent(user).replace(/^@/, '')} />; }
