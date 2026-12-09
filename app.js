const socket = io();

let currentRoom = null;
let myRole = null;
let mafiaIds = [];
let currentPhase = 'lobby';
let playersList = [];
let hasActed = false;

// متغيرات خاصة بالحكيم
let hakimCheckedToday = false;
let hakimSelection = [];

// WebRTC Voice Variables
let localStream = null;
let isMicMuted = false;
const locallyMutedPeers = new Set();
const peers = {};
const audioElements = {};
const rtcConfig = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
};

// Elements
const homeScreen = document.getElementById('home-screen');
const lobbyScreen = document.getElementById('lobby-screen');
const gameScreen = document.getElementById('game-screen');
const gameoverScreen = document.getElementById('gameover-screen');
const voicePanel = document.getElementById('voice-panel');
const micBtn = document.getElementById('mic-btn');
const voiceStatus = document.getElementById('voice-status');

// فحص واش الرابط فيه كود ديال الروم (?room=1234)
const urlParams = new URLSearchParams(window.location.search);
const invitedRoomCode = urlParams.get('room');

if (invitedRoomCode) {
  document.getElementById('room-code-input').value = invitedRoomCode;
  const notice = document.getElementById('invite-notice');
  notice.textContent = `📩 Nta med3ow l Room #${invitedRoomCode} — Kteb smiytek w dkhol!`;
  notice.classList.remove('hidden');
  document.getElementById('create-btn').classList.add('hidden');
  document.querySelector('.divider').classList.add('hidden');
  document.getElementById('join-btn').className = 'btn primary';
}

// طلب الإذن ديال المايك
async function initMicrophone() {
  voicePanel.classList.remove('hidden');
  renderVoiceRoster();
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    socket.emit('voice-ready', { code: currentRoom });
  } catch (err) {
    micBtn.textContent = '🚫 Mic Masdoud';
    micBtn.className = 'mic-btn off';
    micBtn.disabled = true;
    voiceStatus.textContent = '3ti l-idn l Mic f navigateur!';
  }
}

micBtn.onclick = () => {
  if (!localStream) return;
  isMicMuted = !isMicMuted;
  updateVoicePermissions();
  renderVoiceRoster();
};

function renderVoiceRoster() {
  const roster = document.getElementById('voice-roster');
  roster.innerHTML = '';

  playersList.forEach(p => {
    const chip = document.createElement('div');
    chip.className = 'voice-chip' + (p.alive === false ? ' dead' : '');

    const nameSpan = document.createElement('span');
    nameSpan.textContent = p.name + (p.id === socket.id ? ' (Nta)' : '');
    chip.appendChild(nameSpan);

    if (p.id !== socket.id) {
      const btn = document.createElement('button');
      const isMuted = locallyMutedPeers.has(p.id);
      btn.className = 'peer-mute-btn' + (isMuted ? ' muted' : '');
      btn.textContent = isMuted ? '🔇' : '🔊';
      btn.title = isMuted ? '7iyed l-Mute' : 'Sekt had l-la3ib';

      btn.onclick = () => {
        if (locallyMutedPeers.has(p.id)) {
          locallyMutedPeers.delete(p.id);
        } else {
          locallyMutedPeers.add(p.id);
        }
        updateVoicePermissions();
        renderVoiceRoster();
      };
      chip.appendChild(btn);
    } else {
      const myIcon = document.createElement('span');
      myIcon.textContent = isMicMuted ? '🔇' : '🎙️';
      chip.appendChild(myIcon);
    }

    roster.appendChild(chip);
  });
}

function createPeerConnection(targetId, isInitiator) {
  if (peers[targetId]) return peers[targetId];

  const pc = new RTCPeerConnection(rtcConfig);
  peers[targetId] = pc;

  if (localStream) {
    localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
  }

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      socket.emit('webrtc-ice', { to: targetId, candidate: event.candidate });
    }
  };

  pc.ontrack = (event) => {
    let audio = audioElements[targetId];
    if (!audio) {
      audio = document.createElement('audio');
      audio.autoplay = true;
      document.getElementById('audio-container').appendChild(audio);
      audioElements[targetId] = audio;
    }
    audio.srcObject = event.streams[0];
    updateVoicePermissions();
  };

  if (isInitiator) {
    pc.createOffer()
      .then(offer => pc.setLocalDescription(offer))
      .then(() => {
        socket.emit('webrtc-offer', { to: targetId, offer: pc.localDescription });
      });
  }

  return pc;
}

socket.on('user-joined-voice', ({ userId }) => {
  createPeerConnection(userId, true);
});

socket.on('webrtc-offer', async ({ from, offer }) => {
  const pc = createPeerConnection(from, false);
  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit('webrtc-answer', { to: from, answer: pc.localDescription });
});

socket.on('webrtc-answer', async ({ from, answer }) => {
  const pc = peers[from];
  if (pc) await pc.setRemoteDescription(new RTCSessionDescription(answer));
});

socket.on('webrtc-ice', async ({ from, candidate }) => {
  const pc = peers[from];
  if (pc && candidate) await pc.addIceCandidate(new RTCIceCandidate(candidate));
});

socket.on('user-left-voice', ({ userId }) => {
  locallyMutedPeers.delete(userId);
  if (peers[userId]) {
    peers[userId].close();
    delete peers[userId];
  }
  if (audioElements[userId]) {
    audioElements[userId].remove();
    delete audioElements[userId];
  }
  renderVoiceRoster();
});

function updateVoicePermissions() {
  const me = playersList.find(p => p.id === socket.id);
  const amIAlive = !me || me.alive;

  let canSpeak = !isMicMuted;

  if (currentPhase === 'night') {
    if (!amIAlive || myRole !== 'Mafia') {
      canSpeak = false;
      voiceStatus.textContent = '🤫 L-Lil: L-Mic msakt l l-mowatinin';
    } else {
      voiceStatus.textContent = '😈 Chat Sirri d L-Mafia!';
    }
  } else if (currentPhase === 'day') {
    if (!amIAlive) {
      canSpeak = false;
      voiceStatus.textContent = '💀 Mti (Katssme3 ghir)';
    } else {
      voiceStatus.textContent = isMicMuted ? '🔇 Mic: OFF' : '🗣️ N-Nhar: Kolchi kayssme3';
    }
  } else {
    voiceStatus.textContent = isMicMuted ? '🔇 Mic: OFF' : '🎙️ Sot khdam';
  }

  if (localStream) {
    localStream.getAudioTracks().forEach(t => (t.enabled = canSpeak));
  }

  if (isMicMuted) {
    micBtn.textContent = '🔇 Mic: OFF';
    micBtn.className = 'mic-btn off';
  } else {
    micBtn.textContent = '🎙️ Mic: ON';
    micBtn.className = 'mic-btn on';
  }

  for (const [peerId, audio] of Object.entries(audioElements)) {
    if (locallyMutedPeers.has(peerId)) {
      audio.muted = true;
    } else if (currentPhase === 'night') {
      const bothMafia = myRole === 'Mafia' && mafiaIds.includes(peerId) && amIAlive;
      audio.muted = !bothMafia;
    } else {
      audio.muted = false;
    }
  }
}

// Game Buttons & Events
document.getElementById('create-btn').onclick = () => {
  const playerName = document.getElementById('player-name').value.trim();
  if (!playerName) return showError('Kteb smiytek hiya lowla!');
  socket.emit('createRoom', { playerName });
};

document.getElementById('join-btn').onclick = () => {
  const playerName = document.getElementById('player-name').value.trim();
  const code = document.getElementById('room-code-input').value.trim();
  if (!playerName || !code) return showError('Kteb smiytek w l-code d Room!');
  socket.emit('joinRoom', { code, playerName });
};

document.getElementById('player-name').addEventListener('keypress', (e) => {
  if (e.key === 'Enter' && invitedRoomCode) {
    document.getElementById('join-btn').click();
  }
});

document.getElementById('copy-link-btn').onclick = () => {
  const linkInput = document.getElementById('invite-link-input');
  linkInput.select();
  navigator.clipboard.writeText(linkInput.value);
  const btn = document.getElementById('copy-link-btn');
  btn.textContent = '✅ T-copia l-Lien!';
  setTimeout(() => {
    btn.textContent = '🔗 Copy Link d Room';
  }, 2000);
};

document.getElementById('start-btn').onclick = () => {
  socket.emit('startGame', { code: currentRoom });
};

document.getElementById('skip-vote-btn').onclick = () => {
  if (hasActed) return;
  hasActed = true;
  socket.emit('castVote', { code: currentRoom, targetId: 'skip' });
};

document.getElementById('hakim-skip-btn').onclick = () => {
  hakimCheckedToday = true;
  hakimSelection = [];
  document.getElementById('hakim-panel').classList.add('hidden');
  renderGameGrid();
};

function showError(msg) {
  document.getElementById('error-text').textContent = msg;
}

socket.on('errorMsg', (msg) => showError(msg));

socket.on('roomJoined', ({ code, isHost, players }) => {
  currentRoom = code;
  playersList = players;
  homeScreen.classList.add('hidden');
  lobbyScreen.classList.remove('hidden');
  document.getElementById('display-code').textContent = code;

  const inviteUrl = `${window.location.origin}/?room=${code}`;
  document.getElementById('invite-link-input').value = inviteUrl;
  window.history.replaceState({}, '', `?room=${code}`);

  if (isHost) {
    document.getElementById('start-btn').classList.remove('hidden');
    document.getElementById('waiting-host').classList.add('hidden');
  }
  renderLobby(players);
  initMicrophone();
});

socket.on('updatePlayers', (players) => {
  playersList = players;
  if (currentPhase === 'lobby') {
    renderLobby(players);
  } else {
    renderGameGrid();
  }
  renderVoiceRoster();
  updateVoicePermissions();
});

function renderLobby(players) {
  const ul = document.getElementById('lobby-players');
  ul.innerHTML = '';
  players.forEach((p, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>👤 ${p.name}</span> ${i === 0 ? '<span style="color:#fbbf24;font-size:12px;">👑 Host</span>' : ''}`;
    ul.appendChild(li);
  });
}

function styleRoleCard(role) {
  const card = document.getElementById('role-card');
  const roleEl = document.getElementById('my-role');
  card.className = 'role-box role-' + role.toLowerCase();

  const badges = {
    Mafia: '🩸 MAFIA',
    Doctor: '💉 DOCTOR (TBIB)',
    Detective: '🔍 DETECTIVE (BOULISSI)',
    Hakim: '🧙‍♂️ HAKIM (SAGE)',
    Citizen: '🛡️ CITIZEN (MOWATIN)'
  };
  roleEl.textContent = badges[role] || role;
}

socket.on('gameStarted', ({ role, mafiaIds: mIds, players }) => {
  myRole = role;
  mafiaIds = mIds || [];
  playersList = players;
  lobbyScreen.classList.add('hidden');
  gameScreen.classList.remove('hidden');
  styleRoleCard(role);
  renderVoiceRoster();
  updateVoicePermissions();
});

socket.on('phaseChange', ({ phase, message }) => {
  currentPhase = phase;
  hasActed = false;
  hakimCheckedToday = false;
  hakimSelection = [];

  const phaseBadge = document.getElementById('phase-badge');
  if (phase === 'night') {
    document.body.className = 'theme-night';
    phaseBadge.textContent = '🌙 L-LIL (NIGHT)';
    phaseBadge.className = 'phase-indicator';
  } else if (phase === 'day') {
    document.body.className = 'theme-day';
    phaseBadge.textContent = '☀️ N-NHAR (DAY)';
    phaseBadge.className = 'phase-indicator day';
  }

  document.getElementById('news-banner').textContent = message;
  document.getElementById('status-msg').textContent = '';
  document.getElementById('detective-alert').classList.add('hidden');

  const me = playersList.find(p => p.id === socket.id);
  const amIAlive = me && me.alive;

  const hakimPanel = document.getElementById('hakim-panel');
  if (phase === 'day' && myRole === 'Hakim' && amIAlive) {
    hakimPanel.classList.remove('hidden');
  } else {
    hakimPanel.classList.add('hidden');
  }

  const skipBtn = document.getElementById('skip-vote-btn');
  if (phase === 'day') {
    skipBtn.classList.remove('hidden');
  } else {
    skipBtn.classList.add('hidden');
  }

  renderGameGrid();
  renderVoiceRoster();
  updateVoicePermissions();
});

function renderGameGrid() {
  const grid = document.getElementById('players-grid');
  const title = document.getElementById('action-title');
  grid.innerHTML = '';

  const me = playersList.find(p => p.id === socket.id);
  const amIAlive = me && me.alive;
  const isHakimPowerActive = (currentPhase === 'day' && myRole === 'Hakim' && amIAlive && !hakimCheckedToday);

  if (!amIAlive) {
    title.textContent = 'Nta mti 💀 (Katferrej daba)';
  } else if (currentPhase === 'night') {
    if (myRole === 'Mafia') title.textContent = '🔪 Khtar chkon tqtel had l-lila:';
    else if (myRole === 'Doctor') title.textContent = '💉 Khtar chkon t7mi (t9der t7mi rassek):';
    else if (myRole === 'Detective') title.textContent = '🔍 Khtar chkon t-7eqqeq m3ah:';
    else title.textContent = '💤 Nta na3ess... Tsena sba7:';
  } else if (currentPhase === 'day') {
    if (isHakimPowerActive) {
      title.textContent = `🧙‍♂️ Khtar 2 la3aba (${hakimSelection.length}/2):`;
    } else {
      title.textContent = '🗳️ Swet 3la chkon ykhrej men l-mdina:';
    }
  }

  playersList.forEach(p => {
    const btn = document.createElement('button');
    const isSelected = hakimSelection.includes(p.id);
    btn.className = 'player-card' + (p.alive ? '' : ' dead') + (isSelected ? ' selected' : '');
    btn.textContent = (p.alive ? '👤 ' : '💀 ') + p.name + (p.id === socket.id ? ' (Nta)' : '');

    let canClick = amIAlive && p.alive && !hasActed;
    if (currentPhase === 'night') {
      if (myRole === 'Citizen' || myRole === 'Hakim') canClick = false;
      if ((myRole === 'Mafia' || myRole === 'Detective') && p.id === socket.id) {
        canClick = false;
      }
    } else if (currentPhase === 'day') {
      if (p.id === socket.id) canClick = false;
    }

    btn.disabled = !canClick;
    btn.onclick = () => handlePlayerClick(p.id);
    grid.appendChild(btn);
  });
}

function handlePlayerClick(targetId) {
  if (hasActed) return;

  if (currentPhase === 'day' && myRole === 'Hakim' && !hakimCheckedToday) {
    if (hakimSelection.includes(targetId)) {
      hakimSelection = hakimSelection.filter(id => id !== targetId);
    } else {
      hakimSelection.push(targetId);
    }

    if (hakimSelection.length === 2) {
      hakimCheckedToday = true;
      document.getElementById('hakim-panel').classList.add('hidden');
      socket.emit('hakimCheck', { code: currentRoom, targetIds: hakimSelection });
      hakimSelection = [];
    }
    renderGameGrid();
    return;
  }

  hasActed = true;
  if (currentPhase === 'night') {
    socket.emit('nightAction', { code: currentRoom, targetId });
  } else if (currentPhase === 'day') {
    socket.emit('castVote', { code: currentRoom, targetId });
  }
  renderGameGrid();
}

socket.on('actionConfirmed', (msg) => {
  document.getElementById('status-msg').textContent = msg;
});

socket.on('detectiveResult', ({ targetName, isMafia }) => {
  const alertBox = document.getElementById('detective-alert');
  alertBox.classList.remove('hidden');
  alertBox.textContent = isMafia
    ? `🚨 T-ta7qiq: ${targetName} howa MAFIA!`
    : `✅ T-ta7qiq: ${targetName} BARI2 (Machi Mafia).`;
});

socket.on('hakimResult', ({ names, hasMafia }) => {
  const alertBox = document.getElementById('detective-alert');
  alertBox.classList.remove('hidden');
  alertBox.textContent = hasMafia
    ? `🧙‍♂️ Bassirat l-Hakim: Wahed 3la l-a9al bin (${names[0]} w ${names[1]}) howa MAFIA! 🚨`
    : `🧙‍♂️ Bassirat l-Hakim: (${names[0]} w ${names[1]}) b-jouj BARI2IN! ✅`;
});

socket.on('gameOver', ({ winner, players, news }) => {
  currentPhase = 'gameover';
  document.body.className = 'theme-lobby';
  updateVoicePermissions();
  gameScreen.classList.add('hidden');
  gameoverScreen.classList.remove('hidden');

  document.getElementById('winner-title').textContent =
    winner === 'Mafia' ? '😈 L-MAFIA REB7AT!' : '🎉 L-MOWATININ REB7O!';
  document.getElementById('final-news').textContent = news;

  const revealList = document.getElementById('reveal-list');
  revealList.innerHTML = '';
  players.forEach(p => {
    const li = document.createElement('li');
    li.innerHTML = `<span>${p.name} ${p.alive ? '❤️' : '💀'}</span> <strong style="color:#38bdf8;">${p.role}</strong>`;
    revealList.appendChild(li);
  });
});