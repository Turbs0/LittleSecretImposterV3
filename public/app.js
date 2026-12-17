// Client controller: menus, socket events, and phase UI.
// Renders the 3D stage through scene.js.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  initStage,
  renderPlayers,
  showClue,
  clearClues,
  setStatus,
  setVoteCount,
  setSelected,
  showResults,
  resetStage
} from './scene.js';

const $ = id => document.getElementById(id);

const supaConfig = window.IMPOSTER_CONFIG || {};
const supabase = createClient(supaConfig.SUPABASE_URL, supaConfig.SUPABASE_ANON_KEY);
const socket = io(supaConfig.GAME_SERVER_URL, { autoConnect: false, auth: cb => {
  supabase.auth.getSession().then(({data}) => cb({token: data.session?.access_token || ''}));
}});
let session = null;
let profile = null;
let shopCatalog = [];
let myId = null;
let myRole = null;          // { isImposter, word }
let lastState = null;
let selectedCharacter = null;
let myVoteTarget = null;
let timerHandle = null;
let config = null;\nlet pendingSocketAction = null;


// ---------- cloud account, coins and cosmetics ----------
const syntheticEmail = username => `${username.toLowerCase()}@accounts.imposter3d.com`;
const catalog = [
  {id:'aurora', name:'Aurora suit', price:250, color:'#22d3ee', description:'Cool cyan character suit'},
  {id:'sunset', name:'Sunset suit', price:250, color:'#fb7185', description:'Warm sunset character suit'},
  {id:'royal', name:'Royal suit', price:400, color:'#a78bfa', description:'Purple royal character suit'},
  {id:'gold', name:'Gold suit', price:600, color:'#fbbf24', description:'Shimmering gold character suit'}
];
async function refreshProfile() {
  if (!session) return;
  const {data,error}=await supabase.from('profiles').select('*').eq('id',session.user.id).single();
  if(error) { console.error(error); return; }
  profile=data;
  profile.is_owner = profile.is_owner || session.user.id === supaConfig.OWNER_USER_ID;
  $('accountBar').classList.remove('hidden');
  $('accountIdentity').textContent=profile.display_name || profile.username;
  $('coinBalance').textContent=`🪙 ${profile.coins || 0}`;
  $('devOpenBtn').classList.toggle('hidden', !profile.is_owner);
  renderShop();
}
function renderShop() {
  $('shopItems').innerHTML=catalog.map(item=>{
    const owned=(profile?.owned_cosmetics||[]).includes(item.id);
    const equipped=profile?.equipped_cosmetic===item.id;
    return `<div class="shop-item"><div style="font-size:30px;color:${item.color}">●</div><b>${item.name}</b><p class="muted small">${item.description}</p><p>🪙 ${item.price}</p><button class="btn" data-cosmetic="${item.id}">${equipped?'Equipped':owned?'Equip':'Buy'}</button></div>`;
  }).join('');
}
async function authenticate(mode) {
  const username=$('accountUsername').value.trim();
  const password=$('accountPassword').value;
  if(!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return $('authStatus').textContent='Use 3–20 letters, numbers or underscores for your username.';
  if(password.length<8) return $('authStatus').textContent='Password must be at least 8 characters.';
  $('authStatus').textContent='Connecting securely…';
  const credentials={email:syntheticEmail(username),password};
  const result=mode==='signup'
    ? await supabase.auth.signUp({...credentials,options:{data:{username}}})
    : await supabase.auth.signInWithPassword(credentials);
  if(result.error) { $('authStatus').textContent=result.error.message; return; }
  session=result.data.session;
  if(!session) { $('authStatus').textContent='Account created. Ask the site owner to disable email confirmation in Supabase Auth settings, then log in.'; return; }
  await afterLogin();
}
async function afterLogin() {
  $('accountPanel').classList.add('hidden');
  session=(await supabase.auth.getSession()).data.session;
  await refreshProfile();
  showPanel('menu');
  socket.auth={token:session.access_token};
  if(!socket.connected) socket.connect();
  $('nameInput').value=profile?.display_name || profile?.username || '';
  $('authStatus').textContent='';
}
$('signupBtn').addEventListener('click',()=>authenticate('signup'));
$('loginBtn').addEventListener('click',()=>authenticate('login'));

$('guestBtn').addEventListener('click', () => {
  session = null;
  profile = null;
  $('accountPanel').classList.add('hidden');
  $('accountBar').classList.add('hidden');
  $('nameInput').value = '';
  socket.auth = { guest: true };
  if (!socket.connected) socket.connect();
  showPanel('menu');
});

$('logoutBtn').addEventListener('click',async()=>{
  socket.disconnect();
  await supabase.auth.signOut();
  session=null;
  profile=null;
  pendingSocketAction = null;
  $('accountBar').classList.add('hidden');
  $('menu').classList.add('hidden');
  $('accountPanel').classList.remove('hidden');
  $('authStatus').textContent = 'Log in, create an account, or play as a guest.';
});
$('shopOpenBtn').addEventListener('click',()=>{$('shopPanel').classList.remove('hidden');$('devPanel').classList.add('hidden');});
$('shopCloseBtn').addEventListener('click',()=>$('shopPanel').classList.add('hidden'));
$('shopItems').addEventListener('click',async e=>{
  const id=e.target.closest('[data-cosmetic]')?.dataset.cosmetic;if(!id)return;
  const item=catalog.find(x=>x.id===id);const owned=profile.owned_cosmetics||[];
  const {data,error}=await supabase.rpc(owned.includes(id)?'equip_cosmetic':'buy_cosmetic',{cosmetic_id:id});
  if(error){toast(error.message);return;}
  await refreshProfile();toast(owned.includes(id)?'Cosmetic equipped!':'Cosmetic purchased!',false);
});
$('devOpenBtn').addEventListener('click',()=>{$('devPanel').classList.remove('hidden');$('shopPanel').classList.add('hidden');});
$('devCloseBtn').addEventListener('click',()=>$('devPanel').classList.add('hidden'));
$('devGrantBtn').addEventListener('click',()=>{
  socket.emit('ownerGrantCoins',{username:$('devTarget').value.trim(),amount:Number($('devCoins').value)});
});
$('devNameBtn').addEventListener('click',()=>{
  socket.emit('ownerSetName',{username:$('devTarget').value.trim(),displayName:$('devName').value.trim(),gradient:$('devGradient').value.trim()});
});
socket.on('ownerActionResult',async result=>{$('devStatus').textContent=result.message; if(result.ok)await refreshProfile();});
async function restoreSession() {
  const {data}=await supabase.auth.getSession();
  if(data.session){session=data.session;await afterLogin();}
}

// ---------- panel helpers ----------

const PANELS = ['menu', 'lobby', 'results'];

function showPanel(name) {
  PANELS.forEach(p => $(p).classList.toggle('hidden', p !== name));
  $('hud').classList.toggle('hidden', name !== 'hud');
}

function showHudBox(name) {
  ['revealBox', 'clueBox', 'discussionBox', 'voteBox', 'guessBox'].forEach(id => {
    $(id).classList.toggle('hidden', id !== name);
  });
}

function toast(message, isError = true) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden', 'error');
  if (isError) el.classList.add('error');
  clearTimeout(toast.handle);
  toast.handle = setTimeout(() => el.classList.add('hidden'), 2800);
}

function playerNameHtml(player) {
  const title=player.isOwner?' <span class="owner-title">(Owner)</span>':'';
  const gradient=player.gradient && /^#[0-9a-fA-F]{6},\s*#[0-9a-fA-F]{6}$/.test(player.gradient.replace(/\s/g,'')) ? ` style="background:linear-gradient(90deg,${player.gradient});-webkit-background-clip:text;background-clip:text;color:transparent"` : '';
  return `<b${gradient}>${escapeHtml(player.name)}</b>${title}`;
}
function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

// ---------- startup ----------

async function loadConfig() {
  const res = await fetch(`${supaConfig.GAME_SERVER_URL}/api/config`);
  config = await res.json();

  const picker = $('characterPicker');
  picker.innerHTML = '';
  config.characters.forEach((ch, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = ch;
    if (i === 0) {
      b.classList.add('selected');
      selectedCharacter = ch;
    }
    b.addEventListener('click', () => {
      selectedCharacter = ch;
      picker.querySelectorAll('button').forEach(x => x.classList.remove('selected'));
      b.classList.add('selected');
    });
    picker.appendChild(b);
  });

  const packSelect = $('packSelect');
  packSelect.innerHTML = '<option value="random">🎲 Random</option>';
  config.packs.forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.key;
    opt.textContent = p.label;
    packSelect.appendChild(opt);
  });
}

// ---------- menu actions ----------

function sendWhenConnected(action) {
  if (socket.connected) {
    action();
    return;
  }
  pendingSocketAction = action;
  toast('Connecting to the game server…', false);
  if (!socket.active) socket.connect();
}

$('createBtn').addEventListener('click', () => {
  const name = $('nameInput').value.trim() || profile?.username;
  if (!name) return toast('Please enter your name.');
  sendWhenConnected(() => {
    pendingSocketAction = null;
    socket.emit('createRoom', { name, character: selectedCharacter });
  });
});

$('joinBtn').addEventListener('click', () => {
  const name = $('nameInput').value.trim() || profile?.username;
  const code = $('codeInput').value.trim().toUpperCase();
  if (!name) return toast('Please enter your name.');
  if (!code) return toast('Enter a room code.');
  sendWhenConnected(() => {
    pendingSocketAction = null;
    socket.emit('joinRoom', { name, code, character: selectedCharacter });
  });
});

$('codeInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('joinBtn').click();
});

$('startBtn').addEventListener('click', () => {
  const pack = $('packSelect').value;
  socket.emit('startGame', { pack });
});

$('leaveBtn').addEventListener('click', leaveAndReload);
$('menuBtn').addEventListener('click', leaveAndReload);

function leaveAndReload() {
  socket.emit('leaveRoom');
  setTimeout(() => location.reload(), 80);
}

$('againBtn').addEventListener('click', () => socket.emit('playAgain'));

$('clueBtn').addEventListener('click', submitClue);
$('clueInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') submitClue();
});

function submitClue() {
  const clue = $('clueInput').value.trim();
  if (!clue) return;
  socket.emit('submitClue', { clue });
}

$('guessBtn').addEventListener('click', submitGuess);
$('guessInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') submitGuess();
});

function submitGuess() {
  const guess = $('guessInput').value.trim();
  if (!guess) return;
  socket.emit('submitGuess', { guess });
}

// ---------- 3D picking ----------

function handlePick(playerId) {
  if (!lastState || lastState.phase !== 'vote') return;
  if (playerId === myId) return toast("You can't vote for yourself.");
  castVote(playerId);
}

function castVote(targetId) {
  if (!lastState || lastState.phase !== 'vote') return;
  if (targetId === myId) return toast("You can't vote for yourself.");

  myVoteTarget = targetId;
  socket.emit('submitVote', { targetId });
  setSelected(targetId);

  const target = lastState.players.find(p => p.id === targetId);
  if (target) toast(`You voted for ${target.name}`, false);
  renderVoteButtons(lastState);
}

// One listener for the whole vote list, so clicks survive re-renders.
$('voteButtons').addEventListener('click', e => {
  const btn = e.target.closest('button[data-id]');
  if (!btn || btn.disabled) return;
  castVote(btn.dataset.id);
});

// ---------- socket events ----------

socket.on('connect_error', err => toast(`Game server connection failed: ${err.message || 'Please try again.'}`));
socket.on('connect', () => {
  myId = socket.id;
  if (pendingSocketAction) {
    const action = pendingSocketAction;
    pendingSocketAction = null;
    action();
  }
});

socket.on('joined', ({ isHost }) => {
  showPanel('lobby');
  $('lobby').dataset.host = isHost ? '1' : '0';
});

socket.on('errorMessage', message => toast(message));

socket.on('role', role => {
  myRole = role;
  // The word can arrive after the phase state, so redraw the current screen with it.
  if (lastState) render(lastState);
});

socket.on('state', state => {
  myId = socket.id;
  lastState = state;
  render(state);
  if (state.phase === 'results') setTimeout(() => refreshProfile().catch(console.error), 1200);
});

// ---------- rendering ----------

function render(state) {
  // The room code, once we have it, goes in the lobby header.
  $('roomCode').textContent = state.code;

  const me = state.players.find(p => p.id === myId);
  const isHost = state.hostId === myId;

  if (state.phase === 'lobby') {
    resetStage();
    state.players.forEach(p => setVoteCount(p.id, 0));
    myRole = null;
    myVoteTarget = null;
  }

  renderPlayers(state.players, myId);
  updateStatuses(state);

  switch (state.phase) {
    case 'lobby':   renderLobby(state, isHost); break;
    case 'reveal':  renderReveal(state); break;
    case 'clue':    renderClue(state, me); break;
    case 'discussion': renderDiscussion(state); break;
    case 'vote':    renderVote(state, me); break;
    case 'guess':   renderGuess(state); break;
    case 'results': renderResults(state, isHost); break;
  }

  startTimer(state.remainingMs);
}

function updateStatuses(state) {
  if (state.phase === 'clue') {
    state.players.forEach(p => setStatus(p.id, p.hasClue ? 'done' : 'waiting'));
  } else if (state.phase === 'vote') {
    state.players.forEach(p => setStatus(p.id, p.hasVoted ? 'done' : 'waiting'));
  } else {
    state.players.forEach(p => setStatus(p.id, 'waiting'));
  }

  if (state.phase === 'discussion' || state.phase === 'vote' || state.phase === 'guess' || state.phase === 'results') {
    state.players.forEach(p => {
      if (p.clue) showClue(p.id, p.clue);
    });
  } else {
    clearClues();
  }

  if (state.phase !== 'vote') setSelected(null);
}

function renderLobby(state, isHost) {
  showPanel('lobby');
  $('lobbyPlayers').innerHTML = state.players.map(p => `
    <li>
      <span>${escapeHtml(p.character)} ${playerNameHtml(p)}</span>
      ${p.id === state.hostId ? '<span class="tag">👑 host</span>' : ''}
    </li>`).join('');

  $('playerCount').textContent = `(${state.players.length}/${config ? config.maxPlayers : 12})`;

  const min = config ? config.minPlayers : 3;
  const enoughPlayers = state.players.length >= min;

  $('startBtn').disabled = !(isHost && enoughPlayers);
  $('startBtn').textContent = isHost ? 'Start game' : 'Waiting for host...';
  $('packSelect').disabled = !isHost;

  if (!enoughPlayers) {
    $('lobbyHint').textContent = `Need at least ${min} players. Invite your friends.`;
  } else if (!isHost) {
    $('lobbyHint').textContent = 'The host will start the game when ready.';
  } else {
    $('lobbyHint').textContent = 'Everyone is in. Pick a category and start.';
  }
}

function renderReveal(state) {
  showPanel('hud');
  showHudBox('revealBox');
  $('phaseLabel').textContent = 'Memorise your word';
  myVoteTarget = null;

  if (myRole) {
    $('roleText').innerHTML = myRole.isImposter
      ? '🕵️ You are the <span style="color:#ef4444">IMPOSTER</span>'
      : '🧑 You are a <span style="color:#22c55e">crewmate</span>';
    $('wordText').textContent = myRole.word;
    $('wordText').style.color = myRole.isImposter ? '#ef4444' : '#22c55e';
  }
}

function renderClue(state, me) {
  showPanel('hud');
  showHudBox('clueBox');
  $('phaseLabel').textContent = 'Give your clue';

  if (myRole) {
    $('clueWord').textContent = myRole.word;
    $('clueWord').style.color = myRole.isImposter ? '#ef4444' : '#22c55e';
  }

  const alreadySent = me && me.hasClue;
  $('clueInput').disabled = alreadySent;
  $('clueBtn').disabled = alreadySent;
  $('clueStatus').textContent = alreadySent
    ? `Clue sent. Waiting for others (${state.players.filter(p => p.hasClue).length}/${state.players.length})...`
    : 'One word only. Linked to your word, but do not say it.';

  if (!alreadySent && document.activeElement !== $('clueInput')) {
    $('clueInput').focus();
  }
}

function renderDiscussion(state) {
  showPanel('hud');
  showHudBox('discussionBox');
  $('phaseLabel').textContent = 'Discussion. Find the odd one out';

  if (myRole) {
    $('discussionWord').textContent = myRole.word;
    $('discussionWord').style.color = myRole.isImposter ? '#ef4444' : '#22c55e';
  }

  $('clueList').innerHTML = state.players.map(p => `
    <li>
      <span>${escapeHtml(p.character)} ${playerNameHtml(p)}</span>
      <span class="clue">${escapeHtml(p.clue || '...')}</span>
    </li>`).join('');
}

function renderVote(state, me) {
  showPanel('hud');
  showHudBox('voteBox');
  $('phaseLabel').textContent = 'Vote out the imposter';

  const voted = me && me.hasVoted;
  const votedCount = state.players.filter(p => p.hasVoted).length;
  $('voteStatus').textContent = voted
    ? `Vote cast. Waiting for others (${votedCount}/${state.players.length})...`
    : '';

  renderVoteButtons(state);
  if (myVoteTarget) setSelected(myVoteTarget);
}

function renderVoteButtons(state) {
  const box = $('voteButtons');
  box.innerHTML = state.players.map(p => {
    const isMe = p.id === myId;
    const cls = p.id === myVoteTarget ? 'voted' : '';
    return `<button class="${cls}" data-id="${p.id}" ${isMe ? 'disabled' : ''}>
      ${escapeHtml(p.character)} ${escapeHtml(p.name)}${p.isOwner ? ' (Owner)' : ''}${isMe ? ' (you)' : ''}
    </button>`;
  }).join('');

}

function renderGuess(state) {
  showPanel('hud');
  showHudBox('guessBox');
  $('phaseLabel').textContent = 'Last chance';

  const imposter = myId === state.imposterId || (myRole && myRole.isImposter);
  if (imposter) {
    $('guessIntro').textContent = 'You were caught! Guess the crew word to steal the win.';
    $('guessInput').disabled = false;
    $('guessBtn').disabled = false;
    if (document.activeElement !== $('guessInput')) $('guessInput').focus();
  } else {
    $('guessIntro').textContent = 'The imposter was caught and is making one final guess...';
    $('guessInput').disabled = true;
    $('guessBtn').disabled = true;
  }
}

function renderResults(state, isHost) {
  showPanel('results');
  const r = state.result;
  if (!r) return;

  // The imposter gets revealed in the 3D scene.
  showResults({ imposterId: r.imposterId, eliminatedId: r.eliminatedId, imposterIsRevealed: true });

  // Reflect the vote tally in the 3D labels.
  const tally = {};
  r.votes.forEach(v => {
    tally[v.targetId] = (tally[v.targetId] || 0) + 1;
  });
  state.players.forEach(p => setVoteCount(p.id, tally[p.id] || 0));

  const crewWin = r.winner === 'crew';
  $('winnerTitle').textContent = crewWin ? '🎉 Crewmates win!' : '💀 Imposter wins!';
  $('winnerTitle').style.color = crewWin ? '#22c55e' : '#ef4444';
  $('winnerReason').textContent = r.reason || '';

  $('crewWordText').textContent = r.crewWord;
  $('imposterWordText').textContent = r.imposterWord;

  const imposter = state.players.find(p => p.id === r.imposterId);
  const eliminated = state.players.find(p => p.id === r.eliminatedId);
  const parts = [];
  if (imposter) parts.push(`The imposter was ${imposter.character} ${imposter.name}.`);
  if (eliminated) parts.push(`${eliminated.character} ${eliminated.name} was ejected.`);
  if (r.guess) parts.push(`Their guess: "${r.guess}".`);
  $('imposterIdentity').textContent = parts.join(' ');

  $('resultClues').innerHTML = state.players.map(p => `
    <li>
      <span>${escapeHtml(p.character)} ${playerNameHtml(p)}</span>
      <span class="clue">${escapeHtml(p.clue || '-')}</span>
    </li>`).join('');

  $('againBtn').disabled = !isHost;
  $('againBtn').textContent = isHost ? 'Play again' : 'Waiting for host...';
}

// ---------- timer ----------

function startTimer(remainingMs) {
  clearInterval(timerHandle);
  const targets = [$('timer'), $('discussionTimer')];

  if (!remainingMs) {
    targets.forEach(el => { el.textContent = '--'; });
    return;
  }

  // Count down from the time the server reported, using this device's own clock.
  const endAt = Date.now() + remainingMs;
  const tick = () => {
    const secs = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
    targets.forEach(el => { el.textContent = `${secs}s`; });
    if (secs <= 0) clearInterval(timerHandle);
  };
  tick();
  timerHandle = setInterval(tick, 250);
}

// ---------- boot ----------

initStage($('stage'), handlePick);
loadConfig().catch(() => toast('Could not load game settings. Check the game server URL.'));
restoreSession().catch(err=>console.error(err));
