// server/services/notifications.ts
// Persisted notification listing and read-state updates.

import { and, desc, eq, isNull } from 'drizzle-orm';
import type { NotificationItem } from '../../shared/types.ts';
import { notifications } from '../db/schema.ts';
import type { DrizzleDb } from '../db/types.ts';

export function toNotificationItem(
  row: typeof notifications.$inferSelect,
): NotificationItem {
  return {
    id: row.id,
    lotId: row.lotId,
    type: row.type,
    message: row.message,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listNotifications(
  db: DrizzleDb,
  participantId: string,
): Promise<{ notifications: NotificationItem[]; unreadCount: number }> {
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.participantId, participantId))
    .orderBy(desc(notifications.createdAt))
    .limit(100);

  const items = rows.map(toNotificationItem);
  const unreadCount = items.filter((n) => n.readAt === null).length;
  return { notifications: items, unreadCount };
}

export async function markNotificationRead(
  db: DrizzleDb,
  participantId: string,
  notificationId: string,
): Promise<void> {
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.id, notificationId),
        eq(notifications.participantId, participantId),
        isNull(notifications.readAt),
      ),
    );
}

export async function markAllNotificationsRead(
  db: DrizzleDb,
  participantId: string,
): Promise<void> {
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.participantId, participantId),
        isNull(notifications.readAt),
      ),
    );
}
