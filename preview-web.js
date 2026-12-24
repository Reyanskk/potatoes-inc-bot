// Local preview of the landing page + live status dashboard using sample data.
// Usage: npm run preview  → opens http://localhost:4173
// Does not connect to Discord.

const { startWebServer } = require('./web');
const { version: BOT_VERSION } = require('./package.json');
const { version: discordJsVersion } = require('discord.js');

const port = Number.parseInt(process.env.WEB_PORT || process.env.PORT || '4173', 10);
const startedAt = Date.now();

function previewStatus() {
  return {
    online: true,
    version: BOT_VERSION,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000) + 5 * 3600 + 42,
    pingMs: 38,
    guildCount: 1,
    memberCount: 28,
    commandCount: 20,
    bot: {
      id: '1583443029245825064',
      name: 'Potatoes INC.',
      username: 'Potatoes INC.',
      tag: 'Potatoes INC.',
      avatar: '',
    },
    nodeVersion: process.version,
    discordJsVersion,
    inviteUrl: '',
    botInviteUrl:
      'https://discord.com/oauth2/authorize?client_id=1583443029245825064&permissions=1409403920&integration_type=0&scope=bot%20applications.commands',
    updatedAt: new Date().toISOString(),
  };
}

startWebServer({ getStatus: previewStatus, port, host: '127.0.0.1' }).then((server) => {
  if (!server) process.exit(1);
  const address = server.address();
  console.log(`Preview ready: http://localhost:${address.port}`);
});
