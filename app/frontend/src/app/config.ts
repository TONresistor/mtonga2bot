function telegramUsername(value: string | undefined, fallback: string): string {
  const username = value?.trim().replace(/^@/, '') || fallback
  if (!/^[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(username)) {
    throw new Error(`Invalid Telegram username: ${username}`)
  }
  return username
}

const group = import.meta.env?.VITE_GROUP_USERNAME?.trim()
const groupPath =
  group && /^\+[a-zA-Z0-9_-]+$/.test(group)
    ? group
    : telegramUsername(group, 'resistanceforum')

export const appConfig = {
  botUsername: telegramUsername(
    import.meta.env?.VITE_BOT_USERNAME,
    'MTONGA2bot',
  ),
  supportUsername: telegramUsername(
    import.meta.env?.VITE_SUPPORT_USERNAME,
    'zkproof',
  ),
}

export const telegramLinks = {
  miniApp: `https://t.me/${appConfig.botUsername}?startapp`,
  support: `https://t.me/${appConfig.supportUsername}`,
  group: `https://t.me/${groupPath}`,
}
