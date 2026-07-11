const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  transports: ['websocket', 'polling']
});

app.use(express.static(path.join(__dirname, 'public')));

// ========== 词库 ==========
const WORDS = {
  animal: ['猫','狗','大象','长颈鹿','企鹅','熊猫','狮子','老虎','兔子','猴子','猫头鹰','海豚','蝴蝶','蜜蜂','章鱼','袋鼠','斑马','鳄鱼','孔雀','刺猬'],
  food: ['苹果','香蕉','蛋糕','汉堡','披萨','冰淇淋','寿司','面条','饺子','西瓜','草莓','热狗','甜甜圈','火锅','奶茶','三明治','月饼','烤鸭','咖啡','爆米花'],
  daily: ['雨伞','自行车','闹钟','吉他','电话','电视','书','椅子','太阳','月亮','星星','彩虹','圣诞树','灯泡','剪刀','钥匙','相机','气球','风筝','口罩'],
  idiom: ['守株待兔','画蛇添足','对牛弹琴','掩耳盗铃','刻舟求剑','亡羊补牢','杯弓蛇影','狐假虎威','井底之蛙','画龙点睛','盲人摸象','鸡飞蛋打','虎头蛇尾','马到成功','龙飞凤舞'],
  game: ['马里奥','俄罗斯方块','贪吃蛇','愤怒的小鸟','消消乐','王者荣耀','和平精英','原神','塞尔达','我的世界','魂斗罗','坦克大战','斗地主','麻将','跳一跳','植物大战僵尸','守望先锋','英雄联盟','CSGO','吃鸡']
};

// ========== 数据存储 ==========
const users = new Map();         // username -> { password, nickname, avatar }
const rooms = new Map();         // roomId -> room
const socketUser = new Map();    // socketId -> username
const userSocket = new Map();    // username -> socketId
const friends = new Map();       // username -> Set(friendUsernames)

// ========== 工具函数 ==========
function generateRoomId() {
  return Math.random().toString(36).substring(2, 7).toUpperCase();
}

function getWord(category) {
  let pool;
  if (category === 'all') {
    pool = [...WORDS.animal, ...WORDS.food, ...WORDS.daily, ...WORDS.idiom, ...WORDS.game];
  } else {
    pool = WORDS[category];
  }
  return pool[Math.floor(Math.random() * pool.length)];
}

function getOnlinePlayers(room) {
  return room.players.filter(p => p.isOnline);
}

function getRoomList() {
  const list = [];
  for (const [id, room] of rooms) {
    if (room.status !== 'closed') {
      const onlineCount = getOnlinePlayers(room).length;
      list.push({
        id,
        name: room.name,
        hostName: room.hostName,
        playerCount: onlineCount,
        maxPlayers: room.maxPlayers,
        hasPassword: !!room.password,
        mode: room.mode,
        status: room.status
      });
    }
  }
  return list;
}

function broadcastRoomList() {
  io.emit('room-list', { rooms: getRoomList() });
}

function getRoomPlayerList(room) {
  return room.players.map(p => ({
    id: p.id,
    username: p.username,
    nickname: p.nickname,
    avatar: p.avatar,
    isHost: p.id === room.hostId,
    isOnline: p.isOnline,
    score: p.score || 0
  }));
}

function broadcastRoomUpdate(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  io.to(roomId).emit('room-update', {
    room: {
      id: room.id,
      name: room.name,
      hostId: room.hostId,
      hostName: room.hostName,
      mode: room.mode,
      status: room.status,
      players: getRoomPlayerList(room),
      maxPlayers: room.maxPlayers
    }
  });
}

function cleanupRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  io.to(roomId).emit('room-closed', { message: '房间已解散' });
  for (const player of room.players) {
    const sock = io.sockets.sockets.get(player.id);
    if (sock) sock.leave(roomId);
  }
  rooms.delete(roomId);
  broadcastRoomList();
  console.log(`Room ${roomId} cleaned up`);
}

function transferHost(room) {
  const online = getOnlinePlayers(room);
  const newHost = online.find(p => p.id !== room.hostId);
  if (newHost) {
    room.hostId = newHost.id;
    room.hostName = newHost.nickname;
    console.log(`Host transferred to ${newHost.nickname} in room ${room.id}`);
    return true;
  }
  return false;
}

function processPlayerLeave(socket, roomId, room, playerIdx, reason) {
  const player = room.players[playerIdx];
  if (reason === 'disconnect') {
    player.isOnline = false;
  } else {
    room.players.splice(playerIdx, 1);
  }

  io.to(roomId).emit('chat-message', {
    from: '系统',
    text: `${player.nickname} 离开了房间`,
    type: 'system'
  });

  const onlineCount = getOnlinePlayers(room).length;

  if (onlineCount === 0) {
    cleanupRoom(roomId);
    return true;
  } else {
    if (room.hostId === socket.id) {
      transferHost(room);
    }

    if (room.status === 'playing') {
      const onlinePlayers = getOnlinePlayers(room);
      if (onlinePlayers.length <= 1) {
        io.to(roomId).emit('chat-message', {
          from: '系统',
          text: '在线玩家不足，游戏结束',
          type: 'system'
        });
        endGame(roomId, true);
        cleanupRoom(roomId);
        return true;
      } else {
        const drawerIdx = room.currentDrawerIndex % onlinePlayers.length;
        const drawer = onlinePlayers[drawerIdx];
        if (drawer && drawer.id === socket.id) {
          io.to(roomId).emit('chat-message', {
            from: '系统',
            text: `画家 ${player.nickname} ${reason === 'disconnect' ? '掉线了' : '离开了'}，跳过本轮`,
            type: 'system'
          });
          clearInterval(room.drawTimer);
          setTimeout(() => nextRound(roomId), 1500);
        }
      }
    }

    broadcastRoomUpdate(roomId);
  }

  socket.leave(roomId);
  return false;
}

function handlePlayerDisconnect(socket) {
  const username = socketUser.get(socket.id);
  for (const [roomId, room] of rooms) {
    const playerIdx = room.players.findIndex(p => p.id === socket.id);
    if (playerIdx === -1) continue;
    processPlayerLeave(socket, roomId, room, playerIdx, 'disconnect');
    break;
  }
  if (username) {
    socketUser.delete(socket.id);
    userSocket.delete(username);
  }
}

function handleVoluntaryLeave(socket) {
  for (const [roomId, room] of rooms) {
    const playerIdx = room.players.findIndex(p => p.id === socket.id);
    if (playerIdx === -1) continue;
    processPlayerLeave(socket, roomId, room, playerIdx, 'leave');
    break;
  }
}

// ========== 游戏逻辑 ==========
function startGame(roomId) {
  const room = rooms.get(roomId);
  if (!room || room.gameStarting) return;

  const onlinePlayers = getOnlinePlayers(room);
  if (onlinePlayers.length < 2) {
    io.to(roomId).emit('error-msg', '至少需要2名在线玩家才能开始');
    return;
  }

  room.gameStarting = true;
  room.status = 'playing';
  room.currentRound = 1;
  room.totalRounds = onlinePlayers.length * 2;
  room.currentDrawerIndex = 0;
  room.usedWords = new Set();
  room.strokes = [];
  room.roundInProgress = false;
  room.nextRoundPending = false;

  for (const p of room.players) {
    p.score = 0;
    p.hasGuessedThisRound = false;
  }

  io.to(roomId).emit('game-started', {
    totalRounds: room.totalRounds,
    playerCount: onlinePlayers.length
  });

  broadcastRoomUpdate(roomId);
  broadcastRoomList();
  startRound(roomId);
}

function startRound(roomId) {
  const room = rooms.get(roomId);
  if (!room || room.status !== 'playing' || room.roundInProgress) {
    console.log(`startRound skipped: room=${!!room}, status=${room?.status}, roundInProgress=${room?.roundInProgress}`);
    return;
  }

  const onlinePlayers = getOnlinePlayers(room);
  console.log(`startRound: room=${roomId}, onlinePlayers=${onlinePlayers.length}, players=${room.players.map(p=>p.nickname+':'+(p.isOnline?'on':'off')).join(',')}`);
  if (onlinePlayers.length === 0) {
    cleanupRoom(roomId);
    return;
  }
  if (onlinePlayers.length < 2) {
    console.log(`startRound: not enough players (${onlinePlayers.length}), ending game`);
    endGame(roomId, true);
    return;
  }

  room.roundInProgress = true;

  // 找到当前画家
  let drawer = null;
  let attempts = 0;
  while (attempts < onlinePlayers.length) {
    const idx = room.currentDrawerIndex % onlinePlayers.length;
    drawer = onlinePlayers[idx];
    if (drawer && drawer.isOnline) break;
    room.currentDrawerIndex++;
    attempts++;
  }

  if (!drawer || !drawer.isOnline) {
    room.roundInProgress = false;
    endGame(roomId, true);
    return;
  }

  // 选词
  let word = getWord(room.mode);
  while (room.usedWords.has(word)) {
    word = getWord(room.mode);
  }
  room.usedWords.add(word);
  room.currentWord = word;
  room.roundStartTime = Date.now();
  room.guessedPlayers = new Set();
  room.strokes = [];

  for (const p of room.players) {
    p.hasGuessedThisRound = false;
  }

  // 广播回合角色分配（所有玩家收到后自行判断角色）
  io.to(roomId).emit('round-role', {
    drawerId: drawer.id,
    word,
    round: room.currentRound,
    totalRounds: room.totalRounds,
    drawerName: drawer.nickname,
    drawerAvatar: drawer.avatar
  });

  console.log(`Room ${roomId} round ${room.currentRound}, drawer: ${drawer.nickname}(${drawer.id}), word: ${word}, onlinePlayers: ${onlinePlayers.length}`);

  // 作画倒计时
  let drawTime = 60;
  clearInterval(room.drawTimer);
  room.drawTimer = setInterval(() => {
    drawTime--;
    io.to(roomId).emit('draw-tick', { time: drawTime });

    const online = getOnlinePlayers(room);
    const guessers = online.filter(p => p.id !== drawer.id);
    if (room.guessedPlayers.size >= guessers.length) {
      clearInterval(room.drawTimer);
      setTimeout(() => endRound(roomId, false), 1000);
      return;
    }

    if (drawTime <= 0) {
      clearInterval(room.drawTimer);
      endRound(roomId, true);
    }
  }, 1000);

  console.log(`Room ${roomId} round ${room.currentRound}, drawer: ${drawer.nickname}, word: ${word}`);
}

function endRound(roomId, timeout) {
  const room = rooms.get(roomId);
  if (!room || room.status !== 'playing') return;

  clearInterval(room.drawTimer);
  room.roundInProgress = false;

  const onlinePlayers = getOnlinePlayers(room);
  const drawerIdx = room.currentDrawerIndex % onlinePlayers.length;
  const drawer = onlinePlayers[drawerIdx];

  // 画家得分：如果有人猜对，画家得5分
  let drawerPoints = 0;
  if (room.guessedPlayers.size > 0 && drawer) {
    drawerPoints = 5;
    drawer.score = (drawer.score || 0) + drawerPoints;
  }

  io.to(roomId).emit('round-ended', {
    answer: room.currentWord,
    timeout,
    drawerPoints,
    scores: room.players.map(p => ({
      id: p.id,
      name: p.nickname,
      avatar: p.avatar,
      score: p.score || 0
    })),
    hasNextRound: room.currentRound < room.totalRounds
  });

  console.log(`Room ${roomId} round ${room.currentRound} ended. Answer: ${room.currentWord}`);
}

function nextRound(roomId) {
  const room = rooms.get(roomId);
  if (!room || room.status !== 'playing' || room.nextRoundPending) {
    console.log(`nextRound skipped: room=${!!room}, status=${room?.status}, nextRoundPending=${room?.nextRoundPending}`);
    return;
  }

  room.nextRoundPending = true;
  room.currentRound++;
  room.currentDrawerIndex++;
  console.log(`nextRound: room=${roomId}, currentRound=${room.currentRound}/${room.totalRounds}, drawerIdx=${room.currentDrawerIndex}`);

  if (room.currentRound > room.totalRounds) {
    room.nextRoundPending = false;
    console.log(`nextRound: all rounds finished, ending game`);
    endGame(roomId);
    return;
  }

  setTimeout(() => {
    room.nextRoundPending = false;
    startRound(roomId);
  }, 2500);
}

function endGame(roomId, earlyEnd = false) {
  const room = rooms.get(roomId);
  if (!room) return;

  clearInterval(room.drawTimer);
  room.status = earlyEnd ? 'waiting' : 'finished';
  room.roundInProgress = false;
  room.nextRoundPending = false;
  room.gameStarting = false;

  const sortedScores = room.players
    .map(p => ({ name: p.nickname, avatar: p.avatar, score: p.score || 0 }))
    .sort((a, b) => b.score - a.score);

  io.to(roomId).emit('game-over', {
    scores: sortedScores,
    earlyEnd
  });

  broadcastRoomUpdate(roomId);
  broadcastRoomList();
  console.log(`Room ${roomId} game over. Early: ${earlyEnd}`);
}

function handleGuess(roomId, socketId, text) {
  const room = rooms.get(roomId);
  if (!room || room.status !== 'playing') return;

  const player = room.players.find(p => p.id === socketId);
  if (!player || !player.isOnline) return;

  // 画家不能猜
  const onlinePlayers = getOnlinePlayers(room);
  const drawerIdx = room.currentDrawerIndex % onlinePlayers.length;
  const drawer = onlinePlayers[drawerIdx];
  if (drawer && drawer.id === socketId) return;

  // 已经猜对的不重复猜
  if (room.guessedPlayers.has(socketId)) return;

  // 猜错了，广播
  if (text !== room.currentWord) {
    io.to(roomId).emit('chat-message', {
      from: player.nickname,
      avatar: player.avatar,
      text: text,
      type: 'guess-wrong'
    });
    return;
  }

  // 猜对了！按时间计算得分
  const elapsed = Math.floor((Date.now() - room.roundStartTime) / 1000);
  const points = Math.max(5, 20 - Math.floor(elapsed / 3)); // 每3秒扣1分，最高20最低5
  player.score = (player.score || 0) + points;
  room.guessedPlayers.add(socketId);
  player.hasGuessedThisRound = true;

  io.to(roomId).emit('chat-message', {
    from: '系统',
    text: `🎉 ${player.nickname} 猜对了！+${points}分`,
    type: 'system'
  });

  io.to(roomId).emit('guess-result', {
    playerId: socketId,
    playerName: player.nickname,
    correct: true,
    points
  });

  // 检查是否所有猜家都猜对了
  const guessers = onlinePlayers.filter(p => p.id !== drawer.id);
  if (room.guessedPlayers.size >= guessers.length) {
    clearInterval(room.drawTimer);
    setTimeout(() => endRound(roomId, false), 1000);
  }
}

// ========== Socket 连接 ==========
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  // 注册
  socket.on('register', ({ username, password, nickname, avatar }) => {
    if (!username || !password || !nickname) {
      socket.emit('auth-result', { success: false, message: '请填写完整信息' });
      return;
    }
    if (username.length < 3 || username.length > 12) {
      socket.emit('auth-result', { success: false, message: '用户名长度为3-12位' });
      return;
    }
    if (users.has(username)) {
      socket.emit('auth-result', { success: false, message: '用户名已存在' });
      return;
    }
    users.set(username, { password, nickname, avatar: avatar || '🐱' });
    socketUser.set(socket.id, username);
    userSocket.set(username, socket.id);
    socket.emit('auth-result', { success: true, message: '注册成功', user: { username, nickname, avatar: avatar || '🐱' } });
  });

  // 登录
  socket.on('login', ({ username, password }) => {
    const user = users.get(username);
    if (!user) {
      socket.emit('auth-result', { success: false, message: '用户不存在' });
      return;
    }
    if (user.password !== password) {
      socket.emit('auth-result', { success: false, message: '密码错误' });
      return;
    }
    // 顶号处理
    const oldSocketId = userSocket.get(username);
    if (oldSocketId && oldSocketId !== socket.id) {
      const oldSocket = io.sockets.sockets.get(oldSocketId);
      if (oldSocket) {
        oldSocket.emit('kicked', { message: '你的账号在别处登录' });
        handlePlayerDisconnect(oldSocket);
        oldSocket.disconnect(true);
      }
    }
    // 断线重连：如果用户之前在房间中（掉线状态），自动恢复
    for (const [roomId, room] of rooms) {
      const oldPlayer = room.players.find(p => p.username === username && !p.isOnline);
      if (oldPlayer) {
        oldPlayer.id = socket.id;
        oldPlayer.isOnline = true;
        socket.join(roomId);
        io.to(roomId).emit('chat-message', {
          from: '系统',
          text: `${oldPlayer.nickname} 重新连接了`,
          type: 'system'
        });
        // 如果当前房间在玩游戏，通知用户当前回合信息
        if (room.status === 'playing') {
          const onlinePlayers = getOnlinePlayers(room);
          const drawerIdx = room.currentDrawerIndex % onlinePlayers.length;
          const drawer = onlinePlayers[drawerIdx];
          if (drawer) {
            if (drawer.id === socket.id) {
              io.to(socket.id).emit('round-role', {
                drawerId: drawer.id,
                word: room.currentWord,
                round: room.currentRound,
                totalRounds: room.totalRounds,
                drawerName: drawer.nickname,
                drawerAvatar: drawer.avatar
              });
            } else {
              io.to(socket.id).emit('round-role', {
                drawerId: drawer.id,
                word: room.currentWord,
                round: room.currentRound,
                totalRounds: room.totalRounds,
                drawerName: drawer.nickname,
                drawerAvatar: drawer.avatar
              });
            }
            // 重发当前画布
            io.to(socket.id).emit('draw-history', { strokes: room.strokes || [] });
          }
        }
        broadcastRoomUpdate(roomId);
        broadcastRoomList();
        break;
      }
    }

    socketUser.set(socket.id, username);
    userSocket.set(username, socket.id);
    socket.emit('auth-result', { success: true, message: '登录成功', user: { username, nickname: user.nickname, avatar: user.avatar } });
  });

  // 获取房间列表
  socket.on('get-rooms', () => {
    socket.emit('room-list', { rooms: getRoomList() });
  });

  // 创建房间
  socket.on('create-room', ({ name, password, mode }) => {
    const username = socketUser.get(socket.id);
    if (!username) {
      socket.emit('error-msg', '请先登录');
      return;
    }
    const user = users.get(username);
    const roomId = generateRoomId();

    const room = {
      id: roomId,
      name: name || `${user.nickname}的房间`,
      password: password || '',
      hostId: socket.id,
      hostName: user.nickname,
      mode: mode || 'all',
      status: 'waiting',
      maxPlayers: 5,
      players: [{
        id: socket.id,
        username,
        nickname: user.nickname,
        avatar: user.avatar,
        isOnline: true,
        score: 0
      }],
      currentRound: 0,
      totalRounds: 0,
      currentDrawerIndex: 0,
      usedWords: new Set(),
      currentWord: '',
      guessedPlayers: new Set(),
      strokes: [],
      drawTimer: null
    };

    rooms.set(roomId, room);
    socket.join(roomId);
    socket.emit('room-created', { roomId, room: { ...room, players: getRoomPlayerList(room) } });
    broadcastRoomList();
  });

  // 加入房间
  socket.on('join-room', ({ roomId, password }) => {
    const username = socketUser.get(socket.id);
    if (!username) {
      socket.emit('error-msg', '请先登录');
      return;
    }
    const roomIdUpper = roomId.toUpperCase().trim();
    const room = rooms.get(roomIdUpper);
    if (!room) {
      socket.emit('error-msg', '房间不存在');
      return;
    }
    if (room.status !== 'waiting') {
      socket.emit('error-msg', '房间正在进行游戏');
      return;
    }
    if (room.players.length >= room.maxPlayers) {
      socket.emit('error-msg', '房间已满');
      return;
    }
    if (room.password && room.password !== password) {
      socket.emit('error-msg', '密码错误');
      return;
    }
    if (room.players.find(p => p.id === socket.id)) {
      socket.emit('error-msg', '你已经在房间里了');
      return;
    }

    const user = users.get(username);
    room.players.push({
      id: socket.id,
      username,
      nickname: user.nickname,
      avatar: user.avatar,
      isOnline: true,
      score: 0
    });
    socket.join(roomIdUpper);

    socket.emit('joined-room', { roomId: roomIdUpper, room: { ...room, players: getRoomPlayerList(room) } });
    socket.to(roomIdUpper).emit('chat-message', {
      from: '系统',
      text: `${user.nickname} 加入了房间`,
      type: 'system'
    });

    broadcastRoomUpdate(roomIdUpper);
    broadcastRoomList();
  });

  // 离开房间
  socket.on('leave-room', () => {
    handleVoluntaryLeave(socket);
    socket.emit('left-room');
  });

  // 开始游戏
  socket.on('start-game', () => {
    for (const [roomId, room] of rooms) {
      if (room.hostId === socket.id && room.status === 'waiting') {
        startGame(roomId);
        return;
      }
    }
    socket.emit('error-msg', '只有房主才能开始游戏');
  });

  // 画布数据
  socket.on('stroke-data', (data) => {
    for (const [roomId, room] of rooms) {
      const player = room.players.find(p => p.id === socket.id);
      if (!player) continue;
      if (room.status === 'playing') {
        const online = getOnlinePlayers(room);
        const drawerIdx = room.currentDrawerIndex % online.length;
        const drawer = online[drawerIdx];
        if (drawer && drawer.id === socket.id) {
          room.strokes.push(data);
          socket.to(roomId).emit('stroke-data', data);
        }
      }
      break;
    }
  });

  // 猜词
  socket.on('submit-guess', ({ text }) => {
    if (!text) return;
    for (const [roomId, room] of rooms) {
      const player = room.players.find(p => p.id === socket.id);
      if (!player) continue;
      if (room.status === 'playing') {
        handleGuess(roomId, socket.id, text.trim());
      }
      break;
    }
  });

  // 聊天
  socket.on('chat', ({ text }) => {
    if (!text) return;
    const username = socketUser.get(socket.id);
    if (!username) return;
    const user = users.get(username);
    for (const [roomId, room] of rooms) {
      const player = room.players.find(p => p.id === socket.id);
      if (!player) continue;
      io.to(roomId).emit('chat-message', {
        from: user.nickname,
        avatar: user.avatar,
        text: text.trim(),
        type: 'chat'
      });
      break;
    }
  });

  // 请求下一回合（房主或系统触发）
  socket.on('next-round', () => {
    for (const [roomId, room] of rooms) {
      const player = room.players.find(p => p.id === socket.id);
      if (!player || !player.isOnline) {
        console.log(`next-round rejected: socket=${socket.id}, player=${!!player}, isOnline=${player?.isOnline}`);
        continue;
      }
      if (room.status === 'playing') {
        console.log(`next-round accepted: ${player.nickname} in room ${roomId}, round=${room.currentRound}/${room.totalRounds}, nextRoundPending=${room.nextRoundPending}`);
        nextRound(roomId);
      }
      break;
    }
  });

  // 重新开始
  socket.on('restart-game', () => {
    for (const [roomId, room] of rooms) {
      if (room.hostId === socket.id) {
        room.status = 'waiting';
        room.roundInProgress = false;
        room.nextRoundPending = false;
        room.gameStarting = false;
        room.players.forEach(p => { p.score = 0; });
        broadcastRoomUpdate(roomId);
        broadcastRoomList();
        io.to(roomId).emit('game-restarted');
        return;
      }
    }
    socket.emit('error-msg', '只有房主才能重新开始');
  });

  // ========== 好友系统 ==========
  socket.on('add-friend', ({ friendUsername }) => {
    const username = socketUser.get(socket.id);
    if (!username) {
      socket.emit('error-msg', '请先登录');
      return;
    }
    if (!friendUsername || friendUsername === username) {
      socket.emit('error-msg', '无效的用户名');
      return;
    }
    if (!users.has(friendUsername)) {
      socket.emit('error-msg', '该用户不存在');
      return;
    }
    if (!friends.has(username)) friends.set(username, new Set());
    friends.get(username).add(friendUsername);
    socket.emit('friend-added', { friendUsername });
  });

  socket.on('get-friends', () => {
    const username = socketUser.get(socket.id);
    if (!username) return;
    const myFriends = friends.get(username) || new Set();
    const list = [];
    for (const fname of myFriends) {
      const fu = users.get(fname);
      if (fu) {
        const isOnline = !!userSocket.get(fname);
        list.push({ username: fname, nickname: fu.nickname, avatar: fu.avatar, isOnline });
      }
    }
    socket.emit('friend-list', { friends: list });
  });

  socket.on('get-online-users', () => {
    const username = socketUser.get(socket.id);
    if (!username) return;
    const list = [];
    for (const [uname, uid] of userSocket) {
      if (uname !== username) {
        const u = users.get(uname);
        if (u) list.push({ username: uname, nickname: u.nickname, avatar: u.avatar });
      }
    }
    socket.emit('online-users', { users: list });
  });

  socket.on('invite-friend', ({ friendUsername, roomId }) => {
    const username = socketUser.get(socket.id);
    if (!username) return;
    const room = rooms.get(roomId);
    if (!room) return;
    const friendSocketId = userSocket.get(friendUsername);
    if (friendSocketId) {
      const user = users.get(username);
      io.to(friendSocketId).emit('invited', {
        from: user.nickname,
        fromAvatar: user.avatar,
        roomId,
        roomName: room.name
      });
    }
  });

  // 断开连接
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
    handlePlayerDisconnect(socket);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Draw & Guess server running on port ${PORT}`);
  console.log(`Open http://localhost:${PORT} in your browser`);
});
