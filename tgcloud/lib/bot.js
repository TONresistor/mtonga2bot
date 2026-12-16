import { drain, notificationStats } from './notifications/queue.js';
import { api, db } from 'sdk';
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

async function addAdmin(message, config, command) {
  const sender = message.from?.id;
  if (
    !sender ||
    sender !== config.owner ||
    !isAdmin(config, sender) ||
    message.chat?.type !== 'private' ||
    message.chat.id !== sender ||
    message.forward_origin ||
    message.forward_date ||
    message.sender_chat ||
    (command[1] &&
      command[1].toLowerCase() !== config.bot_username.toLowerCase())
  )
    return;

  const target = command[2]?.trim() ?? '';
  const id = Number(target);
  const lang = message.from.language_code?.toLowerCase() ?? '';
  const copy = lang.startsWith('ru')
    ? [
        'Использование: /addadmin <ID пользователя>',
        'Уже администратор',
        'Администратор добавлен',
      ]
    : lang.startsWith('zh')
      ? ['用法：/addadmin <用户 ID>', '已是管理员', '已添加管理员']
      : ['Usage: /addadmin <user_id>', 'Already an admin', 'Admin added'];
  let text = copy[0];
  if (/^[1-9][0-9]*$/.test(target) && Number.isSafeInteger(id)) {
    let added = false;
    if (!isAdmin(config, id)) {
      const result = await db.run(
        `INSERT INTO settings(key,value) VALUES('moderator_ids',json_array(:id))
         ON CONFLICT(key) DO UPDATE SET value=json_insert(settings.value,'$[#]',:id)
         WHERE NOT EXISTS (SELECT 1 FROM json_each(settings.value) WHERE value=:id)
         RETURNING key`,
        { ':id': id },
      );
      added = result.rows.length > 0;
    }
    text = (added ? copy[2] : copy[1]) + ' · ' + target;
  }
  await api.sendMessage({ chat_id: sender, text });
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
  const command = /^\/addadmin(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(
    message.text ?? '',
  );
  if (command) return addAdmin(message, config, command);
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
