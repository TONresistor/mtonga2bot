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

async function ownerCommand(message, config, [, action, bot, argument]) {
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
    (bot && bot.toLowerCase() !== config.bot_username.toLowerCase())
  )
    return;

  const target = argument?.trim() ?? '';
  const id = Number(target);
  const lang = message.from.language_code?.toLowerCase() ?? '';
  const copy = lang.startsWith('ru')
    ? {
        usage: `Использование: /${action} <ID пользователя>`,
        addadmin: ['Уже администратор', 'Администратор добавлен'],
        ban: ['Уже заблокирован', 'Пользователь заблокирован'],
        unban: ['Не заблокирован', 'Пользователь разблокирован'],
        self: 'Нельзя заблокировать себя',
      }
    : lang.startsWith('zh')
      ? {
          usage: `用法：/${action} <用户 ID>`,
          addadmin: ['已是管理员', '已添加管理员'],
          ban: ['已被封禁', '已封禁用户'],
          unban: ['用户未被封禁', '已解除封禁'],
          self: '不能封禁自己',
        }
      : {
          usage: `Usage: /${action} <user_id>`,
          addadmin: ['Already an admin', 'Admin added'],
          ban: ['Already banned', 'User banned'],
          unban: ['Not banned', 'User unbanned'],
          self: 'You cannot ban yourself',
        };
  let text = copy.usage;
  if (action === 'ban' && id === sender) text = copy.self;
  else if (/^[1-9][0-9]*$/.test(target) && Number.isSafeInteger(id)) {
    let changed = false;
    if (action === 'unban') {
      const result = await db.run(
        `UPDATE settings SET value=(
          SELECT json_group_array(j.value) FROM json_each(settings.value) j WHERE j.value<>:id
        ) WHERE key='blocked_ids' AND EXISTS(
          SELECT 1 FROM json_each(settings.value) WHERE value=:id
        ) RETURNING key`,
        { ':id': id },
      );
      changed = result.rows.length > 0;
    } else if (action === 'ban' || !isAdmin(config, id)) {
      const result = await db.run(
        `INSERT INTO settings(key,value) VALUES(:key,json_array(:id))
         ON CONFLICT(key) DO UPDATE SET value=json_insert(settings.value,'$[#]',:id)
         WHERE NOT EXISTS (SELECT 1 FROM json_each(settings.value) WHERE value=:id)
         RETURNING key`,
        {
          ':key': action === 'ban' ? 'blocked_ids' : 'moderator_ids',
          ':id': id,
        },
      );
      changed = result.rows.length > 0;
    }
    text = copy[action][changed ? 1 : 0] + ' · ' + target;
  }
  await api.sendMessage({ chat_id: sender, text });
}

export async function message(message) {
  const config = await configuration();
  const user = message.from;
  if (
    user &&
    message.chat?.type === 'private' &&
    message.chat.id === user.id &&
    message.date > 0
  )
    await observeWriteAccess(user, true, message.date * 1000);
  const command = /^\/(addadmin|ban|unban)(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(
    message.text ?? '',
  );
  if (command) return ownerCommand(message, config, command);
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
}
