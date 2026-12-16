import { drain, notificationStats } from './notifications/queue.js';
import { api } from 'sdk';
import { configuration, isAdmin, miniAppURL } from './config.js';
import { observeWriteAccess } from './users.js';

function startCopy(user) {
  const lang = user?.language_code?.toLowerCase() ?? '';
  const name = user?.first_name?.trim();
  if (lang.startsWith('ru'))
    return {
      text: `Добро пожаловать в MTONGA${name ? ', ' + name : ''}! 👋\n\nЧто бы вы улучшили в TON? Предложите идею или расскажите о проблеме.\n\nГолосуйте за предложения и подписывайтесь на обсуждения, чтобы не пропустить ответы.`,
      button: 'Открыть MTONGA',
    };
  if (lang.startsWith('zh'))
    return {
      text: `${name ? name + '，' : ''}欢迎来到 MTONGA！👋\n\n你希望 TON 有哪些改进？分享你的想法，或反馈遇到的问题。\n\n为你支持的提议投票，订阅讨论以获取回复通知。`,
      button: '打开 MTONGA',
    };
  return {
    text: `Welcome to MTONGA${name ? ', ' + name : ''}! 👋\n\nWhat would you change about TON? Share an idea or report a problem you’ve run into.\n\nVote for the changes you want to see and follow discussions to get notified of replies.`,
    button: 'Open MTONGA',
  };
}

async function sendWelcome(message, config) {
  const copy = startCopy(message.from);
  const text = config.welcome_message
    ? config.welcome_message.replaceAll(
        '{first_name}',
        () => message.from?.first_name ?? '',
      )
    : copy.text;
  const button = {
    text: copy.button,
    style: 'primary',
    ...(config.app_url && message.chat.type === 'private'
      ? { web_app: { url: config.app_url } }
      : { url: miniAppURL(config) }),
  };
  const options = {
    chat_id: message.chat.id,
    reply_markup: { inline_keyboard: [[button]] },
  };
  const origin = /^https:\/\/[^/?#]+/.exec(config.app_url)?.[0];
  if (origin && text.length <= 1024) {
    try {
      await api.sendPhoto({
        ...options,
        photo: origin + '/mtonga-start.jpg',
        caption: text,
      });
      return;
    } catch (error) {
      if (error.code !== 400) throw error;
    }
  }
  await api.sendMessage({ ...options, text });
}

async function handleMessage(message) {
  const config = await configuration();
  const user = message.from;
  if (
    user &&
    message.chat?.type === 'private' &&
    message.chat.id === user.id &&
    message.date > 0
  )
    await observeWriteAccess(user, true, message.date * 1000);
  if (/^\/start(?:@\w+)?(?:\s|$)/.test(message.text ?? '')) {
    await sendWelcome(message, config);
  } else if (
    /^\/notifications(?:@\w+)?(?:\s|$)/.test(message.text ?? '') &&
    isAdmin(config, user?.id)
  ) {
    await drain(config);
    const stats = await notificationStats();
    await api.sendMessage({
      chat_id: message.chat.id,
      text: `Notifications: ${stats.pending} pending, ${stats.dead} failed.`,
    });
  }
}
export async function message(input) {
  await handleMessage(input);
  await drainOnInteraction();
}
async function drainOnInteraction() {
  const config = await configuration();
  if (config.notification_mode === 'interactions') {
    try {
      await drain(config);
    } catch (error) {
      console.error('Notification batch failed', error);
    }
  }
}
export async function membership(update) {
  await configuration();
  if (
    !update.from ||
    update.chat?.type !== 'private' ||
    update.chat.id !== update.from.id ||
    update.date <= 0
  )
    return;
  const status = update.new_chat_member?.status;
  if (status === 'member' || status === 'kicked')
    await observeWriteAccess(
      update.from,
      status === 'member',
      update.date * 1000,
    );
  await drainOnInteraction();
}
