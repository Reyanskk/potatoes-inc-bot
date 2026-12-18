// Renders quote-bot style PNG quote cards with @napi-rs/canvas.
// Layout: dark gradient background, person photo cutout on the left with the
// quoted member's avatar in a circle over the face, right-aligned quote +
// attribution on the right, watermark bottom-right.

const path = require('path');
const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');

const WIDTH = 1200;
const HEIGHT = 630;
const TEXT_RIGHT = 1134;
const TEXT_LEFT = 606;
const MAX_TEXT_WIDTH = TEXT_RIGHT - TEXT_LEFT;

const PERSON_IMAGE_PATH = path.join(__dirname, 'assets', 'quote-person.png');
const PERSON_HEIGHT = 660;
const PERSON_X = 48;
const PERSON_Y = -10;
// Face center and radius measured in the 365x547 source photo's coordinates.
const FACE_CENTER_X = 164;
const FACE_CENTER_Y = 83;
const FACE_RADIUS = 68;
const PERSON_REFERENCE_SCALE = 660 / 547;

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

// Remove the photo's pure-white studio background (flood fill from the border
// so white clothing inside the subject is preserved) and soften the 1px fringe.
function removeWhiteBackground(image) {
  const width = image.width;
  const height = image.height;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const removed = new Uint8Array(width * height);
  const stack = [];

  const isNearWhite = (index) => {
    const i = index * 4;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    return Math.min(r, g, b) >= 236 && Math.max(r, g, b) - Math.min(r, g, b) <= 18;
  };

  const visit = (x, y) => {
    const index = y * width + x;
    if (removed[index] || !isNearWhite(index)) return;
    removed[index] = 1;
    stack.push(index);
  };

  for (let x = 0; x < width; x += 1) {
    visit(x, 0);
    visit(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    visit(0, y);
    visit(width - 1, y);
  }

  while (stack.length) {
    const index = stack.pop();
    const x = index % width;
    const y = (index - x) / width;
    if (x > 0) visit(x - 1, y);
    if (x < width - 1) visit(x + 1, y);
    if (y > 0) visit(x, y - 1);
    if (y < height - 1) visit(x, y + 1);
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (removed[index]) {
        data[index * 4 + 3] = 0;
        continue;
      }
      const i = index * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const brightness = (r + g + b) / 3;
      if (brightness <= 205) continue;

      const touchesRemoved =
        (x > 0 && removed[index - 1]) ||
        (x < width - 1 && removed[index + 1]) ||
        (y > 0 && removed[index - width]) ||
        (y < height - 1 && removed[index + width]);
      if (touchesRemoved) {
        const t = Math.max(0, Math.min(1, (235 - brightness) / 30));
        data[i + 3] = Math.round(255 * t);
      }
    }
  }

  ctx.putImageData(imageData, 0, 0);
  return canvas;
}

let personCutoutPromise = null;

function loadPersonCutout() {
  if (!personCutoutPromise) {
    personCutoutPromise = loadImage(PERSON_IMAGE_PATH)
      .then((image) => removeWhiteBackground(image))
      .catch((error) => {
        personCutoutPromise = null;
        console.warn('Could not load the quote person image:', error.message);
        return null;
      });
  }
  return personCutoutPromise;
}

function drawAvatarPlaceholder(ctx, centerX, centerY, radius) {
  ctx.fillStyle = '#3a3a3a';
  ctx.fillRect(centerX - radius, centerY - radius, radius * 2, radius * 2);
  ctx.fillStyle = '#d8d8d8';
  ctx.beginPath();
  ctx.arc(centerX, centerY - radius * 0.18, radius * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(centerX, centerY + radius * 0.72, radius * 0.62, radius * 0.48, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawPerson(ctx, person, avatarImage = null) {
  if (!person) return;

  const scale = PERSON_HEIGHT / person.height;
  const unit = scale / PERSON_REFERENCE_SCALE;
  const personWidth = person.width * scale;

  // Person photo cutout on the left, replacing the old potato mascot.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 30 * unit;
  ctx.shadowOffsetX = 10 * unit;
  ctx.drawImage(person, PERSON_X, PERSON_Y, personWidth, PERSON_HEIGHT);
  ctx.restore();

  // Member avatar in a circle on top of the person's face.
  const faceX = PERSON_X + FACE_CENTER_X * scale;
  const faceY = PERSON_Y + FACE_CENTER_Y * scale;
  const faceRadius = FACE_RADIUS * scale;

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 24 * unit;
  ctx.shadowOffsetY = 8 * unit;
  ctx.beginPath();
  ctx.arc(faceX, faceY, faceRadius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = '#111111';
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(faceX, faceY, faceRadius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (avatarImage) {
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
  } else {
    drawAvatarPlaceholder(ctx, faceX, faceY, faceRadius);
  }
  ctx.restore();

  // White ring with a thin dark outer edge, matching the example card.
  ctx.beginPath();
  ctx.arc(faceX, faceY, faceRadius, 0, Math.PI * 2);
  ctx.lineWidth = 9 * unit;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(faceX, faceY, faceRadius + 4.5 * unit, 0, Math.PI * 2);
  ctx.lineWidth = 3 * unit;
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.stroke();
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

  const person = await loadPersonCutout();

  drawBackground(ctx);
  drawPerson(ctx, person, avatarImage);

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
