import type { Metadata } from 'next';
import './offline.css';
import { OfflineView } from './offline-view';

export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: '离线 · 虚空终端',
  description: '当前处于离线状态。保存在此设备的对话历史依然安全，恢复网络后即可重新连接虚空终端。',
  robots: { index: false, follow: false },
};

export default function OfflinePage() {
  return <OfflineView />;
}
