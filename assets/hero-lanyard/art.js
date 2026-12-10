const CARD_WIDTH = 768;
const CARD_HEIGHT = 1080;
const CENTER = CARD_WIDTH / 2;
const ACCENT = '#a8d5b5';
const IVORY = '#f2f1e5';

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
  const shell = context.createLinearGradient(0, 0, CARD_WIDTH, CARD_HEIGHT);
  shell.addColorStop(0, '#214234');
  shell.addColorStop(0.5, '#13261f');
  shell.addColorStop(1, '#0d1b17');
  context.fillStyle = shell;
  context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  cardFrame(context, '#62836b');

  const panel = { x: 103, y: 140, width: 562, height: 610 };
  const frame = new Path2D();
  frame.roundRect(panel.x, panel.y, panel.width, panel.height, 22);
  context.save();
  context.clip(frame);

  const backdrop = context.createLinearGradient(panel.x, panel.y, panel.x, panel.y + panel.height);
  backdrop.addColorStop(0, '#e4eadf');
  backdrop.addColorStop(1, '#6d8578');
  context.fillStyle = backdrop;
  context.fillRect(panel.x, panel.y, panel.width, panel.height);

  const scale = Math.max(panel.width / portrait.naturalWidth, panel.height / portrait.naturalHeight);
  const photoWidth = portrait.naturalWidth * scale;
  const photoHeight = portrait.naturalHeight * scale;
  context.drawImage(portrait, CENTER - photoWidth / 2, panel.y + panel.height - photoHeight, photoWidth, photoHeight);
  const photoShade = context.createLinearGradient(0, 582, 0, panel.y + panel.height);
  photoShade.addColorStop(0, 'rgba(13, 27, 23, 0)');
  photoShade.addColorStop(1, 'rgba(13, 27, 23, 0.5)');
  context.fillStyle = photoShade;
  context.fillRect(panel.x, 582, panel.width, panel.y + panel.height - 582);
  context.restore();

  context.strokeStyle = '#9ab99f';
  context.lineWidth = 3;
  context.stroke(frame);

  context.fillStyle = ACCENT;
  context.fillRect(CENTER - 42, 798, 84, 3);
  centeredText(context, 'Kalash Nandal', 882, 'bold 72px Georgia, serif', IVORY);
  centeredText(context, 'Chief Operating Officer', 942, '600 36px system-ui, sans-serif', '#c5debf');
  centeredText(context, 'iMark Digital Solutions', 989, '500 27px system-ui, sans-serif', '#b5c4b7');

  return canvas;
}

function makeBack() {
  const { canvas, context } = makeCanvas(CARD_WIDTH, CARD_HEIGHT);
  const ink = context.createRadialGradient(CENTER, 445, 28, CENTER, 570, 700);
  ink.addColorStop(0, '#234c3a');
  ink.addColorStop(1, '#0d1b17');
  context.fillStyle = ink;
  context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  cardFrame(context, '#62836b');

  context.strokeStyle = '#8eb99b';
  context.lineWidth = 3;
  context.beginPath();
  context.arc(CENTER, 354, 104, 0, Math.PI * 2);
  context.stroke();
  centeredText(context, 'KN', 386, '80px Georgia, serif', '#d4e8cd');
  centeredText(context, 'Kalash Nandal', 561, 'bold 69px Georgia, serif', IVORY);
  centeredText(context, 'Growth • Marketing • Operations', 621, '500 31px system-ui, sans-serif', '#c5d4c3');

  context.fillStyle = ACCENT;
  context.fillRect(CENTER - 48, 712, 96, 3);
  centeredText(context, 'kalashnandal.co.in', 795, '600 35px system-ui, sans-serif', '#c5debf');
  centeredText(context, 'Mohali, India', 845, '500 28px system-ui, sans-serif', '#b5c4b7');

  return canvas;
}

function makeStrap() {
  // The renderer rotates this horizontal tile to run along the strap.
  const { canvas, context } = makeCanvas(320, 160);
  context.fillStyle = '#0d1b17';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#18352a';
  context.fillRect(0, 24, canvas.width, 112);
  context.fillStyle = '#62836b';
  context.fillRect(0, 15, canvas.width, 2);
  context.fillRect(0, 143, canvas.width, 2);
  context.fillStyle = 'rgba(242, 241, 229, 0.09)';
  for (let x = 0; x < canvas.width; x += 8) {
    context.fillRect(x, 8, 2, 144);
  }
  return canvas;
}

export function makeBadgeArtwork(portrait) {
  if (!portrait?.complete || !portrait.naturalWidth) throw new Error('The badge portrait could not be loaded.');

  return {
    frontImage: makeFront(portrait),
    backImage: makeBack(),
    strapImage: makeStrap()
  };
}
