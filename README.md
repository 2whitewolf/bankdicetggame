# Bank dice game for Telegram

A bot that opens a shared live game screen inside Telegram.

## Разовая игра с ноутбука

Нужны Node.js 22.18 или новее и интернет. Хостинг и настройка Mini App в BotFather не нужны.

1. В Telegram откройте @BotFather, отправьте `/newbot`, задайте имя и username, который заканчивается на `bot`. Скопируйте токен.
2. Установите Node.js (версия LTS) с https://nodejs.org.
3. Откройте терминал в папке с игрой и выполните:

       npm install && npm run party

4. Вставьте токен. Он сохранится только на этом компьютере, в файле `.env`.
5. Когда появится «Готово», откройте чат с ботом и отправьте `/newgame`.
6. Нажмите «Открыть игру» и «Войти в игру», затем в чате с ботом «Пригласить игроков», чтобы отправить приглашение друзьям.

Запускайте минут за 40 до игры. Новый адрес Cloudflare иногда начинает работать только через 5–20 минут. До этого игра идёт через медленный запасной адрес localhost.run, а потом сама переходит на быстрый.

Не закрывайте окно терминала и крышку ноутбука. Если запуск прервался, выполните `npm run party` снова: счёт сохранён, а быстрый адрес хранится ещё 30 минут. Остановить игру: Ctrl+C. Отключить и фоновый адрес: `npm run stop`.

Фон: `public/background.webp` (можно .jpg или .png). Уменьшенная копия для медленного адреса записана в `public/style.css`, в `--small`.

## Try it without Telegram

Needs Node 22.18 or newer.

    npm install
    npm start

Open the printed links in separate tabs, one per player. In this mode anyone can claim any name, so keep it on your own computer.

## Connect it to Telegram

1. In @BotFather, send `/newbot` and keep the token private.
2. Run the server somewhere always on, with an HTTPS address and a disk that survives restarts. Set `BOT_TOKEN`, `NODE_ENV=production`, and optionally `PORT` and `DB_PATH`. The bot opens the game at the address in `src/public-url.ts`; to use another one, change it there or set `PUBLIC_URL`. A Dockerfile is included; mount a disk at `/data`. Run one copy only.
3. Send the bot `/newgame`, in private or in a group.

The bot can run in one place at a time: stop `npm run party` on the laptop while the hosted game runs.

## Commands

- `/newgame` opens a game. The sender becomes its admin.
- `/endgame` closes it (game admin or group admins).
- `/rules` explains the game.

## Code

- `src/engine.ts`: all rules. `src/table.ts`: live games and timers. `src/server.ts`: live connections. `src/bot.ts`: Telegram messages. `public/`: the game screen. `src/party.ts`, `src/door.ts`, `src/keeper.ts`, `src/address.ts`: the laptop launcher and its tunnels.
- `npm test` runs the tests, `npm run check` checks the types.
