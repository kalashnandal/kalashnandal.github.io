const CARD_WIDTH = 768;
const CARD_HEIGHT = 1080;
const CENTER = CARD_WIDTH / 2;
const GOLD = '#aa8a52';

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D is unavailable.');
  return { canvas, context };
}

function cardFrame(context, color) {
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.beginPath();
  context.roundRect(24, 24, CARD_WIDTH - 48, CARD_HEIGHT - 48, 31);
  context.stroke();
}

function centeredText(context, text, baseline, font, color) {
  context.textAlign = 'center';
  context.font = font;
  context.fillStyle = color;
  context.fillText(text, CENTER, baseline);
}

function makeFront(portrait) {
  const { canvas, context } = makeCanvas(CARD_WIDTH, CARD_HEIGHT);
  const paper = context.createLinearGradient(0, 0, CARD_WIDTH, CARD_HEIGHT);
  paper.addColorStop(0, '#fffef9');
  paper.addColorStop(1, '#eee6d7');
  context.fillStyle = paper;
  context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  cardFrame(context, '#cabea6');

  const panel = { x: 63, y: 132, width: 642, height: 653 };
  context.save();
  context.beginPath();
  context.roundRect(panel.x, panel.y, panel.width, panel.height, 20);
  context.clip();

  const backdrop = context.createRadialGradient(CENTER, 345, 48, CENTER, 392, 455);
  backdrop.addColorStop(0, '#f2eee6');
  backdrop.addColorStop(0.64, '#d8cabb');
  backdrop.addColorStop(1, '#b9aa96');
  context.fillStyle = backdrop;
  context.fillRect(panel.x, panel.y, panel.width, panel.height);

  const scale = Math.max(panel.width / portrait.naturalWidth, panel.height / portrait.naturalHeight);
  const photoWidth = portrait.naturalWidth * scale;
  const photoHeight = portrait.naturalHeight * scale;
  context.drawImage(portrait, CENTER - photoWidth / 2, panel.y + panel.height - photoHeight, photoWidth, photoHeight);
  context.restore();

  context.beginPath();
  context.roundRect(panel.x, panel.y, panel.width, panel.height, 20);
  context.strokeStyle = '#b49a70';
  context.lineWidth = 2;
  context.stroke();

  context.fillStyle = GOLD;
  context.fillRect(CENTER - 39, 820, 78, 3);
  centeredText(context, 'Kalash Nandal', 894, 'bold 70px Georgia, serif', '#211d18');
  centeredText(context, 'Chief Operating Officer', 950, '600 36px system-ui, sans-serif', '#24211d');
  centeredText(context, 'iMark Digital Solutions', 996, '500 26px system-ui, sans-serif', '#564634');

  return canvas.toDataURL('image/png');
}

function makeBack() {
  const { canvas, context } = makeCanvas(CARD_WIDTH, CARD_HEIGHT);
  const ink = context.createRadialGradient(CENTER, 445, 28, CENTER, 570, 700);
  ink.addColorStop(0, '#27241f');
  ink.addColorStop(1, '#111111');
  context.fillStyle = ink;
  context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  cardFrame(context, '#826d4c');

  context.strokeStyle = '#b19a6d';
  context.lineWidth = 3;
  context.beginPath();
  context.arc(CENTER, 354, 104, 0, Math.PI * 2);
  context.stroke();
  centeredText(context, 'KN', 386, '80px Georgia, serif', '#dbbe86');
  centeredText(context, 'Kalash Nandal', 561, 'bold 69px Georgia, serif', '#faf3e7');
  centeredText(context, 'Growth • Marketing • Operations', 621, '500 31px system-ui, sans-serif', '#d6c7b1');

  context.fillStyle = GOLD;
  context.fillRect(CENTER - 48, 712, 96, 3);
  centeredText(context, 'kalashnandal.co.in', 795, '600 35px system-ui, sans-serif', '#e2c68e');
  centeredText(context, 'Mohali, India', 845, '500 28px system-ui, sans-serif', '#c7bca9');

  return canvas.toDataURL('image/png');
}

function makeStrap() {
  // The renderer rotates this horizontal tile to run along the strap.
  const { canvas, context } = makeCanvas(320, 160);
  context.fillStyle = '#111111';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#20201f';
  context.fillRect(0, 24, canvas.width, 112);
  context.fillStyle = '#796648';
  context.fillRect(0, 15, canvas.width, 2);
  context.fillRect(0, 143, canvas.width, 2);
  context.fillStyle = 'rgba(255, 246, 227, 0.09)';
  for (let x = 0; x < canvas.width; x += 8) {
    context.fillRect(x, 8, 2, 144);
  }
  return canvas.toDataURL('image/png');
}

export function makeBadgeArtwork(portrait) {
  if (!portrait?.complete || !portrait.naturalWidth) throw new Error('The badge portrait could not be loaded.');

  return {
    frontImage: makeFront(portrait),
    backImage: makeBack(),
    strapImage: makeStrap()
  };
}
