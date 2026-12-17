const rectSize = 240;
const rectDict = {};
const maxItr = 45;

let xNum, yNum;
let ctx;
let canvasElement;

// color palette
let colorStr = '#FF5F01-#4B2263-#005922';
let palette = colorStr.split('-');
let bgColor = '#10100F';

// sfx
let paperSounds = [];
let paperSoundsReady = false;
let uiClickSound = null;
let uiClickSoundReady = false;
let lastUiClickTime = 0;

// saturation control new
const DESATURATION_AMOUNT = 0.36;

function getDisplayColor(hex, isActive) {
  let original = color(hex);

  if (isActive) {
    return original;
  }

  return lerpColor(
    original,
    color('#777777'),
    DESATURATION_AMOUNT
  );
}

// no gaps or strokes
const pieceGap = 0;
const pieceInset = 0;

// missing spaces
let missingBlocks = new Set();
let missingBlockDesigns = {};

// logical piece information
let pieceColors = {};
let pieceBounds = {};
let pieceArcColors = {};
let pieceArcSettings = {};
let pieceOpacity = {};
let pieceGlow = {};
let pieceScale = {};

// connected pieces remain fully opaque
let connectedPieces = new Set();

// ambient movement
let waveTime = 0;
const waveAmount = 10;
const waveSpeed = 0.00055;

// smoothed hover movement (updated once per frame)
let hoverOffsets = {};

// for interactions
let selectedPiece = null;
let matchingPiece = null;
let interactionState = 'idle';
let interactionStart = 0;

const connectionDuration = 1800;

// keep recent connection lines; older ones fade after the third connection
let connectionLines = [];
const connectionFadeDuration = 2500;
const maxVisibleConnections = 2;


// play paper sfx
async function playPaperSound() {
  if (!paperSoundsReady || paperSounds.length === 0) {
    console.warn('Paper sounds not ready yet');
    return;
  }

  if (typeof userStartAudio === 'function') {
    await userStartAudio();
  }

  let sound = random(paperSounds);
  if (!sound) return;

  if (sound.isPlaying && sound.isPlaying()) {
    sound.stop();
  } else if (sound.stop) {
    sound.stop();
  }

  if (typeof sound.amp === 'function') {
    sound.amp(0.3);
  }

  sound.play();
}

// play ui click sfx (info, start & theme buttons)
async function playUiClickSound() {
  if (!uiClickSoundReady || !uiClickSound) {
    console.warn('UI click sound not ready yet');
    return;
  }

  if (typeof userStartAudio === 'function') {
    await userStartAudio();
  }

  if (uiClickSound.isPlaying && uiClickSound.isPlaying()) {
    uiClickSound.stop();
  } else if (uiClickSound.stop) {
    uiClickSound.stop();
  }

  if (typeof uiClickSound.amp === 'function') {
    uiClickSound.amp(0.45);
  }

  uiClickSound.play();
}

// load paper sounds & ui click sound (p5.sound 0.4.2 promise-based)
async function loadPaperSounds() {
  if (typeof loadSound !== 'function') {
    console.error('loadSound is not defined. Check that p5.sound is included in your HTML.');
    return;
  }

  try {
    const [loadedPaper, loadedClick] = await Promise.all([
      Promise.all([
        loadSound('assets/paper-sfx-01.wav'),
        loadSound('assets/paper-sfx-02.wav')
      ]),
      loadSound('assets/edited-click.wav')
    ]);

    paperSounds = loadedPaper.filter(Boolean);
    paperSoundsReady = paperSounds.length > 0;
    console.log('Paper sounds loaded:', paperSounds.length);

    uiClickSound = loadedClick || null;
    uiClickSoundReady = Boolean(uiClickSound);
    console.log('UI click sound loaded:', uiClickSoundReady);
  } catch (error) {
    paperSoundsReady = false;
    uiClickSoundReady = false;
    console.error('Sounds failed to load:', error);
  }
}

// setup
function setup() {
  const canvas = createCanvas(1920, 1080);

  canvas.parent('canvas-container');
  canvasElement = canvas.elt;

  loadPaperSounds();

  pixelDensity(1);

  xNum = ceil(width / rectSize);
  yNum = ceil(height / rectSize);

  ctx = drawingContext;

  initRects();
  mergeRects(maxItr);
  generateMissingBlocks();

  // prepare each logical piece
  Object.entries(rectDict).forEach(([key, size]) => {
    pieceColors[key] = random(palette);

    pieceBounds[key] = {
      x: int(key.split(',')[0]) * rectSize,
      y: int(key.split(',')[1]) * rectSize,
      size: size
    };

    // all pieces start with low opacity
    pieceOpacity[key] = 0.3;
    pieceGlow[key] = 0;

    // stable arc colours
    pieceArcColors[key] = Array.from(
      { length: 6 },
      () => random(palette)
    );

    pieceArcSettings[key] = {
      start: int(random(0, 2))
    };
  });
}


// main draw function, draw the connecting dashed lines last
function draw() {
  background(bgColor);

  waveTime += deltaTime * waveSpeed;
  updateHoverOffsets();

  Object.entries(rectDict).forEach(([key, size]) => {
    drawPiece(key, size);
  });

  // draw revealed blocks
  Object.entries(missingBlockDesigns).forEach(([key, design]) => {
    if (design.revealed) {
      drawFilledBlock(key, design);
    }
  });

  // draw all connections above every shape and block
  drawStoredConnections();
  drawInteraction();
}


// step 1: initialize rectangles
function initRects() {
  for (let x = 0; x < xNum; x++) {
    for (let y = 0; y < yNum; y++) {
      rectDict[`${x},${y}`] = rectSize;
    }
  }
}


// generate missing blocks: tao dung 4 o trong ro rang sau khi da merge
function generateMissingBlocks() {
  missingBlocks.clear();
  let keys = Object.keys(rectDict);
  let targetMissing = min(4, keys.length);

  while (missingBlocks.size < targetMissing) {
    let randomKey = random(keys);
    missingBlocks.add(randomKey);
  }

  // xoa cac o trong khoi rectdict de tao lo trong that su tren luoi
  missingBlocks.forEach(key => {
    delete rectDict[key];
  });
}


// step 2: merge rectangles
function mergeRects(iter = 100) {
  let currIter = 0;

  while (currIter < iter) {
    let keys = Object.keys(rectDict);
    let randKey = random(keys);
    let currSize = rectDict[randKey];

    let choice = randKey.split(',');
    choice.forEach((d, i) => choice[i] = int(d));

    let newSpan = int(random(2, 4));

    // check if rectangles fit inside the canvas
    if (
      choice[0] + newSpan > xNum ||
      choice[1] + newSpan > yNum ||
      currSize > rectSize
    ) {
      currIter++;
      continue;
    }

    // check for overlapping rectangles
    let tobeDelete = [];
    let checkVals = [];

    for (let i = 0; i < newSpan; i++) {
      for (let j = 0; j < newSpan; j++) {
        let idx = `${choice[0] + i},${choice[1] + j}`;

        tobeDelete.push(idx);
        checkVals.push(rectDict[idx]);
      }
    }

    // prevent merging over missing blocks
    if (
      checkVals.includes(undefined) ||
      checkVals.some(d => d > rectSize) ||
      tobeDelete.some(d => missingBlocks.has(d))
    ) {
      currIter++;
      continue;
    }

    tobeDelete.forEach(d => delete rectDict[d]);
    rectDict[randKey] = newSpan * rectSize;

    currIter++;
  }
}


// update smooth hover response once per frame
function updateHoverOffsets() {
  const hoverRadius = 230;
  const hoverPush = 13;
  const returnSpeed = 0.075;

  let pointerInside =
    document.body.classList.contains('started') &&
    interactionState === 'idle' &&
    mouseX >= 0 && mouseX <= width &&
    mouseY >= 0 && mouseY <= height;

  Object.keys(pieceBounds).forEach(key => {
    let piece = pieceBounds[key];
    let [gx, gy] = key.split(',').map(Number);
    let phase = waveTime + gx * 0.65 + gy * 0.45;

    let baseX = sin(phase) * waveAmount;
    let baseY = cos(phase * 0.8) * waveAmount;

    let targetX = 0;
    let targetY = 0;

    if (pointerInside) {
      let centerX = piece.x + piece.size / 2 + baseX;
      let centerY = piece.y + piece.size / 2 + baseY;
      let dx = centerX - mouseX;
      let dy = centerY - mouseY;
      let distance = sqrt(dx * dx + dy * dy);

      if (distance > 0 && distance < hoverRadius) {
        let influence = 1 - distance / hoverRadius;
        influence = influence * influence;
        targetX = (dx / distance) * hoverPush * influence;
        targetY = (dy / distance) * hoverPush * influence;
      }
    }

    if (!hoverOffsets[key]) {
      hoverOffsets[key] = { x: 0, y: 0 };
    }

    hoverOffsets[key].x = lerp(hoverOffsets[key].x, targetX, returnSpeed);
    hoverOffsets[key].y = lerp(hoverOffsets[key].y, targetY, returnSpeed);
  });
}


// get ambient movement
function getPieceMotion(key) {
  let piece = pieceBounds[key];

  if (!piece) {
    return { x: 0, y: 0, scale: 1 };
  }

  let [gx, gy] = key.split(',').map(Number);
  let phase = waveTime + gx * 0.65 + gy * 0.45;
  let hover = hoverOffsets[key] || { x: 0, y: 0 };

  let targetScale = key === selectedPiece ? 1.075 : 1;

  // smooth scale transition
  if (pieceScale[key] === undefined) {
    pieceScale[key] = 1;
  }

  pieceScale[key] = lerp(
    pieceScale[key],
    targetScale,
    0.08
  );

  let motion = {
    x: sin(phase) * waveAmount + hover.x,
    y: cos(phase * 0.8) * waveAmount + hover.y,
    scale: pieceScale[key]
  };

  return motion;
}


// step 3: draw rectangles and arcs as one piece
function drawPiece(key, size) {
  let piece = pieceBounds[key];
  if (!piece) return;

  let motion = getPieceMotion(key);

  let centerX = piece.x + size / 2;
  let centerY = piece.y + size / 2;

  let opacity = pieceOpacity[key];

  const isActive =
  key === selectedPiece ||
  key === matchingPiece ||
  connectedPieces.has(key);

  // connected pieces stay fully opaque
  if (connectedPieces.has(key)) {
    opacity = 1;
  }

  // selected and matching pieces become fully opaque
  if (
    key === selectedPiece ||
    key === matchingPiece
  ) {
    opacity = 1;
  }

  // dim unrelated pieces during connection
  if (
    interactionState === 'connecting' &&
    key !== selectedPiece &&
    key !== matchingPiece
  ) {
    opacity *= 0.8;
  }

  push();

  translate(
    centerX + motion.x,
    centerY + motion.y
  );

  scale(motion.scale);

  translate(-centerX, -centerY);

  // soft outer glow for depth of the clicked piece
  if (key === selectedPiece) {
    ctx.shadowColor = 'rgba(255, 250, 234, 0.12)';
    ctx.shadowBlur = 25;
    ctx.shadowOffsetY = 14;
  }

  noStroke();

  let baseColor = color(pieceColors[key]);
  baseColor.setAlpha(opacity * 255);

  fill(baseColor);

  rect(
    piece.x + pieceInset,
    piece.y + pieceInset,
    size - pieceGap,
    size - pieceGap
  );

  // remove shadow before drawing arcs
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // clip arcs inside parent logical piece
  ctx.save();

  ctx.beginPath();
  ctx.rect(
    piece.x,
    piece.y,
    size,
    size
  );

  ctx.clip();

  drawPieceArcs(key, size, opacity);

  ctx.restore();

  pop();
}


// step 4: draw arcs
function drawPieceArcs(key, size, opacity) {
  let piece = pieceBounds[key];

  let startX = piece.x;
  let startY = piece.y;

  let pts = [
    [startX, startY],
    [startX + size, startY],
    [startX + size, startY + size],
    [startX, startY + size]
  ];

  let largeRect = size > 2 * rectSize + 0.1;

  let i = pieceArcSettings[key].start;
  let step = 2;
  let colorIndex = 0;

  // large arcs
  if (largeRect) {
    while (i < pts.length) {
      let arcColor = color(pieceArcColors[key][colorIndex++]);
      arcColor.setAlpha(opacity * 255);

      fill(arcColor);

      arc(
        pts[i][0],
        pts[i][1],
        rectSize * 3,
        rectSize * 3,
        PI / 2 * i,
        PI / 2 * (i + 1),
        PIE
      );

      i += step;
    }
  }

  // small arcs
  if (size > rectSize + 0.1) {
    i = 0;
    step = 1;
  }

  while (i < pts.length) {
    let arcColor = color(pieceArcColors[key][colorIndex++]);
    arcColor.setAlpha(opacity * 255);

    fill(arcColor);

    arc(
      pts[i][0],
      pts[i][1],
      rectSize,
      rectSize,
      PI / 2 * i,
      PI / 2 * (i + 1),
      PIE
    );

    i += step;
  }
}


// find the topmost piece under the mouse
function findPieceAt(mx, my) {
  let keys = Object.keys(pieceBounds).reverse();

  for (let key of keys) {
    let piece = pieceBounds[key];
    let motion = getPieceMotion(key);

    let centerX = piece.x + piece.size / 2 + motion.x;
    let centerY = piece.y + piece.size / 2 + motion.y;
    let halfSize = piece.size * motion.scale / 2;

    // match the visible square's transformed bounds
    if (
      mx >= centerX - halfSize &&
      mx <= centerX + halfSize &&
      my >= centerY - halfSize &&
      my <= centerY + halfSize
    ) {
      return key;
    }
  }

  return null;
}


// click interaction
function mousePressed(event) {
  if (!document.body.classList.contains('started')) return;
  if (interactionState !== 'idle') return;
  if (document.body.classList.contains('info-open')) return;
  if (millis() - lastUiClickTime < 250) return;

  if (
    event &&
    event.target &&
    event.target.closest &&
    event.target.closest('#info-section, #info-toggle, #info-close, #info-backdrop, #theme-toggle, #start-screen, #start-button')
  ) {
    return;
  }

  // use p5.js canvas coordinates directly
  let mx = mouseX;
  let my = mouseY;

  let clickedPiece = findPieceAt(mx, my);

  if (!clickedPiece) return;

  playPaperSound();

  selectedPiece = clickedPiece;

  // find relevant pieces with visible connection distance
  const minGap = 180;

  let availablePieces = Object.keys(pieceBounds).filter(
    key =>
      key !== selectedPiece &&
      !connectedPieces.has(key)
  );

  // calculate the space between two pieces
  function getPieceGap(keyA, keyB) {
    let a = pieceBounds[keyA];
    let b = pieceBounds[keyB];

    let dx = max(
      0,
      b.x - (a.x + a.size),
      a.x - (b.x + b.size)
    );

    let dy = max(
      0,
      b.y - (a.y + a.size),
      a.y - (b.y + b.size)
    );

    return sqrt(dx * dx + dy * dy);
  }

  // only choose pieces with enough visible space
  let distantPieces = availablePieces.filter(
    key => getPieceGap(selectedPiece, key) >= minGap
  );

  // prioritize same-color pieces
  let candidates = distantPieces.filter(
    key => pieceColors[key] === pieceColors[selectedPiece]
  );

  // fallback to another sufficiently distant piece
  if (candidates.length === 0) {
    candidates = distantPieces;
  }

  // final fallback
  if (candidates.length === 0) {
    candidates = availablePieces;
  }

  if (candidates.length === 0) {
    selectedPiece = null;
    return;
  }

  // choose the nearest valid piece and not a random distant one
  candidates.sort(
    (a, b) =>
      getPieceGap(selectedPiece, a) -
      getPieceGap(selectedPiece, b)
  );

  matchingPiece = candidates[0];

  interactionState = 'connecting';
  interactionStart = millis();
}

// get an edge point of a piece
function getEdgePoint(piece, motion, targetX, targetY) {
  let centerX = piece.x + piece.size / 2 + motion.x;
  let centerY = piece.y + piece.size / 2 + motion.y;

  let dx = targetX - centerX;
  let dy = targetY - centerY;

  let angle = atan2(dy, dx);

  let half = piece.size * motion.scale / 2;

  let cosAngle = abs(cos(angle));
  let sinAngle = abs(sin(angle));

  let edgeDistance = min(
    half / max(cosAngle, 0.0001),
    half / max(sinAngle, 0.0001)
  );

  return {
    x: centerX + cos(angle) * edgeDistance,
    y: centerY + sin(angle) * edgeDistance
  };
}


// step 5: draw straight animated connection

function drawInteraction() {
  if (
    interactionState !== 'connecting' ||
    !selectedPiece ||
    !matchingPiece
  ) {
    return;
  }

  let first = pieceBounds[selectedPiece];
  let second = pieceBounds[matchingPiece];

  if (!first || !second) return;

  let motion1 = getPieceMotion(selectedPiece);
  let motion2 = getPieceMotion(matchingPiece);

  let center1 = {
    x: first.x + first.size / 2 + motion1.x,
    y: first.y + first.size / 2 + motion1.y
  };

  let center2 = {
    x: second.x + second.size / 2 + motion2.x,
    y: second.y + second.size / 2 + motion2.y
  };

  let start = getEdgePoint(
    first,
    motion1,
    center2.x,
    center2.y
  );

  let end = getEdgePoint(
    second,
    motion2,
    center1.x,
    center1.y
  );

  let rawProgress = constrain(
    (millis() - interactionStart) / connectionDuration,
    0,
    1
  );

  let progress = 1 - pow(1 - rawProgress, 3);

  let currentX = lerp(start.x, end.x, progress);
  let currentY = lerp(start.y, end.y, progress);

  ctx.save();

  ctx.beginPath();
  ctx.setLineDash([9, 13]);
  ctx.lineDashOffset = 0;

  ctx.strokeStyle = pieceColors[selectedPiece];
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.moveTo(start.x, start.y);
  ctx.lineTo(currentX, currentY);

  ctx.stroke();
  ctx.restore();

  if (rawProgress >= 1) {
    finishMerge();
  }
}


// draw completed connection lines
function drawStoredConnections() {
  for (let i = connectionLines.length - 1; i >= 0; i--) {
    let line = connectionLines[i];
    let first = pieceBounds[line.first];
    let second = pieceBounds[line.second];

    if (!first || !second) continue;

    let opacity = 1;

    if (line.fadeStart !== null) {
      let fadeProgress = constrain(
        (millis() - line.fadeStart) / connectionFadeDuration,
        0,
        1
      );

      opacity = 1 - fadeProgress;

      if (fadeProgress >= 1) {
        connectionLines.splice(i, 1);
        continue;
      }
    }

    let motion1 = getPieceMotion(line.first);
    let motion2 = getPieceMotion(line.second);

    let center1 = {
      x: first.x + first.size / 2 + motion1.x,
      y: first.y + first.size / 2 + motion1.y
    };

    let center2 = {
      x: second.x + second.size / 2 + motion2.x,
      y: second.y + second.size / 2 + motion2.y
    };

    let start = getEdgePoint(first, motion1, center2.x, center2.y);
    let end = getEdgePoint(second, motion2, center1.x, center1.y);

    drawConnectionCurve(start, end, line.color, opacity);
  }
}


// draw a straight dashed connection
function drawConnectionCurve(start, end, lineColor, opacity) {
  ctx.save();
  ctx.beginPath();
  ctx.setLineDash([9, 13]);
  ctx.lineDashOffset = 0;
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(end.x, end.y);
  ctx.strokeStyle = lineColor;
  ctx.globalAlpha = opacity * 1;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}


// chon o trong gan cap piece vua noi nhat de lap cho relevant
function pickRelevantMissingBlock(keyA, keyB) {
  let available = Array.from(missingBlocks).filter(
    key => !missingBlockDesigns[key]
  );
  if (available.length === 0) return null;

  let a = pieceBounds[keyA];
  let b = pieceBounds[keyB];
  let midX = ((a ? a.x + a.size / 2 : 0) + (b ? b.x + b.size / 2 : 0)) / 2;
  let midY = ((a ? a.y + a.size / 2 : 0) + (b ? b.y + b.size / 2 : 0)) / 2;

  available.sort((k1, k2) => {
    let [x1, y1] = k1.split(',').map(Number);
    let [x2, y2] = k2.split(',').map(Number);
    let c1x = x1 * rectSize + rectSize / 2;
    let c1y = y1 * rectSize + rectSize / 2;
    let c2x = x2 * rectSize + rectSize / 2;
    let c2y = y2 * rectSize + rectSize / 2;

    let d1 = dist(midX, midY, c1x, c1y);
    let d2 = dist(midX, midY, c2x, c2y);
    return d1 - d2;
  });

  return available[0];
}


// step 6: finish connection & pop 1 relevant block into a gap
function finishMerge() {
  if (!selectedPiece || !matchingPiece) return;

  // when the third connection completes, begin fading the two older lines
  if (connectionLines.length >= maxVisibleConnections) {
    connectionLines.forEach(line => {
      if (line.fadeStart === null) {
        line.fadeStart = millis();
      }
    });
  }

  // store this completed connection so it remains visible
  connectionLines.push({
    first: selectedPiece,
    second: matchingPiece,
    color: pieceColors[selectedPiece],
    fadeStart: null
  });

  // both connected pieces remain fully opaque
  connectedPieces.add(selectedPiece);
  connectedPieces.add(matchingPiece);

  pieceOpacity[selectedPiece] = 1;
  pieceOpacity[matchingPiece] = 1;

  // chon 1 o trong gan cap vua noi va tao block moi co mau/arc khop voi cap do
  let targetGapKey = pickRelevantMissingBlock(selectedPiece, matchingPiece);

  if (targetGapKey) {
    let colorA = pieceColors[selectedPiece];
    let colorB = pieceColors[matchingPiece];
    let relevantBase = colorA === colorB ? colorA : random([colorA, colorB]);

    let sourceArcsA = pieceArcColors[selectedPiece] || palette;
    let sourceArcsB = pieceArcColors[matchingPiece] || palette;
    let mergedArcPool = [...sourceArcsA, ...sourceArcsB].filter(Boolean);
    let relevantArc = mergedArcPool.length > 0 ? random(mergedArcPool) : random(palette);

    let arcStartA = pieceArcSettings[selectedPiece]?.start ?? 0;
    let arcStartB = pieceArcSettings[matchingPiece]?.start ?? 0;
    let relevantCorner = int(random([arcStartA, arcStartB, (arcStartA + 2) % 4, (arcStartB + 2) % 4]));

    missingBlockDesigns[targetGapKey] = {
      revealed: true,
      base: relevantBase,
      arc: relevantArc,
      corner: relevantCorner,
      startTime: millis()
    };
  }

  // reset without shifting pieces
  selectedPiece = null;
  matchingPiece = null;
  interactionState = 'idle';
}


// step 7: draw filled missing space
function drawFilledBlock(key, design) {
  let [x, y] = key.split(',').map(Number);

  let xPos = x * rectSize;
  let yPos = y * rectSize;

  let progress = constrain(
    (millis() - design.startTime) / 750,
    0,
    1
  );

  let eased = 1 - pow(1 - progress, 3);

  push();

  translate(
    xPos + rectSize / 2,
    yPos + rectSize / 2
  );

  scale(eased);

  translate(-rectSize / 2, -rectSize / 2);

  noStroke();

  fill(design.base);

  rect(0, 0, rectSize, rectSize);

  fill(design.arc);

  let corners = [
    [0, 0],
    [rectSize, 0],
    [rectSize, rectSize],
    [0, rectSize]
  ];

  let corner = corners[design.corner];

  arc(
    corner[0],
    corner[1],
    rectSize * 2,
    rectSize * 2,
    design.corner * HALF_PI,
    (design.corner + 1) * HALF_PI,
    PIE
  );

  pop();
}

/* start screen, info panel and theme */
const startScreen = document.getElementById('start-screen');
const startButton = document.getElementById('start-button');

const infoToggle = document.getElementById('info-toggle');
const infoPanel = document.getElementById('info-section');
const infoClose = document.getElementById('info-close');
const infoBackdrop = document.getElementById('info-backdrop');

const themeToggle = document.getElementById('theme-toggle');

function markUiClick() {
  lastUiClickTime = millis();
}

[startButton, infoToggle, infoClose, infoBackdrop, themeToggle].forEach((el) => {
  if (!el) return;
  el.addEventListener('pointerdown', markUiClick, { capture: true });
  el.addEventListener('mousedown', markUiClick, { capture: true });
});

// start artwork from starting screen
startButton.addEventListener('click', (event) => {
  markUiClick();
  event.stopPropagation();
  playUiClickSound();

  document.body.classList.add('started');
});

function openInfoPanel() {
  document.body.classList.add('info-open');

  infoPanel.inert = false;
  infoPanel.setAttribute('aria-hidden', 'false');

  infoToggle.setAttribute('aria-expanded', 'true');
  infoToggle.setAttribute('aria-label', 'Close project information');

  infoClose.focus();
}

function closeInfoPanel() {
  document.body.classList.remove('info-open');

  infoPanel.inert = true;
  infoPanel.setAttribute('aria-hidden', 'true');

  infoToggle.setAttribute('aria-expanded', 'false');
  infoToggle.setAttribute('aria-label', 'Open project information');

  infoToggle.focus();
}

// open and close info panel
infoToggle.addEventListener('click', (event) => {
  markUiClick();
  event.stopPropagation();
  playUiClickSound();

  if (document.body.classList.contains('info-open')) {
    closeInfoPanel();
  } else {
    openInfoPanel();
  }
});

infoClose.addEventListener('click', (event) => {
  markUiClick();
  event.stopPropagation();
  playUiClickSound();
  closeInfoPanel();
});

infoBackdrop.addEventListener('click', (event) => {
  markUiClick();
  event.stopPropagation();
  playUiClickSound();
  closeInfoPanel();
});

// close panel with escape
document.addEventListener('keydown', (event) => {
  if (
    event.key === 'Escape' &&
    document.body.classList.contains('info-open')
  ) {
    closeInfoPanel();
  }
});

// switch between dark and light themes
themeToggle.addEventListener('click', (event) => {
  markUiClick();
  event.stopPropagation();
  playUiClickSound();

  const currentTheme = document.body.dataset.theme;
  const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';
  const isDark = nextTheme === 'dark';

  document.body.dataset.theme = nextTheme;

  // update artwork background
  bgColor = isDark ? '#10100F' : '#FFFAEA';

  themeToggle.setAttribute(
    'aria-label',
    isDark ? 'Switch to light theme' : 'Switch to dark theme'
  );
});