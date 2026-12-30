import { Bot, InlineKeyboard } from 'grammy';
import { autoRetry } from '@grammyjs/auto-retry';
import type { Game } from './engine.ts';
import type { Tables } from './table.ts';

const RULES = `Правила игры «Банк»

• Игроки по очереди бросают два кубика, очки идут в общий банк.
• Первые 3 броска безопасны: семёрка даёт 70 очков, остальные броски дают сумму кубиков.
• С 4-го броска дубль удваивает банк, а семёрка заканчивает раунд. Кто не успел забрать банк, получает 0.
• Нажмите «Забрать» в любой момент, чтобы записать себе текущий банк. До конца раунда вы больше не играете.
• Побеждает тот, у кого после последнего раунда больше всего очков.`;

export async function startBot(tables: Tables, token: string, apiRoot = 'https://api.telegram.org', appUrl: (() => string) | null = null) {
  const bot = new Bot(token, { client: { apiRoot } });
  bot.api.config.use(autoRetry());
  await bot.init();
  // Telegram allows buttons that open a Mini App only in private chats. With `appUrl`, the group link leads to
  // the private chat, which shows such a button. Without it, the link opens the Main Mini App set in BotFather.
  const open = (g: Game, label: string) =>
    new InlineKeyboard().url(label, `https://t.me/${bot.botInfo.username}?${appUrl ? 'start' : 'startapp'}=${g.id}`);
  const inGroup = (type: string) => type === 'group' || type === 'supergroup';

  if (appUrl) bot.chatType('private').command('start', async (ctx, next) => {
    if (!ctx.match) return next();
    const g = tables.get(ctx.match);
    if (!g || g.status === 'finished') return void await ctx.reply('Эта игра окончена. Чтобы начать новую, отправьте /newgame.');
    await ctx.reply('Игра «Банк» готова.', { reply_markup: new InlineKeyboard().webApp('🎲 Открыть игру', `${appUrl()}/?game=${g.id}`) });
  });

  // In a private chat: a button that opens the game, and one that sends the invitation to friends.
  const invite = (g: Game) => {
    const link = `https://t.me/${bot.botInfo.username}?${appUrl ? 'start' : 'startapp'}=${g.id}`;
    const keys = appUrl ? new InlineKeyboard().webApp('🎲 Открыть игру', `${appUrl()}/?game=${g.id}`) : open(g, '🎲 Открыть игру');
    return keys.row().url('Пригласить игроков', `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent('Присоединяйся к моей игре «Банк»!')}`);
  };

  bot.command(['start', 'help', 'rules'], (ctx) => ctx.reply(`${RULES}\n\nЧтобы играть, отправьте /newgame.`));

  bot.command('newgame', async (ctx) => {
    const group = inGroup(ctx.chat.type);
    if (!ctx.from || ctx.from.is_bot) return void await ctx.reply('Отправьте /newgame от своего имени, а не анонимно.');
    const running = tables.activeInChat(ctx.chat.id);
    if (running) return void await ctx.reply('Здесь уже открыта игра. Чтобы закрыть её, ведущий может отправить /endgame.',
      { reply_markup: group ? open(running, 'Открыть игру') : invite(running) });
    const g = tables.create(ctx.chat.id, ctx.from.id);
    if (group) await ctx.reply(`${ctx.from.first_name} приглашает в игру «Банк». Нажмите, чтобы присоединиться.`, { reply_markup: open(g, '🎲 Присоединиться') });
    else await ctx.reply('Игра готова. Откройте её, чтобы присоединиться, и отправьте приглашение остальным игрокам.', { reply_markup: invite(g) });
  });

  bot.command('endgame', async (ctx) => {
    const g = tables.activeInChat(ctx.chat.id);
    if (!g || !ctx.from) return void await ctx.reply('Здесь нет открытой игры.');
    const allowed = ctx.from.id === g.adminId || ['creator', 'administrator'].includes((await ctx.getAuthor()).status);
    if (!allowed) return void await ctx.reply('Закончить игру может только ведущий или администратор группы.');
    tables.stop(g.id, ctx.from.id);
    await ctx.reply('Игра закрыта.');
  });

  bot.catch((e) => console.error('Bot error:', e.message));
  await bot.api.setMyCommands([
    { command: 'newgame', description: 'Начать новую игру' },
    { command: 'endgame', description: 'Закончить текущую игру' },
    { command: 'rules', description: 'Правила игры' },
  ]);
  bot.start().catch((e) => { console.error('The bot stopped:', e.message); process.exit(1); });
  return bot;
}
