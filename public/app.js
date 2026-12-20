(() => {
  'use strict';

  const FALLBACK_BOT_INVITE =
    'https://discord.com/oauth2/authorize?client_id=1583443029245825064&permissions=268553232&integration_type=0&scope=bot%20applications.commands';

  let latestStatus = null;
  let fetchedAt = 0;

  const $ = (id) => document.getElementById(id);

  function safeHttpUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try {
      const url = new URL(raw);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
    } catch {
      return '';
    }
  }

  function setText(id, value) {
    const el = $(id);
    if (el) el.textContent = value;
  }

  function formatNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString() : '—';
  }

  function formatUptime(totalSeconds) {
    const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    if (!Number.isFinite(seconds)) return '—';
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) return `${minutes}m ${secs}s`;
    return `${secs}s`;
  }

  function currentUptime() {
    if (!latestStatus || !latestStatus.online) return latestStatus ? 0 : null;
    const elapsed = fetchedAt ? (Date.now() - fetchedAt) / 1000 : 0;
    return (Number(latestStatus.uptimeSeconds) || 0) + elapsed;
  }

  function updateUptimeLabels() {
    const uptime = currentUptime();
    if (uptime === null) return;
    const label = latestStatus && latestStatus.online ? formatUptime(uptime) : 'Offline';
    setText('hero-uptime', label);
    setText('stat-uptime', label);
    setText('status-uptime', label);
  }

  function applyAvatar(imageId, fallbackId, avatarUrl, name) {
    const image = $(imageId);
    const fallback = $(fallbackId);
    if (!image || !fallback) return;
    const url = safeHttpUrl(avatarUrl);
    if (!url) {
      image.hidden = true;
      image.removeAttribute('src');
      fallback.hidden = false;
      return;
    }
    image.alt = name ? `${name} avatar` : 'Bot avatar';
    image.onload = () => {
      image.hidden = false;
      fallback.hidden = true;
    };
    image.onerror = () => {
      image.hidden = true;
      fallback.hidden = false;
    };
    image.src = url;
  }

  function setStatusBadge(prefix, online, label) {
    const badge = $(`${prefix}-live-badge`);
    if (badge) {
      badge.classList.toggle('is-online', Boolean(online));
      badge.classList.toggle('is-offline', !online);
    }
    const dot = $(prefix === 'hero' ? 'hero-status-dot' : 'status-dot');
    if (dot) {
      dot.classList.toggle('is-online', Boolean(online));
      dot.classList.toggle('is-offline', !online);
    }
    setText(prefix === 'hero' ? 'hero-status-label' : 'status-label', label);
  }

  function resetAvatar(imageId, fallbackId) {
    const image = $(imageId);
    const fallback = $(fallbackId);
    if (image) {
      image.hidden = true;
      image.removeAttribute('src');
    }
    if (fallback) fallback.hidden = false;
  }

  function setInviteLinks(data) {
    const botInvite = safeHttpUrl(data && data.botInviteUrl) || FALLBACK_BOT_INVITE;
    document.querySelectorAll('.js-bot-invite').forEach((link) => {
      link.href = botInvite;
    });

    const serverInvite = safeHttpUrl(data && data.inviteUrl);
    document.querySelectorAll('.js-server-invite').forEach((link) => {
      if (serverInvite) {
        link.href = serverInvite;
        link.hidden = false;
      } else {
        link.hidden = true;
      }
    });
  }

  function renderOnline(data) {
    latestStatus = data;
    fetchedAt = Date.now();
    const bot = data.bot || {};
    const version = data.version ? `v${data.version}` : 'v—';

    setStatusBadge('hero', true, 'Bot online');
    setStatusBadge('status', true, 'Bot online');

    setText('hero-bot-name', bot.name || 'Potatoes INC.');
    setText('hero-bot-username', bot.tag || bot.username || 'Discord bot');
    setText('hero-version', version);

    setText('status-bot-name', bot.name || 'Potatoes INC.');
    setText('status-username', bot.tag || bot.username || 'Discord bot');
    setText('status-version', version);

    setText('hero-ping', `${Math.round(Number(data.pingMs) || 0)} ms`);
    setText('hero-guilds', formatNumber(data.guildCount));
    setText('hero-members', formatNumber(data.memberCount));

    setText('stat-members', formatNumber(data.memberCount));
    setText('stat-guilds', formatNumber(data.guildCount));
    setText('stat-commands', formatNumber(data.commandCount));

    setText('status-ping', `${Math.round(Number(data.pingMs) || 0)} ms`);
    setText('status-guilds', formatNumber(data.guildCount));
    setText('status-members', formatNumber(data.memberCount));
    setText('status-commands', formatNumber(data.commandCount));
    setText('status-node', data.nodeVersion || '—');
    setText('status-discordjs', data.discordJsVersion || '—');
    setText('footer-version', version);

    updateUptimeLabels();

    applyAvatar('hero-avatar', 'hero-avatar-fallback', bot.avatar, bot.name);
    applyAvatar('status-avatar', 'status-avatar-fallback', bot.avatar, bot.name);
    setInviteLinks(data);

    const updated = data.updatedAt ? new Date(data.updatedAt) : new Date();
    setText('status-updated', `Last checked ${updated.toLocaleTimeString()}`);
  }

  function renderOffline(data) {
    latestStatus = { online: false };
    fetchedAt = Date.now();
    setStatusBadge('hero', false, 'Bot offline');
    setStatusBadge('status', false, 'Bot offline');

    setText('hero-bot-username', 'Status unavailable');
    setText('status-username', 'Status unavailable');
    setText('hero-uptime', 'Offline');
    setText('stat-uptime', 'Offline');
    setText('status-uptime', 'Offline');
    setText('hero-ping', '—');
    setText('status-ping', '—');
    setText('hero-version', data && data.version ? `v${data.version}` : 'v—');
    setText('status-version', data && data.version ? `v${data.version}` : 'v—');
    setText('footer-version', data && data.version ? `v${data.version}` : 'v—');
    resetAvatar('hero-avatar', 'hero-avatar-fallback');
    resetAvatar('status-avatar', 'status-avatar-fallback');
    if (data) setInviteLinks(data);
    setText(
      'status-updated',
      `Last check failed at ${new Date().toLocaleTimeString()} — retrying automatically`,
    );
  }

  async function refreshStatus(manual = false) {
    const button = $('status-refresh');
    if (button && manual) {
      button.disabled = true;
      button.textContent = 'Refreshing…';
    }
    try {
      const response = await fetch('/api/status', { cache: 'no-store' });
      if (!response.ok) throw new Error(`Status request failed (${response.status})`);
      const data = await response.json();
      if (data && data.online) renderOnline(data);
      else renderOffline(data);
    } catch {
      renderOffline(null);
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = 'Refresh';
      }
    }
  }

  const refreshButton = $('status-refresh');
  if (refreshButton) {
    refreshButton.addEventListener('click', () => refreshStatus(true));
  }

  setInterval(updateUptimeLabels, 1000);
  setInterval(() => refreshStatus(false), 15000);
  refreshStatus(false);
})();
