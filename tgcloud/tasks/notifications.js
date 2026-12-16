import { db, tasks } from 'sdk';
import { configuration } from '../lib/config.js';
import { drain } from '../lib/notifications/queue.js';

async function nextDelivery() {
  const row = await db.get(`SELECT MAX(
    CAST((SELECT value FROM settings WHERE key='notification_send_after') AS INTEGER),
    MIN(CASE WHEN status='processing' THEN lease_until ELSE available_at END)
  ) AS due FROM notification_deliveries WHERE status IN ('pending','processing')`);
  return row?.due;
}

export default async function notifications() {
  const config = await configuration();
  if (config.notification_mode !== 'interactions') return;
  const due = await nextDelivery();
  if (due == null) return;
  if (due <= Date.now()) await drain(config);
  const next = await nextDelivery();
  if (next == null) return;
  const delay = Math.max(1, Math.ceil((next - Date.now()) / 1000));
  if (delay <= 300) await tasks.enqueue('notifications', {}, { delay });
}
