import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { listNotifications, markNotificationRead } from '../lib/db';
import { formatTimestamp } from '../lib/export';
import type { NotificationItem } from '../types';

export function NotificationsPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    listNotifications()
      .then((list) => setItems(list))
      .finally(() => setLoading(false));
  }, []);

  const markRead = async (item: NotificationItem) => {
    if (!item.isRead) {
      await markNotificationRead(item.id);
      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, isRead: true } : x)));
    }
    if (item.link) navigate(item.link);
  };

  const markAllRead = async () => {
    const unread = items.filter((i) => !i.isRead);
    await Promise.all(unread.map((i) => markNotificationRead(i.id)));
    setItems((prev) => prev.map((x) => ({ ...x, isRead: true })));
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Notifications</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Updates from document uploads, OCR processing, quizzes, and team invitations.
          </p>
        </div>
        {items.some((i) => !i.isRead) && (
          <button
            type="button"
            onClick={() => void markAllRead()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
          >
            <CheckCheck className="w-4 h-4" /> Mark all read
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading notifications...</div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center space-y-2 text-slate-500">
            <Bell className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="font-medium text-slate-900 dark:text-slate-100">All caught up</p>
            <p className="text-sm">New processing and collaboration alerts will appear here.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void markRead(item)}
                className={`w-full text-left px-5 py-4 flex items-start justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
                  item.isRead ? 'opacity-70' : ''
                }`}
              >
                <div className="space-y-1">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {item.title}
                    {!item.isRead && <span className="ml-2 text-xs text-blue-600 dark:text-blue-400 font-normal">Unread</span>}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{item.message}</p>
                </div>
                <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">{formatTimestamp(item.createdAt)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
