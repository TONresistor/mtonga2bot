import { db, api, cache } from 'sdk';
import { positiveID, reject } from './validation.js';
import { kind } from './content/validation.js';

const alphabet =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function encodeBase64(bytes) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i],
      b = bytes[i + 1] ?? 0,
      c = bytes[i + 2] ?? 0,
      n = (a << 16) | (b << 8) | c;
    result +=
      alphabet[(n >>> 18) & 63] +
      alphabet[(n >>> 12) & 63] +
      (i + 1 < bytes.length ? alphabet[(n >>> 6) & 63] : '=') +
      (i + 2 < bytes.length ? alphabet[n & 63] : '=');
  }
  return result;
}
export async function getAvatar(input, { user }) {
  const batch = input.user_ids !== undefined;
  const ids = batch ? input.user_ids : [input.user_id ?? user.id];
  if (!Array.isArray(ids) || !ids.length || ids.length > 6)
    reject('invalid avatar batch');
  const unique = [...new Set(ids.map(positiveID))];
  const allowed = new Set([user.id]);
  if (unique.some((id) => id !== user.id)) {
    const rows = await db.all(
      `SELECT CAST(j.value AS INTEGER) AS id FROM json_each(:ids) j
       JOIN suggestions s ON s.id=:content AND s.kind=:kind AND s.deleted_at IS NULL
       WHERE s.author_dev_id=j.value OR EXISTS(SELECT 1 FROM suggestion_comments c
         WHERE c.suggestion_id=s.id AND c.author_dev_id=j.value AND c.deleted_at IS NULL)`,
      {
        ':ids': JSON.stringify(unique),
        ':content': positiveID(input.content_id),
        ':kind': kind(input.kind),
      },
    );
    for (const row of rows) allowed.add(row.id);
  }
  if (!batch) {
    if (!allowed.has(unique[0])) reject('not found', 'NOT_FOUND');
    return loadPhoto(unique[0]);
  }
  // Telegram rejects numeric object keys when serializing endpoint results.
  const photos = {};
  await Promise.all(
    unique
      .filter((id) => allowed.has(id))
      .map(async (id) => {
        try {
          photos['u' + id] = await loadPhoto(id);
        } catch {
          photos['u' + id] = null;
        }
      }),
  );
  return { photos };
}

async function loadPhoto(id) {
  const key = 'avatar:v1:' + id;
  const cached = await cache.get(key).catch(() => null);
  if (cached) return cached;
  const photos = await api.getUserProfilePhotos({ user_id: id, limit: 1 });
  const sizes = photos.photos?.[0];
  if (!sizes?.length) reject('no photo', 'NOT_FOUND');
  // Use Telegram's small profile rendition to bound JSON payload size.
  const bytes = await api.getFileContent(sizes[0].file_id);
  if (bytes.length > 256 * 1024) reject('photo is too large');
  const photo = { base64: encodeBase64(bytes), content_type: 'image/jpeg' };
  if (photo.base64.length <= 64000)
    await cache.set(key, photo, { ttl: 300 }).catch(() => {});
  return photo;
}
