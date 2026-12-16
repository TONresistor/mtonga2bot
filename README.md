<p align="center">
  <img src=".github/mtonga-banner.png" alt="MTONGA" width="100%">
</p>

<p align="center">
  <strong>A community-driven feedback board for the TON ecosystem.</strong><br>
  Share suggestions, report issues and vote on ideas directly in Telegram.<br>
  Inspired by Telegram’s official <a href="https://t.me/bugs">@bugs</a> Mini App and built on Telegram Serverless.
</p>

<p align="center">
  <a href="https://t.me/MTONGA2bot?startapp"><strong>Open Mini App</strong></a>
</p>

## Features

- Submit suggestions and report issues.
- Search and filter posts, vote on ideas and join discussions.
- Read posts in English or Russian with automatic translations. Comments stay in their original language.
- Receive Telegram notifications about activity on your posts.
- Moderate posts and comments with a team of admins.
- Use the interface in English, Russian or Simplified Chinese.

## Tech stack

| Component | Technology |
| --- | --- |
| Frontend | React, TypeScript, Vite |
| Backend | JavaScript on Telegram Serverless |
| Database | SQLite |
| Translations | OpenRouter |
| Background jobs | Telegram Serverless Tasks |

## Getting started

Use Node.js 22, npm and pnpm. Install the dependencies from the repository root.

```sh
npm ci
pnpm --dir app/frontend install --frozen-lockfile
```

### Configuration

1. Connect the Telegram Serverless CLI to a development bot.
2. Copy [the frontend example](app/frontend/.env.example) to `app/frontend/.env.local` and set the bot, support and group usernames. Frontend values are public.
3. Copy [the settings example](serverless-settings.example.json) to `serverless-settings.json` and fill in your admin IDs, Mini App URL and welcome message.

### Deployment

Confirm that the CLI targets your development bot, then run the checks, build and deploy.

```sh
npm run deploy
```

On the first deployment, initialize the database and apply your settings before opening the Mini App.

```sh
node scripts/configure-serverless.js
```

## License

[MIT](LICENSE)
