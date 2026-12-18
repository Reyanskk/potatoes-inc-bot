require('dotenv').config();

const path = require('path');
const fs = require('fs');

function envId(name) {
  return String(process.env[name] || '').trim();
}

module.exports = {
  token: envId('DISCORD_TOKEN'),
  clientId: envId('CLIENT_ID'),
  guildId: envId('GUILD_ID'),

  embedColor: 0x5865f2,

  // Welcome message posted when a human member joins (needs Server Members intent).
  // Leave WELCOME_CHANNEL_ID empty to turn it off. Placeholders: {user}, {server}, {memberCount}.
  welcome: {
    channelId: envId('WELCOME_CHANNEL_ID'),
    message:
      envId('WELCOME_MESSAGE') || 'Welcome {user} to **{server}**! You are member #{memberCount}.',
  },

  // Support tickets. Set TICKET_STAFF_ROLE_ID so staff can see and claim tickets.
  tickets: {
    panelChannelId: envId('TICKET_PANEL_CHANNEL_ID'),
    categoryId: envId('TICKET_CATEGORY_ID'),
    staffRoleId: envId('TICKET_STAFF_ROLE_ID'),
    logChannelId: envId('TICKET_LOG_CHANNEL_ID'),
    panelTitle: envId('TICKET_PANEL_TITLE') || '🎫 Support Tickets',
    panelDescription:
      envId('TICKET_PANEL_DESCRIPTION') ||
      'Need help? Click **Create Ticket** and a private channel will be opened for you.',
  },

  // Exact-match auto-replies (case-insensitive, trailing punctuation ignored).
  // Example: { trigger: 'rules', reply: 'Read the rules in #rules.' }
  autoReplies: [],

  // Optional data folder. Defaults to ./data next to this file.
  dataDir: envId('DATA_DIR') || path.join(__dirname, 'data'),
};
