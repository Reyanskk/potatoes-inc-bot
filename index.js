const {
  Client,
  GatewayIntentBits,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  ActivityType,
  ButtonStyle,
  ComponentType,
  version: discordJsVersion,
} = require('discord.js');
const path = require('path');
const fs = require('fs');
const config = require('./config');
const { version: BOT_VERSION } = require('./package.json');

const COLOR = config.embedColor;
let client;

function textEmbed(description, extra = {}) {
  return { color: COLOR, description, ...extra };
}

async function respond(interaction, description, ephemeral = true) {
  const payload = { embeds: [textEmbed(description)], ephemeral };
  if (interaction.deferred || interaction.replied) return interaction.followUp(payload);
  return interaction.reply(payload);
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  if (!days && !hours) parts.push(`${seconds}s`);
  return parts.join(' ');
}

async function getTextChannel(guild, channelId) {
  if (!guild || !channelId) return null;
  let channel = guild.channels.cache.get(channelId);
  if (!channel) channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return null;
  return channel;
}

// ---------------------------------------------------------------------------
// Slash commands
// ---------------------------------------------------------------------------

const commands = [
  new SlashCommandBuilder().setName('ping').setDescription('Check the bot latency'),
  new SlashCommandBuilder().setName('help').setDescription('List the available commands'),
  new SlashCommandBuilder()
    .setName('serverinfo')
    .setDescription('Show information about this server'),
  new SlashCommandBuilder()
    .setName('addrole')
    .setDescription('Give a member a role')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addUserOption((option) =>
      option.setName('user').setDescription('The member').setRequired(true),
    )
    .addRoleOption((option) =>
      option.setName('role').setDescription('The role to add').setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName('removerole')
    .setDescription('Take a role away from a member')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addUserOption((option) =>
      option.setName('user').setDescription('The member').setRequired(true),
    )
    .addRoleOption((option) =>
      option.setName('role').setDescription('The role to remove').setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName('ticketpanel')
    .setDescription('Post the ticket panel (Create Ticket button)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  new SlashCommandBuilder()
    .setName('version')
    .setDescription('Show the bot version and uptime'),
].map((command) => command.toJSON());

const rest = new REST().setToken(config.token);

async function registerCommands(readyClient) {
  const appId = config.clientId || readyClient.user.id;
  if (config.guildId) {
    if (!readyClient.guilds.cache.has(config.guildId)) {
      console.warn(
        `GUILD_ID is set to ${config.guildId}, but the bot is not in that server yet — commands were not registered.`,
      );
      return;
    }
    await rest.put(Routes.applicationGuildCommands(appId, config.guildId), {
      body: commands,
    });
    console.log(`Registered ${commands.length} slash commands in guild ${config.guildId}`);
    return;
  }

  await rest.put(Routes.applicationCommands(appId), { body: commands });
  console.log(`Registered ${commands.length} global slash commands`);
}

// ---------------------------------------------------------------------------
// Role hierarchy checks
// ---------------------------------------------------------------------------

function checkRoleAction(actor, target, role, guild, action) {
  const me = guild.members.me;
  if (!me || !me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return { ok: false, message: 'I need the **Manage Roles** permission.' };
  }
  if (role.name === '@everyone') {
    return { ok: false, message: 'That role cannot be assigned.' };
  }
  if (role.managed) {
    return { ok: false, message: 'That role is managed by an integration and cannot be assigned.' };
  }
  if (me.roles.highest.position <= role.position) {
    return { ok: false, message: 'That role is above or equal to my highest role.' };
  }

  const isOwner = guild.ownerId === actor.id;
  if (!isOwner) {
    if (actor.roles.highest.position <= role.position) {
      return { ok: false, message: 'That role is above or equal to your highest role.' };
    }
    if (actor.id !== target.id && actor.roles.highest.position <= target.roles.highest.position) {
      return {
        ok: false,
        message: 'That member has a role above or equal to your highest role.',
      };
    }
  }

  const hasRole = target.roles.cache.has(role.id);
  if (action === 'add' && hasRole) {
    return { ok: false, message: `<@${target.id}> already has **${role.name}**.` };
  }
  if (action === 'remove' && !hasRole) {
    return { ok: false, message: `<@${target.id}> does not have **${role.name}**.` };
  }

  return { ok: true };
}

async function handleRoleCommand(interaction, action) {
  const guild = interaction.guild;
  const user = interaction.options.getUser('user', true);
  const role = interaction.options.getRole('role', true);
  const target = await guild.members.fetch(user.id).catch(() => null);

  if (!target) return respond(interaction, 'That user is not in this server.');

  const check = checkRoleAction(interaction.member, target, role, guild, action);
  if (!check.ok) return respond(interaction, check.message);

  const reason = `${action === 'add' ? 'Added' : 'Removed'} by ${interaction.user.tag} via /${
    action === 'add' ? 'addrole' : 'removerole'
  }`;

  try {
    if (action === 'add') {
      await target.roles.add(role, reason);
    } else {
      await target.roles.remove(role, reason);
    }
  } catch (error) {
    console.error(`Failed to ${action} role ${role.id}:`, error);
    return respond(
      interaction,
      `I couldn't ${action} **${role.name}**. Check my **Manage Roles** permission and role position.`,
    );
  }

  const verb = action === 'add' ? 'Added' : 'Removed';
  const preposition = action === 'add' ? 'to' : 'from';
  return respond(interaction, `✅ ${verb} **${role.name}** ${preposition} **${user.tag}**.`);
}

// ---------------------------------------------------------------------------
// Support tickets
// ---------------------------------------------------------------------------

const TICKET_STATE_FILE = path.join(config.dataDir, 'tickets.json');
const ticketState = { counter: 0, open: {} };

function loadTicketState() {
  try {
    const raw = JSON.parse(fs.readFileSync(TICKET_STATE_FILE, 'utf8'));
    ticketState.counter = Number(raw.counter) || 0;
    ticketState.open =
      raw.open && typeof raw.open === 'object' && !Array.isArray(raw.open) ? raw.open : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not read the ticket state:', error.message);
    }
  }
}

function saveTicketState() {
  try {
    fs.mkdirSync(path.dirname(TICKET_STATE_FILE), { recursive: true });
    fs.writeFileSync(TICKET_STATE_FILE, JSON.stringify(ticketState, null, 2));
  } catch (error) {
    console.warn('Could not save the ticket state:', error.message);
  }
}

function ticketNumberLabel(number) {
  return `#${String(number).padStart(4, '0')}`;
}

function canHandleTickets(member, guild) {
  if (!member) return false;
  if (guild && guild.ownerId === member.id) return true;
  if (member.permissions?.has(PermissionFlagsBits.Administrator)) return true;
  if (member.permissions?.has(PermissionFlagsBits.ManageChannels)) return true;
  return Boolean(
    config.tickets.staffRoleId && member.roles.cache.has(config.tickets.staffRoleId),
  );
}

function ticketEmbed(ticket) {
  return {
    color: COLOR,
    title: `🎫 Ticket ${ticketNumberLabel(ticket.ticketId)}`,
    description: `Opened by <@${ticket.userId}>.`,
    fields: [
      {
        name: 'Status',
        value: ticket.claimedBy ? `Claimed by <@${ticket.claimedBy}>` : '🟡 Waiting for staff',
        inline: true,
      },
      {
        name: 'Opened',
        value: `<t:${Math.floor(ticket.createdAt / 1000)}:R>`,
        inline: true,
      },
    ],
    footer: { text: 'Use the buttons below to claim or close this ticket' },
    timestamp: new Date(ticket.createdAt).toISOString(),
  };
}

function ticketComponents(ticket) {
  return [
    {
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.Button,
          style: ButtonStyle.Success,
          custom_id: 'ticket_claim',
          label: ticket.claimedBy ? 'Claimed' : 'Claim ticket',
          emoji: { name: '🙋' },
          disabled: Boolean(ticket.claimedBy),
        },
        {
          type: ComponentType.Button,
          style: ButtonStyle.Danger,
          custom_id: 'ticket_close',
          label: 'Close ticket',
          emoji: { name: '🔒' },
        },
      ],
    },
  ];
}

function ticketPanelPayload() {
  return {
    embeds: [
      {
        color: COLOR,
        title: config.tickets.panelTitle,
        description: config.tickets.panelDescription,
        footer: { text: 'One open ticket per member' },
      },
    ],
    components: [
      {
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.Button,
            style: ButtonStyle.Primary,
            custom_id: 'ticket_create',
            label: 'Create Ticket',
            emoji: { name: '🎫' },
          },
        ],
      },
    ],
  };
}

async function handleTicketPanel(interaction) {
  const guild = interaction.guild;
  const channel = config.tickets.panelChannelId
    ? await getTextChannel(guild, config.tickets.panelChannelId)
    : interaction.channel;

  if (!channel || !channel.isTextBased()) {
    return respond(
      interaction,
      'I couldn’t find the ticket panel channel. Check `TICKET_PANEL_CHANNEL_ID`.',
    );
  }

  const permissions = channel.permissionsFor(guild.members.me);
  if (
    permissions &&
    !permissions.has([
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.EmbedLinks,
    ])
  ) {
    return respond(
      interaction,
      `I don’t have permission to post in <#${channel.id}> (need View Channel, Send Messages, Embed Links).`,
    );
  }

  try {
    await channel.send(ticketPanelPayload());
  } catch (error) {
    console.error('Failed to post the ticket panel:', error);
    return respond(interaction, 'I couldn’t post the ticket panel there.');
  }

  return respond(interaction, `✅ Ticket panel posted in <#${channel.id}>.`);
}

async function handleTicketCreate(interaction) {
  const guild = interaction.guild;
  if (!guild || !interaction.member) {
    return respond(interaction, 'Tickets can only be opened inside a server.');
  }

  const existing = Object.entries(ticketState.open).find(
    ([, ticket]) => ticket.guildId === guild.id && ticket.userId === interaction.user.id,
  );
  if (existing) {
    const [channelId] = existing;
    const channel =
      guild.channels.cache.get(channelId) ||
      (await guild.channels.fetch(channelId).catch(() => null));
    if (channel) {
      return respond(interaction, `You already have an open ticket: <#${channel.id}>.`);
    }
    delete ticketState.open[channelId];
    saveTicketState();
  }

  const me = guild.members.me;
  if (!me || !me.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return respond(interaction, 'I need **Manage Channels** to open ticket channels.');
  }

  let category = null;
  if (config.tickets.categoryId) {
    category = guild.channels.cache.get(config.tickets.categoryId) || null;
    if (!category) {
      return respond(
        interaction,
        'The configured ticket category was not found. Check `TICKET_CATEGORY_ID`.',
      );
    }
  }

  let staffRole = null;
  if (config.tickets.staffRoleId) {
    staffRole = guild.roles.cache.get(config.tickets.staffRoleId) || null;
    if (!staffRole) {
      console.warn(
        `TICKET_STAFF_ROLE_ID is set to ${config.tickets.staffRoleId}, but that role was not found.`,
      );
    }
  }

  const safeName =
    interaction.user.username
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20) || 'user';
  let channelName = `ticket-${safeName}`;
  if (guild.channels.cache.some((channel) => channel.name === channelName)) {
    channelName = `${channelName}-${Date.now().toString(36).slice(-4)}`;
  }

  const overwrites = [
    {
      id: guild.roles.everyone.id,
      deny: [PermissionFlagsBits.ViewChannel],
    },
    {
      id: interaction.user.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ],
    },
    {
      id: me.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ],
    },
  ];

  if (staffRole) {
    overwrites.push({
      id: staffRole.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ],
    });
  }

  let channel;
  try {
    channel = await guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: category?.id,
      topic: `Support ticket for ${interaction.user.tag} (${interaction.user.id})`,
      permissionOverwrites: overwrites,
      reason: `Ticket opened by ${interaction.user.tag}`,
    });
  } catch (error) {
    console.error('Failed to create ticket channel:', error);
    return respond(
      interaction,
      'I couldn’t create the ticket channel. Check **Manage Channels** and the configured category.',
    );
  }

  ticketState.counter += 1;
  const ticket = {
    ticketId: ticketState.counter,
    guildId: guild.id,
    userId: interaction.user.id,
    channelId: channel.id,
    claimedBy: null,
    createdAt: Date.now(),
    messageId: null,
  };

  try {
    const notice = await channel.send({
      content: `<@${interaction.user.id}>${staffRole ? ` <@&${staffRole.id}>` : ''}`,
      embeds: [ticketEmbed(ticket)],
      components: ticketComponents(ticket),
      allowedMentions: {
        users: [interaction.user.id],
        roles: staffRole ? [staffRole.id] : [],
      },
    });
    ticket.messageId = notice.id;
  } catch (error) {
    console.warn('Could not post the ticket notice:', error.message);
  }

  ticketState.open[channel.id] = ticket;
  saveTicketState();

  return respond(interaction, `🎫 Created your ticket: <#${channel.id}>.`);
}

async function handleTicketClaim(interaction) {
  const ticket = ticketState.open[interaction.channelId];
  if (!ticket) return respond(interaction, 'This channel is not an open ticket.');
  if (!canHandleTickets(interaction.member, interaction.guild)) {
    return respond(interaction, 'Only staff can claim tickets.');
  }
  if (ticket.claimedBy && ticket.claimedBy !== interaction.user.id) {
    return respond(interaction, `This ticket is already claimed by <@${ticket.claimedBy}>.`);
  }
  if (ticket.claimedBy === interaction.user.id) {
    return respond(interaction, 'You already claimed this ticket.');
  }

  ticket.claimedBy = interaction.user.id;
  saveTicketState();

  try {
    return await interaction.update({
      embeds: [ticketEmbed(ticket)],
      components: ticketComponents(ticket),
    });
  } catch (error) {
    console.warn('Could not update the ticket notice:', error.message);
    return respond(interaction, `🙋 Claimed by <@${interaction.user.id}>.`);
  }
}

function canCloseTicket(member, guild, ticket) {
  if (!member) return false;
  if (member.id === ticket.userId) return true;
  return canHandleTickets(member, guild);
}

async function handleTicketClose(interaction) {
  const ticket = ticketState.open[interaction.channelId];
  if (!ticket) return respond(interaction, 'This channel is not an open ticket.');
  if (!canCloseTicket(interaction.member, interaction.guild, ticket)) {
    return respond(interaction, 'Only the ticket owner or staff can close this ticket.');
  }

  return interaction.reply({
    embeds: [textEmbed('Close this ticket? The channel will be deleted in 4 seconds.')],
    components: [
      {
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.Button,
            style: ButtonStyle.Danger,
            custom_id: 'ticket_close_confirm',
            label: 'Close ticket',
            emoji: { name: '🔒' },
          },
          {
            type: ComponentType.Button,
            style: ButtonStyle.Secondary,
            custom_id: 'ticket_close_cancel',
            label: 'Cancel',
          },
        ],
      },
    ],
    ephemeral: true,
  });
}

async function handleTicketCloseConfirm(interaction) {
  const ticket = ticketState.open[interaction.channelId];
  if (!ticket) return respond(interaction, 'This ticket is already closed.');
  if (!canCloseTicket(interaction.member, interaction.guild, ticket)) {
    return respond(interaction, 'Only the ticket owner or staff can close this ticket.');
  }

  await interaction
    .update({ embeds: [textEmbed('🔒 Closing this ticket in 4 seconds...')], components: [] })
    .catch(() => {});

  delete ticketState.open[interaction.channelId];
  saveTicketState();

  if (config.tickets.logChannelId) {
    const logChannel = await getTextChannel(interaction.guild, config.tickets.logChannelId);
    if (logChannel) {
      await logChannel
        .send({
          embeds: [
            {
              color: 0xed4245,
              title: `🎫 Ticket ${ticketNumberLabel(ticket.ticketId)} closed`,
              fields: [
                { name: 'Opened by', value: `<@${ticket.userId}>`, inline: true },
                {
                  name: 'Claimed by',
                  value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : 'Nobody',
                  inline: true,
                },
                { name: 'Closed by', value: `<@${interaction.user.id}>`, inline: true },
              ],
              timestamp: new Date().toISOString(),
            },
          ],
        })
        .catch((error) => console.warn('Could not log the ticket close:', error.message));
    }
  }

  const channel = interaction.channel;
  setTimeout(() => {
    channel?.delete(`Ticket closed by ${interaction.user.tag}`).catch(() => {});
  }, 4000);
}

async function handleTicketCloseCancel(interaction) {
  return interaction
    .update({ embeds: [textEmbed('Close cancelled.')], components: [] })
    .catch(() => {});
}

async function pruneTickets(readyClient) {
  let changed = false;
  for (const [channelId, ticket] of Object.entries(ticketState.open)) {
    const guild = readyClient.guilds.cache.get(ticket.guildId);
    if (!guild) continue;
    const channel =
      guild.channels.cache.get(channelId) ||
      (await guild.channels.fetch(channelId).catch(() => null));
    if (!channel) {
      delete ticketState.open[channelId];
      changed = true;
    }
  }
  if (changed) saveTicketState();
}

// ---------------------------------------------------------------------------
// Welcome and auto-replies
// ---------------------------------------------------------------------------

async function handleWelcome(member) {
  if (member.user.bot) return;
  const channel = await getTextChannel(member.guild, config.welcome.channelId);
  if (!channel) return;

  const description = String(config.welcome.message || '')
    .replaceAll('{user}', `<@${member.id}>`)
    .replaceAll('{server}', member.guild.name)
    .replaceAll('{memberCount}', String(member.guild.memberCount));

  await channel
    .send({
      embeds: [
        textEmbed(description, {
          title: '👋 Welcome!',
          timestamp: new Date().toISOString(),
        }),
      ],
      allowedMentions: { users: [member.id] },
    })
    .catch((error) => console.warn('Could not send the welcome message:', error.message));
}

const autoReplyCooldowns = new Map();
const AUTO_REPLY_COOLDOWN_MS = 10_000;

function normaliseTrigger(content) {
  return String(content || '')
    .trim()
    .toLowerCase()
    .replace(/[!?.,]+$/g, '')
    .trim();
}

const AUTO_REPLIES = (config.autoReplies || [])
  .filter((entry) => entry && entry.trigger && entry.reply)
  .map((entry) => ({ trigger: normaliseTrigger(entry.trigger), reply: String(entry.reply) }));

async function handleAutoReply(message) {
  if (!message.guild || message.author.bot) return;
  if (typeof message.content !== 'string' || !message.content.trim()) return;
  if (!AUTO_REPLIES.length) return;

  const text = normaliseTrigger(message.content);
  const entry = AUTO_REPLIES.find((reply) => reply.trigger === text);
  if (!entry) return;

  const key = `${message.channelId}:${entry.trigger}`;
  const now = Date.now();
  if ((autoReplyCooldowns.get(key) ?? 0) > now) return;
  autoReplyCooldowns.set(key, now + AUTO_REPLY_COOLDOWN_MS);

  await message
    .reply({
      embeds: [textEmbed(entry.reply)],
      allowedMentions: { repliedUser: true },
    })
    .catch(() => {});
}

// ---------------------------------------------------------------------------
// Client setup and handlers
// ---------------------------------------------------------------------------

function createClient({ members = false, content = false } = {}) {
  const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages];
  if (members) intents.push(GatewayIntentBits.GuildMembers);
  if (content) intents.push(GatewayIntentBits.MessageContent);
  return new Client({ intents });
}

function warnMembersIntent() {
  console.warn(
    'Server Members intent is not enabled in the Developer Portal — welcome messages are off.',
  );
}

function warnContentIntent() {
  console.warn(
    'Message Content intent is not enabled in the Developer Portal — auto-replies are off.',
  );
}

function registerClientHandlers(candidate) {
  candidate.once(Events.ClientReady, async (readyClient) => {
    console.log(`Logged in as ${readyClient.user.tag} (${readyClient.user.id})`);

    Promise.resolve(
      readyClient.user.setPresence({
        status: 'online',
        activities: [{ type: ActivityType.Listening, name: '/help' }],
      }),
    ).catch((error) => console.warn('Could not set presence:', error.message));

    try {
      await registerCommands(readyClient);
    } catch (error) {
      console.error('Failed to register slash commands:', error);
    }

    await pruneTickets(readyClient).catch((error) =>
      console.warn('Could not prune stale tickets:', error.message),
    );
  });

  candidate.on(Events.Error, (error) => console.error('Client error:', error));
  candidate.on(Events.Warn, (warning) => console.warn('Client warning:', warning));

  candidate.on(Events.GuildMemberAdd, (member) => {
    handleWelcome(member).catch((error) => console.error('Welcome handler failed:', error));
  });

  candidate.on(Events.MessageCreate, (message) => {
    handleAutoReply(message).catch((error) => console.error('Auto-reply failed:', error));
  });

  candidate.on(Events.ChannelDelete, (channel) => {
    if (channel.id && ticketState.open[channel.id]) {
      delete ticketState.open[channel.id];
      saveTicketState();
    }
  });

  candidate.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isButton()) {
        switch (interaction.customId) {
          case 'ticket_create':
            await handleTicketCreate(interaction);
            break;
          case 'ticket_claim':
            await handleTicketClaim(interaction);
            break;
          case 'ticket_close':
            await handleTicketClose(interaction);
            break;
          case 'ticket_close_confirm':
            await handleTicketCloseConfirm(interaction);
            break;
          case 'ticket_close_cancel':
            await handleTicketCloseCancel(interaction);
            break;
          default:
            break;
        }
        return;
      }

      if (!interaction.isChatInputCommand()) return;

      switch (interaction.commandName) {
        case 'ping': {
          const sent = await interaction.reply({
            embeds: [textEmbed('Pinging...')],
            fetchReply: true,
          });
          const roundtrip = sent.createdTimestamp - interaction.createdTimestamp;
          await interaction.editReply({
            embeds: [
              textEmbed(
                `🏓 **Pong!**\n**Roundtrip:** ${roundtrip}ms\n**WebSocket:** ${Math.round(
                  candidate.ws.ping,
                )}ms`,
              ),
            ],
          });
          break;
        }

        case 'help': {
          await interaction.reply({
            embeds: [
              {
                color: COLOR,
                title: '📖 Commands',
                fields: [
                  {
                    name: 'General',
                    value: [
                      '`/ping` — check the bot latency',
                      '`/serverinfo` — server details',
                      '`/version` — bot version and uptime',
                    ].join('\n'),
                  },
                  {
                    name: 'Roles',
                    value: [
                      '`/addrole user role` — give a role *(Manage Roles)*',
                      '`/removerole user role` — remove a role *(Manage Roles)*',
                    ].join('\n'),
                  },
                  {
                    name: 'Tickets',
                    value: [
                      '`/ticketpanel` — post the Create Ticket panel *(Manage Channels)*',
                      'Inside a ticket: **Claim ticket** / **Close ticket** buttons',
                    ].join('\n'),
                  },
                ],
                footer: { text: `Starter Bot v${BOT_VERSION}` },
              },
            ],
          });
          break;
        }

        case 'serverinfo': {
          await interaction.deferReply();
          const guild = interaction.guild;
          const owner = await guild.fetchOwner().catch(() => null);
          const embed = {
            color: COLOR,
            title: `📊 ${guild.name}`,
            fields: [
              { name: 'Members', value: String(guild.memberCount), inline: true },
              { name: 'Owner', value: owner ? `<@${owner.id}>` : 'Unknown', inline: true },
              { name: 'Roles', value: String(guild.roles.cache.size), inline: true },
              {
                name: 'Created',
                value: `<t:${Math.floor(guild.createdTimestamp / 1000)}:F>`,
                inline: false,
              },
              {
                name: 'Boosts',
                value: String(guild.premiumSubscriptionCount ?? 0),
                inline: true,
              },
            ],
            footer: { text: `Server ID: ${guild.id}` },
          };
          const icon = guild.iconURL({ size: 128 });
          if (icon) embed.thumbnail = { url: icon };
          await interaction.editReply({ embeds: [embed] });
          break;
        }

        case 'addrole':
          await handleRoleCommand(interaction, 'add');
          break;

        case 'removerole':
          await handleRoleCommand(interaction, 'remove');
          break;

        case 'ticketpanel':
          await handleTicketPanel(interaction);
          break;

        case 'version': {
          const uptime = candidate.uptime ?? 0;
          await interaction.reply({
            embeds: [
              {
                color: COLOR,
                title: '🤖 Starter Bot Version',
                fields: [
                  { name: 'Version', value: `v${BOT_VERSION}`, inline: true },
                  { name: 'discord.js', value: discordJsVersion, inline: true },
                  { name: 'Node', value: process.version, inline: true },
                  { name: 'Uptime', value: formatDuration(uptime), inline: true },
                  {
                    name: 'Servers',
                    value: String(candidate.guilds.cache.size),
                    inline: true,
                  },
                ],
                timestamp: new Date().toISOString(),
              },
            ],
          });
          break;
        }

        default:
          await respond(interaction, 'Unknown command.');
      }
    } catch (error) {
      console.error('Interaction handler failed:', error);
      const fallback = {
        embeds: [textEmbed('Something went wrong running that command.')],
        ephemeral: true,
      };
      if (interaction.isRepliable()) {
        if (interaction.replied || interaction.deferred) {
          await interaction.followUp(fallback).catch(() => {});
        } else {
          await interaction.reply(fallback).catch(() => {});
        }
      }
    }
  });
}

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  if (client) await Promise.resolve(client.destroy()).catch(() => {});
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

async function start() {
  if (!config.token) {
    throw new Error('DISCORD_TOKEN is missing. Add it to .env or Wispbyte Startup variables.');
  }

  loadTicketState();

  const plans = [
    { members: true, content: true },
    { members: false, content: true },
    { members: false, content: false },
  ];

  for (let index = 0; index < plans.length; index++) {
    const plan = plans[index];
    const candidate = createClient(plan);
    client = candidate;
    registerClientHandlers(candidate);

    try {
      await candidate.login(config.token);

      if (!plan.members) warnMembersIntent();
      if (!plan.content) warnContentIntent();
      return;
    } catch (error) {
      if (!/disallowed intents/i.test(String(error?.message || ''))) throw error;

      console.warn(
        `Discord rejected privileged intents (attempt ${index + 1}/${plans.length}) — retrying with fewer.`,
      );
      await Promise.resolve(candidate.destroy()).catch(() => {});
    }
  }

  throw new Error(
    'Discord rejected every intent combination. Check the Developer Portal → Bot → Privileged Gateway Intents.',
  );
}

start().catch((error) => {
  console.error('Failed to start the bot:', error);
  process.exit(1);
});
