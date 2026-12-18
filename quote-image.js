// Renders quote-bot style PNG quote cards with @napi-rs/canvas.
// Layout: dark gradient background, line-art potato mascot on the left,
// right-aligned quote + attribution on the right, watermark bottom-right.

const path = require('path');
const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');

const WIDTH = 1200;
const HEIGHT = 630;
const TEXT_RIGHT = 1134;
const TEXT_LEFT = 606;
const MAX_TEXT_WIDTH = TEXT_RIGHT - TEXT_LEFT;

const FONT_DIR = path.join(__dirname, 'assets', 'fonts');
let fontsRegistered = false;

function ensureFonts() {
  if (fontsRegistered) return;
  GlobalFonts.registerFromPath(path.join(FONT_DIR, 'Poppins-Regular.ttf'), 'QuoteRegular');
  GlobalFonts.registerFromPath(path.join(FONT_DIR, 'Poppins-Medium.ttf'), 'QuoteMedium');
  GlobalFonts.registerFromPath(path.join(FONT_DIR, 'Poppins-SemiBold.ttf'), 'QuoteSemiBold');
  fontsRegistered = true;
}

function wrapText(ctx, text, maxWidth) {
  const paragraphs = String(text)
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const lines = [];

  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push('');
      continue;
    }

    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
        continue;
      }
      if (current) {
        lines.push(current);
        current = '';
      }
      if (ctx.measureText(word).width <= maxWidth) {
        current = word;
        continue;
      }
      // Break a single word that is wider than the line.
      let chunk = '';
      for (const char of word) {
        const test = chunk + char;
        if (ctx.measureText(test).width <= maxWidth) {
          chunk = test;
        } else {
          if (chunk) lines.push(chunk);
          chunk = char;
        }
      }
      current = chunk;
    }
    if (current) lines.push(current);
  }

  return lines;
}

function fitLines(ctx, text, maxWidth, maxLines) {
  const lines = wrapText(ctx, text, maxWidth);
  if (lines.length <= maxLines) return lines;

  let candidate = String(text).trim();
  let fitted = lines;

  for (let attempt = 0; attempt < 24 && fitted.length > maxLines; attempt += 1) {
    const ratio = maxLines / fitted.length;
    const nextLength = Math.max(1, Math.floor(candidate.length * ratio * 0.94));
    candidate = candidate.slice(0, nextLength).trimEnd();
    fitted = wrapText(ctx, candidate, maxWidth);
  }

  const result = fitted.slice(0, maxLines);
  if (result.length) {
    const lastIndex = result.length - 1;
    let last = `${result[lastIndex].replace(/[\s.,;:!?-]+$/, '')}…`;
    while (last.length > 1 && ctx.measureText(last).width > maxWidth) {
      last = `${last.slice(0, -2)}…`;
    }
    result[lastIndex] = last;
  }
  return result;
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawBackground(ctx) {
  const gradient = ctx.createLinearGradient(0, 0, WIDTH, 0);
  gradient.addColorStop(0, '#f4f4f4');
  gradient.addColorStop(0.2, '#ececec');
  gradient.addColorStop(0.32, '#c4c4c4');
  gradient.addColorStop(0.42, '#5e5e5e');
  gradient.addColorStop(0.51, '#101010');
  gradient.addColorStop(0.62, '#050505');
  gradient.addColorStop(1, '#020202');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Subtle soft glow on the left so the mascot sits in light.
  const glow = ctx.createRadialGradient(250, 250, 20, 250, 250, 460);
  glow.addColorStop(0, 'rgba(255,255,255,0.35)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 620, HEIGHT);
}

function drawCoverImage(ctx, image, x, y, width, height) {
  const iw = image.width || image.naturalWidth || 1;
  const ih = image.height || image.naturalHeight || 1;
  const scale = Math.max(width / iw, height / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = x + (width - dw) / 2;
  const dy = y + (height - dh) / 2;
  ctx.drawImage(image, dx, dy, dw, dh);
}

function drawMascot(ctx, avatarImage = null) {
  ctx.save();
  ctx.translate(0, -12);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const ink = '#0b0b0b';

  // Leaf + stem on top of the potato.
  ctx.save();
  ctx.translate(258, 128);
  ctx.rotate(-0.42);
  ctx.beginPath();
  ctx.ellipse(0, 0, 50, 30, 0, 0, Math.PI * 2);
  const leafGradient = ctx.createLinearGradient(-45, -25, 45, 25);
  leafGradient.addColorStop(0, '#c9c9c9');
  leafGradient.addColorStop(1, '#8a8a8a');
  ctx.fillStyle = leafGradient;
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = ink;
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.moveTo(244, 222);
  ctx.quadraticCurveTo(238, 182, 250, 160);
  ctx.lineWidth = 9;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Potato body.
  ctx.beginPath();
  ctx.moveTo(240, 210);
  ctx.bezierCurveTo(330, 194, 402, 268, 401, 375);
  ctx.bezierCurveTo(400, 472, 372, 578, 268, 588);
  ctx.bezierCurveTo(162, 596, 78, 522, 80, 402);
  ctx.bezierCurveTo(82, 296, 152, 222, 240, 210);
  ctx.closePath();

  const bodyGradient = ctx.createLinearGradient(90, 190, 390, 590);
  bodyGradient.addColorStop(0, '#ffffff');
  bodyGradient.addColorStop(0.62, '#f1f1f1');
  bodyGradient.addColorStop(1, '#cfcfcf');
  ctx.fillStyle = bodyGradient;
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Little highlight blotches for the potato texture.
  ctx.save();
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(168, 300, 26, 46, 0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = '#b9b9b9';
  ctx.beginPath();
  ctx.ellipse(352, 454, 16, 26, -0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Face: use the quoted member's profile picture when available, clipped
  // into a round face inside the potato; otherwise draw the default face.
  if (avatarImage) {
    const faceX = 240;
    const faceY = 390;
    const faceRadius = 102;

    ctx.save();
    ctx.beginPath();
    ctx.arc(faceX, faceY, faceRadius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = '#dcdcdc';
    ctx.fillRect(faceX - faceRadius, faceY - faceRadius, faceRadius * 2, faceRadius * 2);
    drawCoverImage(
      ctx,
      avatarImage,
      faceX - faceRadius,
      faceY - faceRadius,
      faceRadius * 2,
      faceRadius * 2,
    );
    ctx.restore();

    // Ink ring around the avatar to match the line-art style.
    ctx.beginPath();
    ctx.arc(faceX, faceY, faceRadius, 0, Math.PI * 2);
    ctx.lineWidth = 10;
    ctx.strokeStyle = ink;
    ctx.stroke();
  } else {
    // Eyes.
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.ellipse(198, 368, 11, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(286, 368, 11, 15, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cat-like "w" smile.
    ctx.beginPath();
    ctx.moveTo(192, 414);
    ctx.quadraticCurveTo(218, 456, 240, 426);
    ctx.quadraticCurveTo(262, 456, 288, 414);
    ctx.lineWidth = 9;
    ctx.strokeStyle = ink;
    ctx.stroke();

    // Tiny blush marks.
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = '#7a7a7a';
    ctx.beginPath();
    ctx.ellipse(156, 414, 18, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(328, 414, 18, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Left arm (bent, like the reference art).
  ctx.beginPath();
  ctx.moveTo(92, 436);
  ctx.quadraticCurveTo(42, 456, 48, 510);
  ctx.lineWidth = 9;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Right arm.
  ctx.beginPath();
  ctx.moveTo(392, 452);
  ctx.quadraticCurveTo(444, 470, 446, 514);
  ctx.lineWidth = 9;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Legs.
  ctx.beginPath();
  ctx.moveTo(192, 590);
  ctx.lineTo(192, 622);
  ctx.lineWidth = 10;
  ctx.strokeStyle = ink;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(304, 590);
  ctx.lineTo(304, 622);
  ctx.lineWidth = 10;
  ctx.strokeStyle = ink;
  ctx.stroke();

  ctx.restore();
}

function cleanText(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

async function renderQuoteImage({
  text,
  authorName,
  authorUsername,
  quoteId,
  watermark,
  avatar = null,
}) {
  ensureFonts();

  let avatarImage = null;
  if (avatar) {
    try {
      avatarImage = await loadImage(avatar);
    } catch (error) {
      console.warn('Could not load the quote avatar image:', error.message);
    }
  }

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');

  drawBackground(ctx);
  drawMascot(ctx, avatarImage);

  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';

  const quoteText = cleanText(text) || '…';
  const name = cleanText(authorName).slice(0, 40) || 'Unknown';
  const username = cleanText(authorUsername)
    .replace(/^@/, '')
    .slice(0, 32);
  const mark = cleanText(watermark).slice(0, 48) || 'Potatoes INC.';

  const MAX_LINES = 9;
  const MIN_FONT = 24;
  const NAME_FONT = 27;
  const HANDLE_FONT = 18;
  const ATTRIBUTION_GAP = 24;
  const NAME_GAP = 12;
  const attributionHeight = ATTRIBUTION_GAP + NAME_FONT + NAME_GAP + HANDLE_FONT;

  let fontSize = 54;
  let lines = [];
  while (fontSize >= MIN_FONT) {
    ctx.font = `${fontSize}px QuoteMedium`;
    lines = wrapText(ctx, quoteText, MAX_TEXT_WIDTH);
    const lineHeight = Math.round(fontSize * 1.34);
    const blockHeight = lines.length * lineHeight + attributionHeight;
    if (lines.length <= MAX_LINES && blockHeight <= 440) break;
    fontSize -= 2;
  }
  if (fontSize < MIN_FONT) fontSize = MIN_FONT;
  ctx.font = `${fontSize}px QuoteMedium`;
  lines = fitLines(ctx, quoteText, MAX_TEXT_WIDTH, MAX_LINES);

  const lineHeight = Math.round(fontSize * 1.34);
  const blockHeight = lines.length * lineHeight + attributionHeight;
  const startY = Math.max(52, Math.round((HEIGHT - blockHeight) / 2) - 8);

  ctx.fillStyle = '#ffffff';
  ctx.font = `${fontSize}px QuoteMedium`;
  let y = startY;
  for (const line of lines) {
    if (line) ctx.fillText(line, TEXT_RIGHT, y);
    y += lineHeight;
  }

  y += ATTRIBUTION_GAP;
  ctx.fillStyle = '#ffffff';
  ctx.font = `${NAME_FONT}px QuoteSemiBold`;
  const nameLine = `- ${name}`;
  ctx.fillText(nameLine, TEXT_RIGHT, y);
  y += NAME_FONT + NAME_GAP;

  if (username) {
    ctx.fillStyle = '#a7a7a7';
    ctx.font = `${HANDLE_FONT}px QuoteRegular`;
    ctx.fillText(`@${username}`, TEXT_RIGHT, y);
  }

  // Watermark: bottom-right, like classic quote bots.
  ctx.fillStyle = '#7c7c7c';
  ctx.font = '16px QuoteRegular';
  ctx.fillText(mark, TEXT_RIGHT, HEIGHT - 34);

  // Thin accent line under the quote area.
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(TEXT_LEFT, 44);
  ctx.lineTo(TEXT_RIGHT, 44);
  ctx.stroke();

  return canvas.toBuffer('image/png');
}

module.exports = { renderQuoteImage };
