// 3D stage: players stand around a round table.
// Exposes a small API that app.js drives from server state.

import * as THREE from 'three';

let renderer;
let scene;
let camera;
let rig;
let table;
let floor;
let clock;
let containerEl;
let onPickHandler = null;

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const pickables = [];

// id -> { group, bodyMesh, headMesh, ringMat, labelSprite, bubbleSprite, name, baseY, phase, fallen, ... }
const characters = new Map();
let layoutSignature = '';
let selectedId = null;
const clueTexts = new Map();
const statusById = new Map();
const voteCounts = new Map();
let localPlayerId = null;

const COLORS = {
  ring: 0x3b82f6,
  ringDone: 0x22c55e,
  ringSelected: 0xfacc15,
  imposter: 0xef4444
};

// ---------- setup ----------

export function initStage(container, onPick) {
  containerEl = container;
  onPickHandler = onPick;

  const lowPower = window.matchMedia('(max-width: 700px), (pointer: coarse)').matches;
  renderer = new THREE.WebGLRenderer({ antialias: !lowPower, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.25 : 1.6));
  renderer.shadowMap.enabled = !lowPower;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);
  container.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0b1020, 16, 36);

  camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 5.2, 10);
  camera.lookAt(0, 1.6, 0);

  // Lighting
  scene.add(new THREE.HemisphereLight(0xbfd6ff, 0x1e1b4b, 0.9));

  const key = new THREE.DirectionalLight(0xffffff, 1.2);
  key.position.set(5, 9, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(512, 512);
  key.shadow.camera.left = -8;
  key.shadow.camera.right = 8;
  key.shadow.camera.top = 8;
  key.shadow.camera.bottom = -8;
  scene.add(key);

  const rim = new THREE.PointLight(0xa78bfa, 0.9, 25);
  rim.position.set(-6, 4, -4);
  scene.add(rim);

  // Floor
  floor = new THREE.Mesh(
    new THREE.CircleGeometry(30, 64),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.95 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.35;
  floor.receiveShadow = true;
  scene.add(floor);

  // Scene rig rotates very slightly for life
  rig = new THREE.Group();
  scene.add(rig);

  table = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 0.3, 64),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.25 })
  );
  table.position.y = -0.15;
  table.receiveShadow = true;
  table.castShadow = true;
  rig.add(table);

  clock = new THREE.Clock();

  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointermove', onPointerMove);
  window.addEventListener('resize', resize);
  resize();
  tick();
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;

  // Pull the camera back on narrow screens so the whole circle fits.
  const extra = Math.max(0, 1 - camera.aspect) * 6;
  camera.position.set(0, 5.2 + extra * 0.3, 10 + extra);
  camera.lookAt(0, 1.6, 0);
  camera.updateProjectionMatrix();
}

// ---------- text sprites ----------

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function textCanvas(text, { font, color = '#ffffff', gradient = null, bg = null, padX = 24, padY = 14 }) {
  const probe = document.createElement('canvas').getContext('2d');
  probe.font = font;
  const width = Math.ceil(probe.measureText(text).width) + padX * 2;
  const fontPx = parseInt(font.match(/(\d+)px/)[1], 10);
  const height = Math.ceil(fontPx * 1.25) + padY * 2;

  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');

  if (bg) {
    ctx.fillStyle = bg;
    roundRect(ctx, 0, 0, width, height, height / 2.6);
    ctx.fill();
  }

  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, height / 2 + 2);
  return c;
}

function makeSprite(canvas, worldHeight, depthTest = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest });
  const sprite = new THREE.Sprite(mat);
  const aspect = canvas.width / canvas.height;
  sprite.scale.set(worldHeight * aspect, worldHeight, 1);
  return sprite;
}

function nameLabel(text, isLocal, gradient = null) {
  const label = isLocal ? `${text} (you)` : text;
  return makeSprite(
    textCanvas(label, {
      font: 'bold 44px sans-serif',
      bg: 'rgba(15, 23, 42, 0.85)',
      padX: 20,
      padY: 8
    }),
    0.42,
    false
  );
}

function bubble(text) {
  return makeSprite(
    textCanvas(text, {
      font: 'bold 52px sans-serif',
      color: '#0f172a',
      bg: '#fde68a',
      padX: 26,
      padY: 12
    }),
    0.62,
    false
  );
}

// ---------- characters ----------

function colorFromName(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return new THREE.Color().setHSL((hash % 360) / 360, 0.6, 0.55);
}

function buildCharacter(p, isLocal) {
  const group = new THREE.Group();
  const color = p.cosmetic ? new THREE.Color(p.cosmetic) : colorFromName(p.name);

  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.05 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.4, 0.8, 6, 14), bodyMat);
  body.position.y = 1.0;
  body.castShadow = true;

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 28, 20),
    new THREE.MeshStandardMaterial({ color: 0xfde7c7, roughness: 0.6 })
  );
  head.position.y = 2.05;
  head.castShadow = true;

  const armMat = bodyMat.clone();
  const armGeo = new THREE.CapsuleGeometry(0.11, 0.6, 4, 8);
  const armL = new THREE.Mesh(armGeo, armMat);
  const armR = new THREE.Mesh(armGeo, armMat);
  armL.position.set(-0.55, 1.2, 0);
  armR.position.set(0.55, 1.2, 0);
  armL.castShadow = armR.castShadow = true;

  const legMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 });
  const legGeo = new THREE.CapsuleGeometry(0.13, 0.4, 4, 8);
  const legL = new THREE.Mesh(legGeo, legMat);
  const legR = new THREE.Mesh(legGeo, legMat);
  legL.position.set(-0.18, 0.33, 0);
  legR.position.set(0.18, 0.33, 0);
  legL.castShadow = legR.castShadow = true;

  const emoji = makeSprite(
    textCanvas(p.character, { font: '120px sans-serif', padX: 4, padY: 4 }),
    0.6,
    false
  );
  emoji.position.set(0, 2.05, 0.1);

  // Glowing base ring shows status (waiting / done / selected / imposter).
  const ringMat = new THREE.MeshBasicMaterial({ color: COLORS.ring, transparent: true, opacity: 0.85 });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 40), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.02;

  const labelSprite = nameLabel(p.name + (p.isOwner ? ' (Owner)' : ''), isLocal, p.gradient);
  labelSprite.position.set(0, 3.0, 0);

  const bubbleSprite = bubble('');
  bubbleSprite.visible = false;
  bubbleSprite.position.set(0, 3.7, 0);

  group.add(body, head, armL, armR, legL, legR, emoji, ring, labelSprite, bubbleSprite);

  pickables.push(body, head);
  body.userData.playerId = p.id;
  head.userData.playerId = p.id;

  return {
    group,
    body,
    head,
    armL,
    armR,
    ringMat,
    labelSprite,
    bubbleSprite,
    name: p.name,
    phase: Math.random() * Math.PI * 2,
    fallen: false,
    baseY: 0,
    isLocal
  };
}

function disposeAllCharacters() {
  characters.forEach(c => {
    rig.remove(c.group);
    c.group.traverse(obj => {
      if (obj.material) {
        if (obj.material.map) obj.material.map.dispose();
        obj.material.dispose();
      }
      if (obj.geometry) obj.geometry.dispose();
    });
  });
  characters.clear();
  pickables.length = 0;
}

/**
 * Lays players out around the table. Rebuilds only when the player list changes.
 */
export function renderPlayers(players, localId) {
  localPlayerId = localId;
  const signature = players.map(p => `${p.id}|${p.name}|${p.character}|${p.isOwner}|${p.gradient}|${p.cosmetic}`).join(';') + '|' + localId;

  if (signature !== layoutSignature) {
    layoutSignature = signature;
    disposeAllCharacters();

    const n = Math.max(players.length, 1);
    const radius = Math.max(2.6, n * 0.26);
    table.scale.set(radius + 0.9, 1, radius + 0.9);

    players.forEach((p, i) => {
      const c = buildCharacter(p, p.id === localId);
      const angle = (i / n) * Math.PI * 2;
      c.group.position.set(Math.sin(angle) * radius, 0, Math.cos(angle) * radius);
      c.group.lookAt(0, 0, 0);
      // lookAt makes the character face the centre, so flip it around to face out to the camera.
      c.group.rotateY(Math.PI);
      c.baseY = 0;
      rig.add(c.group);
      characters.set(p.id, c);
    });

    // Re-apply any state that was set before the rebuild.
    characters.forEach((c, id) => {
      if (clueTexts.has(id)) showClue(id, clueTexts.get(id));
      if (statusById.has(id)) setStatus(id, statusById.get(id));
      if (voteCounts.has(id)) setVoteCount(id, voteCounts.get(id));
    });
    if (selectedId) setSelected(selectedId);
  }
}

export function showClue(id, text) {
  const c = characters.get(id);
  const previous = clueTexts.get(id);
  clueTexts.set(id, text);
  if (!c) return;
  if (!text) {
    c.bubbleSprite.visible = false;
    return;
  }
  // Skip rebuilding the bubble when nothing changed; state arrives often.
  if (previous === text && c.bubbleSprite.visible) return;
  const old = c.bubbleSprite;
  const fresh = bubble(text);
  fresh.position.copy(old.position);
  c.group.remove(old);
  old.material.map.dispose();
  old.material.dispose();
  c.group.add(fresh);
  c.bubbleSprite = fresh;
  fresh.visible = true;
}

export function clearClues() {
  clueTexts.clear();
  characters.forEach((c, id) => showClue(id, ''));
}

export function setStatus(id, status) {
  // status: 'waiting' | 'done'
  statusById.set(id, status);
  const c = characters.get(id);
  if (!c) return;
  c.ringMat.color.setHex(status === 'done' ? COLORS.ringDone : COLORS.ring);
}

export function setVoteCount(id, count) {
  voteCounts.set(id, count);
  const c = characters.get(id);
  if (!c) return;
  const old = c.labelSprite;
  const label = nameLabel(`${c.name}${count ? `  ${'🗳️'.repeat(Math.min(count, 5))}` : ''}`, c.isLocal, c.gradient);
  label.position.copy(old.position);
  c.group.remove(old);
  old.material.map.dispose();
  old.material.dispose();
  c.group.add(label);
  c.labelSprite = label;
}

export function setSelected(id) {
  selectedId = id;
  characters.forEach((c, cid) => {
    if (cid === id) {
      c.ringMat.color.setHex(COLORS.ringSelected);
    } else {
      c.ringMat.color.setHex(statusById.get(cid) === 'done' ? COLORS.ringDone : COLORS.ring);
    }
  });
}

/**
 * Results: highlight the imposter and tip over whoever was ejected.
 */
export function showResults({ imposterId, eliminatedId, imposterIsRevealed }) {
  characters.forEach((c, id) => {
    if (imposterIsRevealed && id === imposterId) {
      c.body.material.emissive = new THREE.Color(COLORS.imposter);
      c.body.material.emissiveIntensity = 0.5;
      c.ringMat.color.setHex(COLORS.imposter);
    }
    if (id === eliminatedId) {
      c.fallen = true;
    }
  });
}

export function resetStage() {
  selectedId = null;
  clueTexts.clear();
  statusById.clear();
  voteCounts.clear();
  characters.forEach(c => {
    c.fallen = false;
    c.group.rotation.z = 0;
    c.body.material.emissive = new THREE.Color(0x000000);
    c.body.material.emissiveIntensity = 0;
    c.ringMat.color.setHex(COLORS.ring);
  });
}

// ---------- picking ----------

function updatePointer(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  return raycaster.intersectObjects(pickables, false);
}

function onPointerDown(event) {
  const hits = updatePointer(event);
  if (hits.length && onPickHandler) {
    onPickHandler(hits[0].object.userData.playerId);
  }
}

function onPointerMove(event) {
  const hits = updatePointer(event);
  renderer.domElement.style.cursor = hits.length ? 'pointer' : 'default';
}

// ---------- animation ----------

function tick() {
  requestAnimationFrame(tick);
  if (document.hidden) return;
  const t = clock.getElapsedTime();

  rig.rotation.y = Math.sin(t * 0.12) * 0.12;

  characters.forEach(c => {
    const bob = Math.sin(t * 2 + c.phase) * 0.035;
    c.group.position.y = c.baseY + bob;

    const swing = Math.sin(t * 2.4 + c.phase) * 0.25;
    c.armL.rotation.x = swing;
    c.armR.rotation.x = -swing;

    if (c.fallen) {
      c.group.rotation.z += (Math.PI / 2 - c.group.rotation.z) * 0.06;
      c.group.position.y += (-0.3 - c.group.position.y) * 0.02;
    }

    const pulse = 0.7 + Math.sin(t * 3 + c.phase) * 0.15;
    c.ringMat.opacity = pulse;
  });

  renderer.render(scene, camera);
}
