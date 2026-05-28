const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const { PokerGame } = require('./server/poker-engine');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// In-memory rooms
const rooms = {}; // roomId -> PokerGame
const socketToRoom = {}; // socketId -> {roomId, playerId}

function broadcastRoom(roomId) {
  const game = rooms[roomId];
  if (!game) return;
  // Send each player their personalized state
  const roomSockets = io.sockets.adapter.rooms.get(roomId);
  if (!roomSockets) return;
  for (const socketId of roomSockets) {
    const info = socketToRoom[socketId];
    if (info) {
      io.to(socketId).emit('gameState', game.getPublicState(info.playerId));
    }
  }
}

io.on('connection', (socket) => {
  console.log('Connected:', socket.id);
  
  socket.on('buyIn', ({ amount }) => {
    const info = socketToRoom[socket.id];
    if (!info) return;
    const game = rooms[info.roomId];
    if (!game) return;
    const result = game.buyIn(info.playerId, amount);
    if (!result.ok) {
      socket.emit('error', { msg: result.msg });
    } else {
      broadcastRoom(info.roomId);
      socket.emit('buyInSuccess', { newChips: result.newChips });
    }
  });

  socket.on('createRoom', ({ playerName, avatar, chips, smallBlind, bigBlind }) => {
    const roomId = Math.random().toString(36).substr(2, 6).toUpperCase();
    const playerId = uuidv4();
    const game = new PokerGame(roomId);
    game.smallBlind = smallBlind || 10;
    game.bigBlind = bigBlind || 20;
    game.addPlayer(playerId, playerName || 'Player', avatar || '🎩', chips || 1000);
    rooms[roomId] = game;
    socket.join(roomId);
    socketToRoom[socket.id] = { roomId, playerId };
    socket.emit('joined', { roomId, playerId });
    broadcastRoom(roomId);
  });

  socket.on('joinRoom', ({ roomId, playerName, avatar, chips }) => {
    const game = rooms[roomId];
    if (!game) { socket.emit('error', { msg: 'Room not found' }); return; }
    if (game.phase !== 'waiting' && game.phase !== 'showdown') {
      // Allow spectate join but not play
    }
    const playerId = uuidv4();
    const added = game.addPlayer(playerId, playerName || 'Player', avatar || '🎴', chips || 1000);
    if (!added) { socket.emit('error', { msg: 'Room full or already joined' }); return; }
    socket.join(roomId);
    socketToRoom[socket.id] = { roomId, playerId };
    socket.emit('joined', { roomId, playerId });
    broadcastRoom(roomId);
  });

  socket.on('startRound', () => {
    const info = socketToRoom[socket.id];
    if (!info) return;
    const game = rooms[info.roomId];
    if (!game) return;
    if (!game.canStart()) { socket.emit('error', { msg: 'Need at least 2 players to start' }); return; }
    const ok = game.startRound();
    if (ok) broadcastRoom(info.roomId);
  });

  socket.on('playerAction', ({ action, amount }) => {
    const info = socketToRoom[socket.id];
    if (!info) return;
    const game = rooms[info.roomId];
    if (!game) return;
    const result = game.playerAction(info.playerId, action, amount);
    if (!result.ok) { socket.emit('error', { msg: result.msg }); return; }
    broadcastRoom(info.roomId);
  });

  socket.on('nextRound', () => {
    const info = socketToRoom[socket.id];
    if (!info) return;
    const game = rooms[info.roomId];
    if (!game) return;
    game.nextRound();   // changed from setting phase directly
    broadcastRoom(info.roomId);
  });

  socket.on('updateProfile', ({ name, avatar }) => {
    const info = socketToRoom[socket.id];
    if (!info) return;
    const game = rooms[info.roomId];
    if (!game) return;
    const player = game.getPlayer(info.playerId);
    if (player) {
      if (name) player.name = name;
      if (avatar) player.avatar = avatar;
      broadcastRoom(info.roomId);
    }
  });

  socket.on('setBlinds', ({ smallBlind, bigBlind }) => {
    const info = socketToRoom[socket.id];
    if (!info) return;
    const game = rooms[info.roomId];
    if (!game || game.phase !== 'waiting') return;
    game.smallBlind = Math.max(1, smallBlind);
    game.bigBlind = Math.max(2, bigBlind);
    broadcastRoom(info.roomId);
  });

  socket.on('disconnect', () => {
    const info = socketToRoom[socket.id];
    if (info) {
      const game = rooms[info.roomId];
      if (game && game.phase === 'waiting') {
        game.removePlayer(info.playerId);
        broadcastRoom(info.roomId);
        if (game.players.length === 0) delete rooms[info.roomId];
      } else if (game) {
        // Mark as sitting out instead of removing mid-game
        const player = game.getPlayer(info.playerId);
        if (player) player.sitting = false;
        broadcastRoom(info.roomId);
      }
      delete socketToRoom[socket.id];
    }
    console.log('Disconnected:', socket.id);
  });
});

// Serve index for any route
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🃏 Poker server running on http://localhost:${PORT}`);
});
