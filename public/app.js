(() => {
  'use strict';

  const FALLBACK_BOT_INVITE =
    'https://discord.com/oauth2/authorize?client_id=1583443029245825064&permissions=1409403920&integration_type=0&scope=bot%20applications.commands';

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

  // -------------------------------------------------------------------------
  // Mr Potato mascot: cute side companion, click for hops + sparkles.
  // -------------------------------------------------------------------------

  const POTATO_LINES = [
    'Hi there! 🥔',
    'I’m Mr Potato! 👋',
    'Boop! 😄',
    'Mr Potato power! ✨',
    'Hehe, that tickles! 💛',
    'Stay awhile! 🌟',
    'You’re awesome! 💚',
    'Click me again! 👆',
  ];
  const POTATO_STATUS_LINES_ONLINE = ['Bot’s awake! ⚡', 'All systems spud-tacular! 🚀'];
  const POTATO_STATUS_LINES_OFFLINE = ['Zzz… bot’s napping 💤', 'Wake the bot? ⏰'];
  const POTATO_EMOJIS = ['💛', '✨', '💚', '⭐', '🥔', '💫'];

  const potatoPal = $('potato-pal');
  const potatoBubble = $('potato-bubble');
  const potatoWrap = document.querySelector('.potato-pal-wrap');
  const potatoSvg = document.querySelector('.potato-svg');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  let potatoLineIndex = 0;
  let potatoClickCount = 0;
  let potatoBubbleTimer = 0;
  let potatoHappyTimer = 0;
  let potatoLookFrame = 0;

  function showPotatoBubble(text, duration = 2200) {
    if (!potatoBubble) return;
    potatoBubble.textContent = text;
    potatoBubble.classList.add('is-visible');
    window.clearTimeout(potatoBubbleTimer);
    potatoBubbleTimer = window.setTimeout(() => {
      potatoBubble.classList.remove('is-visible');
    }, duration);
  }

  function nextPotatoLine() {
    if (potatoClickCount > 0 && potatoClickCount % 4 === 0 && latestStatus) {
      const pool = latestStatus.online ? POTATO_STATUS_LINES_ONLINE : POTATO_STATUS_LINES_OFFLINE;
      return pool[Math.floor(potatoClickCount / 4 - 1) % pool.length];
    }
    return POTATO_LINES[potatoLineIndex++ % POTATO_LINES.length];
  }

  function spawnPotatoParticles() {
    if (!potatoWrap || reduceMotion.matches) return;
    for (let index = 0; index < 6; index += 1) {
      const particle = document.createElement('span');
      particle.className = 'potato-particle';
      particle.textContent = POTATO_EMOJIS[Math.floor(Math.random() * POTATO_EMOJIS.length)];
      particle.style.left = `${36 + Math.random() * 36}%`;
      particle.style.bottom = `${36 + Math.random() * 22}%`;
      particle.style.fontSize = `${14 + Math.random() * 11}px`;
      particle.style.setProperty('--dx', `${(Math.random() - 0.5) * 130}px`);
      particle.style.setProperty('--rot', `${(Math.random() - 0.5) * 80}deg`);
      particle.style.animationDuration = `${0.8 + Math.random() * 0.45}s`;
      potatoWrap.appendChild(particle);
      const remove = () => particle.remove();
      particle.addEventListener('animationend', remove, { once: true });
      window.setTimeout(remove, 1600);
    }
  }

  function reactPotato() {
    if (!potatoPal) return;
    potatoClickCount += 1;
    potatoPal.classList.remove('is-happy');
    // Force a reflow so rapid clicks restart the hop animation.
    void potatoPal.offsetWidth;
    potatoPal.classList.add('is-happy');
    window.clearTimeout(potatoHappyTimer);
    potatoHappyTimer = window.setTimeout(() => potatoPal.classList.remove('is-happy'), 720);
    showPotatoBubble(nextPotatoLine());
    spawnPotatoParticles();
  }

  function movePotatoEyes(clientX, clientY) {
    potatoLookFrame = 0;
    if (!potatoPal || !potatoSvg) return;
    const rect = potatoSvg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height * 0.52;
    const dx = Math.max(-1, Math.min(1, (clientX - centerX) / 240));
    const dy = Math.max(-1, Math.min(1, (clientY - centerY) / 220));
    potatoPal.style.setProperty('--look-x', `${(dx * 5).toFixed(2)}px`);
    potatoPal.style.setProperty('--look-y', `${(dy * 4).toFixed(2)}px`);
  }

  if (potatoPal) {
    potatoPal.addEventListener('click', reactPotato);
    window.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerType === 'touch' || reduceMotion.matches) return;
        const { clientX, clientY } = event;
        if (potatoLookFrame) return;
        potatoLookFrame = window.requestAnimationFrame(() => movePotatoEyes(clientX, clientY));
      },
      { passive: true },
    );
    document.documentElement.addEventListener('pointerleave', () => {
      potatoPal.style.setProperty('--look-x', '0px');
      potatoPal.style.setProperty('--look-y', '0px');
    });

    // A little hello wave of the bubble on first load.
    window.setTimeout(() => {
      if (potatoClickCount === 0) showPotatoBubble('Hi, I’m Mr Potato! 🥔', 3200);
    }, 1400);
  }

  const refreshButton = $('status-refresh');
  if (refreshButton) {
    refreshButton.addEventListener('click', () => refreshStatus(true));
  }

  setInterval(updateUptimeLabels, 1000);
  setInterval(() => refreshStatus(false), 15000);
  refreshStatus(false);
})();
