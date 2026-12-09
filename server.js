const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const rooms = {};

function generateRoomCode() {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

function assignRoles(players) {
  const count = players.length;
  let roles = [];

  const mafiaCount = Math.max(1, Math.floor(count / 4));
  for (let i = 0; i < mafiaCount; i++) roles.push('Mafia');

  if (count >= 4) roles.push('Doctor');
  if (count >= 5) roles.push('Detective');
  if (count >= 6) roles.push('Hakim'); // الحكيم كيدخل من 6 لعابة الفوق

  while (roles.length < count) {
    roles.push('Citizen');
  }

  roles = roles.sort(() => Math.random() - 0.5);

  players.forEach((p, index) => {
    p.role = roles[index];
    p.alive = true;
  });
}

function checkWinCondition(room) {
  const alivePlayers = room.players.filter(p => p.alive);
  const aliveMafia = alivePlayers.filter(p => p.role === 'Mafia');
  const aliveTown = alivePlayers.filter(p => p.role !== 'Mafia');

  if (aliveMafia.length === 0) return 'Citizens';
  if (aliveMafia.length >= aliveTown.length) return 'Mafia';
  return null;
}

io.on('connection', (socket) => {
  // Create Room
  socket.on('createRoom', ({ playerName }) => {
    const code = generateRoomCode();
    rooms[code] = {
      code,
      host: socket.id,
      phase: 'lobby',
      players: [{ id: socket.id, name: playerName, role: null, alive: true }],
      nightActions: { mafiaTarget: null, doctorTarget: null, detectiveChecked: false },
      hakimUsedToday: false,
      votes: {}
    };
    socket.join(code);
    socket.emit('roomJoined', { code, isHost: true, players: rooms[code].players });
  });

  // Join Room
  socket.on('joinRoom', ({ code, playerName }) => {
    const room = rooms[code];
    if (!room) return socket.emit('errorMsg', 'Room makaynach!');
    if (room.phase !== 'lobby') return socket.emit('errorMsg', 'L-game deja bdat!');

    room.players.push({ id: socket.id, name: playerName, role: null, alive: true });
    socket.join(code);
    socket.emit('roomJoined', { code, isHost: false, players: room.players });
    io.to(code).emit('updatePlayers', room.players);
  });

  // WebRTC Voice Signaling
  socket.on('voice-ready', ({ code }) => {
    socket.to(code).emit('user-joined-voice', { userId: socket.id });
  });

  socket.on('webrtc-offer', ({ to, offer }) => {
    io.to(to).emit('webrtc-offer', { from: socket.id, offer });
  });

  socket.on('webrtc-answer', ({ to, answer }) => {
    io.to(to).emit('webrtc-answer', { from: socket.id, answer });
  });

  socket.on('webrtc-ice', ({ to, candidate }) => {
    io.to(to).emit('webrtc-ice', { from: socket.id, candidate });
  });

  // Start Game
  socket.on('startGame', ({ code }) => {
    const room = rooms[code];
    if (!room || room.host !== socket.id) return;
    if (room.players.length < 4) {
      return socket.emit('errorMsg', 'Khass 3la l-a9al 4 d l-la3aba bach tbda!');
    }

    assignRoles(room.players);
    room.phase = 'night';
    room.nightActions = { mafiaTarget: null, doctorTarget: null, detectiveChecked: false };
    room.hakimUsedToday = false;

    const mafiaIds = room.players.filter(p => p.role === 'Mafia').map(p => p.id);

    room.players.forEach(p => {
      io.to(p.id).emit('gameStarted', {
        role: p.role,
        mafiaIds: p.role === 'Mafia' ? mafiaIds : [],
        players: room.players.map(pl => ({ id: pl.id, name: pl.name, alive: pl.alive }))
      });
    });

    io.to(code).emit('phaseChange', { phase: 'night', message: 'Ta7 l-lil... L-Mafia, Tbib, w l-Boulissi khdamin daba.' });
  });

  // Night Actions
  socket.on('nightAction', ({ code, targetId }) => {
    const room = rooms[code];
    if (!room || room.phase !== 'night') return;

    const actor = room.players.find(p => p.id === socket.id);
    if (!actor || !actor.alive) return;

    if (actor.role === 'Mafia') {
      room.nightActions.mafiaTarget = targetId;
      socket.emit('actionConfirmed', 'Khtariti d-dahiyya dialek.');
    } else if (actor.role === 'Doctor') {
      room.nightActions.doctorTarget = targetId;
      socket.emit('actionConfirmed', 'Khtariti chkon t7mi had l-lila.');
    } else if (actor.role === 'Detective' && !room.nightActions.detectiveChecked) {
      room.nightActions.detectiveChecked = true;
      const target = room.players.find(p => p.id === targetId);
      const isMafia = target && target.role === 'Mafia';
      socket.emit('detectiveResult', {
        targetName: target.name,
        isMafia
      });
    }

    const hasDoctor = room.players.some(p => p.alive && p.role === 'Doctor');
    const hasDetective = room.players.some(p => p.alive && p.role === 'Detective');

    const mafiaDone = room.nightActions.mafiaTarget !== null;
    const doctorDone = !hasDoctor || room.nightActions.doctorTarget !== null;
    const detectiveDone = !hasDetective || room.nightActions.detectiveChecked;

    if (mafiaDone && doctorDone && detectiveDone) {
      resolveNight(room);
    }
  });

  // قدرة الحكيم بالنهار قبل التصويت (كيفحص 2 لعابة)
  socket.on('hakimCheck', ({ code, targetIds }) => {
    const room = rooms[code];
    if (!room || room.phase !== 'day' || room.hakimUsedToday) return;

    const actor = room.players.find(p => p.id === socket.id);
    if (!actor || !actor.alive || actor.role !== 'Hakim') return;
    if (!Array.isArray(targetIds) || targetIds.length !== 2) return;

    room.hakimUsedToday = true;
    const p1 = room.players.find(p => p.id === targetIds[0]);
    const p2 = room.players.find(p => p.id === targetIds[1]);
    if (!p1 || !p2) return;

    const hasMafia = (p1.role === 'Mafia') || (p2.role === 'Mafia');
    socket.emit('hakimResult', {
      names: [p1.name, p2.name],
      hasMafia
    });
  });

  function resolveNight(room) {
    const { mafiaTarget, doctorTarget } = room.nightActions;
    let news = 'Sba7 l-khir! Ma mat 7ed had l-lila.';

    if (mafiaTarget && mafiaTarget !== doctorTarget) {
      const victim = room.players.find(p => p.id === mafiaTarget);
      if (victim) {
        victim.alive = false;
        news = `Sba7 l-khir! L-Mafia qetlat: ${victim.name} 💀`;
      }
    } else if (mafiaTarget && mafiaTarget === doctorTarget) {
      news = 'Sba7 l-khir! L-Mafia 7awlat tqtel chi wahd, walakin Tbib 3etqo f akhir la7da! 💉';
    }

    const winner = checkWinCondition(room);
    if (winner) {
      room.phase = 'gameover';
      return io.to(room.code).emit('gameOver', { winner, players: room.players, news });
    }

    room.phase = 'day';
    room.votes = {};
    room.hakimUsedToday = false;
    io.to(room.code).emit('updatePlayers', room.players.map(pl => ({ id: pl.id, name: pl.name, alive: pl.alive })));
    io.to(room.code).emit('phaseChange', { phase: 'day', message: news });
  }

  // Day Voting
  socket.on('castVote', ({ code, targetId }) => {
    const room = rooms[code];
    if (!room || room.phase !== 'day') return;

    const voter = room.players.find(p => p.id === socket.id);
    if (!voter || !voter.alive) return;

    room.votes[socket.id] = targetId;
    socket.emit('actionConfirmed', 'Tsajjel t-taswit dialek!');

    const aliveCount = room.players.filter(p => p.alive).length;
    if (Object.keys(room.votes).length >= aliveCount) {
      resolveVotes(room);
    }
  });

  function resolveVotes(room) {
    const tally = {};
    Object.values(room.votes).forEach(targetId => {
      if (targetId !== 'skip') {
        tally[targetId] = (tally[targetId] || 0) + 1;
      }
    });

    let maxVotes = 0;
    let eliminatedId = null;
    let tie = false;

    for (const [id, count] of Object.entries(tally)) {
      if (count > maxVotes) {
        maxVotes = count;
        eliminatedId = id;
        tie = false;
      } else if (count === maxVotes) {
        tie = true;
      }
    }

    let news = 'T-ta3adol f l-aswat! Ma khrej 7ed l-youm.';
    if (eliminatedId && !tie) {
      const eliminated = room.players.find(p => p.id === eliminatedId);
      if (eliminated) {
        eliminated.alive = false;
        news = `L-mdina qerrat tkherrej: ${eliminated.name} (Kan ${eliminated.role})!`;
      }
    }

    const winner = checkWinCondition(room);
    if (winner) {
      room.phase = 'gameover';
      return io.to(room.code).emit('gameOver', { winner, players: room.players, news });
    }

    room.phase = 'night';
    room.nightActions = { mafiaTarget: null, doctorTarget: null, detectiveChecked: false };
    io.to(room.code).emit('updatePlayers', room.players.map(pl => ({ id: pl.id, name: pl.name, alive: pl.alive })));
    io.to(room.code).emit('phaseChange', { phase: 'night', message: `${news} — Daba ta7 l-lil men jdid...` });
  }

  socket.on('disconnect', () => {
    for (const code in rooms) {
      const room = rooms[code];
      const idx = room.players.findIndex(p => p.id === socket.id);
      if (idx !== -1) {
        room.players.splice(idx, 1);
        io.to(code).emit('user-left-voice', { userId: socket.id });
        if (room.players.length === 0) {
          delete rooms[code];
        } else {
          io.to(code).emit('updatePlayers', room.players);
        }
        break;
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server khdam f http://localhost:${PORT}`));