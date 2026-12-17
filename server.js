// Imposter 3D - multiplayer server
// Setup:  npm install
// Run:    node server.js     then open http://localhost:3000

const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const packs = require('./words');
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const OWNER_USER_ID = process.env.OWNER_USER_ID || '';

async function adminRequest(path, options = {}) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error('Supabase server credentials are not configured.');
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...options, headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(options.headers || {}) } });
}
async function profileFor(userId) {
  const r = await adminRequest(`profiles?id=eq.${encodeURIComponent(userId)}&select=*`);
  if (!r.ok) throw new Error('Could not load player profile.');
  return (await r.json())[0] || null;
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;
const MIN_PLAYERS = 3;
const MAX_PLAYERS = 12;

// Seconds per phase. The clue and vote phases also end early once everyone has acted.
const DURATIONS = {
  reveal: 6,
  clue: 45,
  discussion: 60,
  vote: 30,
  guess: 20
};

const CHARACTERS = [
  '🧑', '🤖', '👻', '🕵️', '🐸', '🐱', '🦊', '🐵', '🐼', '🐨',
  '🐶', '🐷', '🐙', '🦄', '🐲', '👽', '🔥', '⚡', '💀', '🎃',
  '🤡', '👑', '💎', '🧠', '🧊', '🪐', '🚀', '🌈', '🍕', '🎮'
];

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rooms = {};

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'imposter-3d' });
});

app.get('/api/config', (req, res) => {
  res.json({
    characters: CHARACTERS,
    packs: Object.entries(packs).map(([key, p]) => ({ key, label: p.label })),
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    durations: DURATIONS
  });
});

// ---------- helpers ----------

function generateCode() {
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
  } while (rooms[code]);
  return code;
}

function sanitiseName(raw) {
  return String(raw || '').trim().slice(0, 16);
}

function sanitiseCharacter(raw) {
  return CHARACTERS.includes(raw) ? raw : CHARACTERS[0];
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function findRoomOfSocket(socket) {
  return rooms[socket.data.roomCode] || null;
}

function sendError(socket, message) {
  socket.emit('errorMessage', message);
}

// ---------- state broadcasting ----------

function publicState(room) {
  const revealing = ['discussion', 'vote', 'guess', 'results'].includes(room.phase);
  const finished = room.phase === 'results';

  return {
    code: room.code,
    phase: room.phase,
    // Send time remaining rather than an absolute time, so client clock drift can't break the countdown.
    remainingMs: room.endsAt ? Math.max(0, room.endsAt - Date.now()) : 0,
    hostId: room.host,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      username: p.username,
      isOwner: p.isOwner,
      gradient: p.gradient,
      cosmetic: p.cosmetic,
      character: p.character,
      hasClue: p.id in room.clues,
      hasVoted: p.id in room.votes,
      // Clues stay hidden until discussion starts.
      clue: revealing ? (room.clues[p.id] || '') : null
    })),
    guessLocked: room.guess !== null,
    result: finished ? {
      winner: room.winner,
      reason: room.reason,
      crewWord: room.crewWord,
      imposterWord: room.imposterWord,
      imposterId: room.imposterId,
      eliminatedId: room.eliminatedId,
      guess: room.guess,
      votes: Object.entries(room.votes).map(([voterId, targetId]) => ({ voterId, targetId }))
    } : null
  };
}

function broadcast(room) {
  io.to(room.code).emit('state', publicState(room));
}

// ---------- phase machine ----------

function enterPhase(room, phase) {
  clearTimeout(room.timer);
  room.phase = phase;

  const seconds = DURATIONS[phase];
  room.endsAt = seconds ? Date.now() + seconds * 1000 : 0;
  room.timer = seconds
    ? setTimeout(() => onPhaseTimeout(room.code, phase), seconds * 1000)
    : null;

  broadcast(room);
}

function onPhaseTimeout(code, phase) {
  const room = rooms[code];
  if (!room || room.phase !== phase) return;

  switch (phase) {
    case 'reveal':     return enterPhase(room, 'clue');
    case 'clue':       return enterPhase(room, 'discussion');
    case 'discussion': return enterPhase(room, 'vote');
    case 'vote':       return tallyVotes(room);
    case 'guess':      return finish(room, 'crew', 'The imposter ran out of time to guess.');
  }
}

function finish(room, winner, reason) {
  clearTimeout(room.timer);
  room.timer = null;
  room.phase = 'results';
  room.endsAt = 0;
  room.winner = winner;
  room.reason = reason;
  if (!room.rewarded) {
    room.rewarded = true;
    room.players.forEach(player => {
      const won = (winner === 'crew' && player.id !== room.imposterId) || (winner === 'imposter' && player.id === room.imposterId);
      const amount = won ? 100 : 50;
      // Only registered players have a Supabase user ID and can receive saved coins.
      if (player.userId) {
        adminRequest('rpc/award_game_coins', {
          method: 'POST',
          body: JSON.stringify({ p_target_user_id: player.userId, p_reward_amount: amount, p_match_code: `${room.matchToken}:${room.roundId || 1}` })
        }).then(response => { if (!response.ok) console.error('Coin reward failed:', response.status, response.statusText); })
          .catch(err => console.error('Coin reward failed:', err.message));
      }
    });
  }
  broadcast(room);
}

function resetToLobby(room) {
  clearTimeout(room.timer);
  room.timer = null;
  room.phase = 'lobby';
  room.endsAt = 0;
  room.pack = null;
  room.crewWord = '';
  room.imposterWord = '';
  room.imposterId = null;
  room.clues = {};
  room.votes = {};
  room.eliminatedId = null;
  room.guess = null;
  room.rewarded = false;
  room.winner = null;
  room.reason = null;
  broadcast(room);
}

// ---------- game logic ----------

function startGame(room, packKey) {
  const packKeys = Object.keys(packs);
  const key = Object.prototype.hasOwnProperty.call(packs, packKey) ? packKey : pick(packKeys);
  const [crewWord, imposterWord] = shuffle(pick(packs[key].pairs));

  room.roundId = (room.roundId || 0) + 1;
  const imposter = pick(room.players);

  room.pack = key;
  room.crewWord = crewWord;
  room.imposterWord = imposterWord;
  room.imposterId = imposter.id;
  room.clues = {};
  room.votes = {};
  room.eliminatedId = null;
  room.guess = null;
  room.winner = null;
  room.reason = null;

  enterPhase(room, 'reveal');

  // Private role messages: only the recipient learns their word.
  room.players.forEach(p => {
    const isImposter = p.id === imposter.id;
    io.to(p.id).emit('role', {
      isImposter,
      word: isImposter ? imposterWord : crewWord
    });
  });
}

function submitClue(room, socket, rawClue) {
  if (room.phase !== 'clue') return;
  if (!room.players.some(p => p.id === socket.id)) return;

  const clue = String(rawClue || '').trim();

  // One word only, letters with optional apostrophe or hyphen, max 20 chars.
  if (!/^[A-Za-z][A-Za-z'-]{0,19}$/.test(clue)) {
    return sendError(socket, 'Your clue must be a single word (letters only, up to 20 characters).');
  }

  const myWord = socket.id === room.imposterId ? room.imposterWord : room.crewWord;
  if (clue.toLowerCase() === myWord.toLowerCase()) {
    return sendError(socket, "Don't use your own word as your clue. Describe it.");
  }

  room.clues[socket.id] = clue;
  broadcast(room);

  const allSubmitted = room.players.every(p => p.id in room.clues);
  if (allSubmitted) enterPhase(room, 'discussion');
}

function submitVote(room, socket, targetId) {
  if (room.phase !== 'vote') return;
  if (!room.players.some(p => p.id === socket.id)) return;
  if (!room.players.some(p => p.id === targetId)) return;
  if (targetId === socket.id) return sendError(socket, "You can't vote for yourself.");

  room.votes[socket.id] = targetId;
  broadcast(room);

  const allVoted = room.players.every(p => p.id in room.votes);
  if (allVoted) tallyVotes(room);
}

function tallyVotes(room) {
  clearTimeout(room.timer);
  room.timer = null;

  const activeIds = new Set(room.players.map(p => p.id));
  const tally = {};
  Object.entries(room.votes).forEach(([voterId, targetId]) => {
    if (!activeIds.has(voterId) || !activeIds.has(targetId)) return;
    tally[targetId] = (tally[targetId] || 0) + 1;
  });

  let top = 0;
  let eliminatedId = null;
  let tied = false;
  Object.entries(tally).forEach(([id, count]) => {
    if (count > top) {
      top = count;
      eliminatedId = id;
      tied = false;
    } else if (count === top) {
      tied = true;
    }
  });

  // A tie or no votes means nobody is ejected, so the imposter wins.
  if (tied || !eliminatedId) {
    room.eliminatedId = null;
    return finish(room, 'imposter', 'Nobody was ejected. The imposter slipped through.');
  }

  room.eliminatedId = eliminatedId;

  if (eliminatedId === room.imposterId) {
    // Caught, but the imposter gets one chance to guess the crew word.
    return enterPhase(room, 'guess');
  }

  finish(room, 'imposter', 'An innocent crewmate was ejected.');
}

function submitGuess(room, socket, rawGuess) {
  if (room.phase !== 'guess') return;
  if (socket.id !== room.imposterId) return;

  const guess = String(rawGuess || '').trim().slice(0, 30);
  if (!guess) return sendError(socket, 'Type a guess first.');

  room.guess = guess;
  const correct = guess.toLowerCase() === room.crewWord.toLowerCase();

  if (correct) {
    finish(room, 'imposter', 'The imposter was caught but guessed the crew word.');
  } else {
    finish(room, 'crew', 'The imposter was caught and guessed wrong.');
  }
}

// ---------- socket handlers ----------

io.use(async (socket, next) => {
  // Guests can play immediately, but do not have a cloud profile or saved progress.
  if (socket.handshake.auth && socket.handshake.auth.guest === true) {
    socket.data.guest = true;
    socket.data.profile = {};
    socket.data.isOwner = false;
    return next();
  }

  try {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY) return next(new Error('Please choose guest play or sign in.'));
    const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
    if (!response.ok) return next(new Error('Your session is invalid. Please log in again.'));
    const user = await response.json();
    const profile = await profileFor(user.id);
    if (!profile) return next(new Error('Account profile is missing. Please contact support.'));
    socket.data.userId = user.id;
    socket.data.username = profile.username;
    socket.data.isOwner = user.id === OWNER_USER_ID;
    socket.data.profile = profile;
    next();
  } catch (error) { next(new Error('Could not verify account.')); }
});

io.on('connection', socket => {

  socket.on('createRoom', data => {
    const name = sanitiseName(data && data.name);
    if (!name) return sendError(socket, 'Please enter your name.');

    const code = generateCode();
    rooms[code] = {
      code,
      matchToken: crypto.randomUUID(),
      host: socket.id,
      players: [],
      phase: 'lobby',
      endsAt: 0,
      timer: null,
      pack: null,
      crewWord: '',
      imposterWord: '',
      imposterId: null,
      clues: {},
      votes: {},
      eliminatedId: null,
      guess: null,
      rewarded: false,
      roundId: 0,
      winner: null,
      reason: null
    };

    addPlayer(rooms[code], socket, name, data.character);
    socket.emit('joined', { code, isHost: true });
    broadcast(rooms[code]);
  });

  socket.on('joinRoom', data => {
    const code = String((data && data.code) || '').trim().toUpperCase();
    const room = rooms[code];
    const name = sanitiseName(data && data.name);

    if (!room) return sendError(socket, 'Room not found.');
    if (!name) return sendError(socket, 'Please enter your name.');
    if (room.phase !== 'lobby') return sendError(socket, 'That game has already started.');
    if (room.players.length >= MAX_PLAYERS) return sendError(socket, 'That room is full.');
    if (room.players.some(p => p.name.toLowerCase() === name.toLowerCase())) {
      return sendError(socket, 'That name is already taken in this room.');
    }

    addPlayer(room, socket, name, data.character);
    socket.emit('joined', { code, isHost: false });
    broadcast(room);
  });

  socket.on('startGame', data => {
    const room = findRoomOfSocket(socket);
    if (!room) return;
    if (room.host !== socket.id) return sendError(socket, 'Only the host can start.');
    if (room.phase !== 'lobby') return;
    if (room.players.length < MIN_PLAYERS) {
      return sendError(socket, `You need at least ${MIN_PLAYERS} players to start.`);
    }
    startGame(room, data && data.pack);
  });

  socket.on('submitClue', data => {
    const room = findRoomOfSocket(socket);
    if (room) submitClue(room, socket, data && data.clue);
  });

  socket.on('submitVote', data => {
    const room = findRoomOfSocket(socket);
    if (room) submitVote(room, socket, data && data.targetId);
  });

  socket.on('submitGuess', data => {
    const room = findRoomOfSocket(socket);
    if (room) submitGuess(room, socket, data && data.guess);
  });

  socket.on('playAgain', () => {
    const room = findRoomOfSocket(socket);
    if (!room || room.host !== socket.id) return;
    if (room.phase !== 'results') return;
    resetToLobby(room);
  });

  socket.on('ownerGrantCoins', async data => {
    if (!socket.data.isOwner) return socket.emit('ownerActionResult', {ok:false,message:'Owner access required.'});
    const username=String(data?.username||'').trim().toLowerCase();
    const amount=Math.floor(Number(data?.amount));
    if (!username || !Number.isFinite(amount) || amount<1 || amount>100000) return socket.emit('ownerActionResult',{ok:false,message:'Enter a valid username and amount (1–100,000).'});
    try {
      const found=await adminRequest(`profiles?username=eq.${encodeURIComponent(username)}&select=id,coins`);
      const rows=await found.json(); if(!found.ok || !rows[0]) throw new Error('Player not found.');
      const changed=await adminRequest(`profiles?id=eq.${rows[0].id}`,{method:'PATCH',body:JSON.stringify({coins:rows[0].coins+amount})});
      if(!changed.ok) throw new Error('Could not update coins.');
      socket.emit('ownerActionResult',{ok:true,message:`Added ${amount} coins to ${username}.`});
    } catch(e) { socket.emit('ownerActionResult',{ok:false,message:e.message}); }
  });

  socket.on('ownerSetName', async data => {
    if (!socket.data.isOwner) return socket.emit('ownerActionResult', {ok:false,message:'Owner access required.'});
    const username=String(data?.username||'').trim().toLowerCase();
    const displayName=String(data?.displayName||'').trim().slice(0,24);
    const gradient=String(data?.gradient||'').trim().slice(0,80);
    if(!username || !displayName) return socket.emit('ownerActionResult',{ok:false,message:'Enter a player username and display name.'});
    if(gradient && !/^#[0-9a-fA-F]{6}\s*,\s*#[0-9a-fA-F]{6}$/.test(gradient)) return socket.emit('ownerActionResult',{ok:false,message:'Gradient must be two hex colours, e.g. #ff4d8d, #7c5cff.'});
    try {
      const found=await adminRequest(`profiles?username=eq.${encodeURIComponent(username)}&select=id`);
      const rows=await found.json(); if(!found.ok || !rows[0]) throw new Error('Player not found.');
      const changed=await adminRequest(`profiles?id=eq.${rows[0].id}`,{method:'PATCH',body:JSON.stringify({display_name:displayName,name_gradient:gradient||null})});
      if(!changed.ok) throw new Error('Could not update profile.');
      Object.values(rooms).forEach(room=>{room.players.forEach(player=>{if(player.userId===rows[0].id){player.name=displayName;player.gradient=gradient||null;}});broadcast(room);});
      socket.emit('ownerActionResult',{ok:true,message:`Updated ${username}'s display name.`});
    } catch(e) { socket.emit('ownerActionResult',{ok:false,message:e.message}); }
  });

  socket.on('leaveRoom', () => {
    removeFromRoom(socket);
  });

  socket.on('disconnect', () => {
    removeFromRoom(socket);
  });
});

function addPlayer(room, socket, name, character) {
  const prof = socket.data.profile || {};
  room.players.push({
    id: socket.id,
    userId: socket.data.userId || null,
    username: socket.data.username || null,
    isOwner: !!socket.data.isOwner,
    name: prof.display_name || name,
    gradient: prof.name_gradient || null,
    cosmetic: ({aurora:'#22d3ee',sunset:'#fb7185',royal:'#a78bfa',gold:'#fbbf24'})[prof.equipped_cosmetic] || null,
    coins: prof.coins || 0,
    character: sanitiseCharacter(character)
  });
  socket.join(room.code);
  socket.data.roomCode = room.code;
}

function removeFromRoom(socket) {
  const code = socket.data.roomCode;
  const room = rooms[code];
  socket.leave(code);
  socket.data.roomCode = null;
  if (!room) return;

  room.players = room.players.filter(p => p.id !== socket.id);

  if (room.players.length === 0) {
    clearTimeout(room.timer);
    delete rooms[code];
    return;
  }

  if (room.host === socket.id) {
    room.host = room.players[0].id;
  }

  // Mid-game dropouts: the imposter leaving hands crewmates the win,
  // and too few players left sends everyone back to the lobby.
  if (room.phase !== 'lobby' && room.phase !== 'results') {
    if (socket.id === room.imposterId) {
      return finish(room, 'crew', 'The imposter left the game.');
    }
    if (room.players.length < MIN_PLAYERS) {
      return resetToLobby(room);
    }
  }

  broadcast(room);
}

// Listen on all network interfaces so phones/tablets on the same Wi-Fi
// can connect using this PC's local IPv4 address.
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Imposter 3D running locally at http://localhost:${PORT}`);
  console.log(`For phones on the same Wi-Fi, use http://< this PC's IPv4 address >:${PORT}`);
});
