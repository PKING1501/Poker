// ==================== GLOBAL VARIABLES ====================
let socket = null;
let currentRoomId = null;
let currentPlayerId = null;
let currentGameState = null;
let raiseSliderValue = 0;
let selectedAvatar = '🎩';      // default
let currentPhase = null;

// ==================== UTILITIES ====================
function showBuyInDialog() {
  if (!currentGameState) return;
  const me = getMe();
  if (!me) return;
  if (currentGameState.phase !== 'waiting') {
    showToast('You can only buy in between rounds', 'error');
    return;
  }
  const amount = prompt(`Enter buy-in amount (min ${currentGameState.bigBlind}):`, currentGameState.bigBlind);
  if (amount) {
    const val = parseInt(amount, 10);
    if (isNaN(val)) return;
    socket.emit('buyIn', { amount: val });
  }
}

function showToast(msg, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerText = msg;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
}

function copyRoomCode() {
    if (!currentRoomId) return;
    navigator.clipboard.writeText(currentRoomId);
    showToast('Room code copied!', 'success');
}

function toggleStats() {
    document.getElementById('statsPanel').classList.toggle('open');
}

function toggleProfile() {
    document.getElementById('profilePanel').classList.toggle('open');
}

function toggleHistory() {
    document.getElementById('historyBar').classList.toggle('open');
}

// Avatar picker generator
function buildAvatarPicker(containerId, selectedCallback) {
    const avatars = ['🎩', '🃏', '🐺', '🦊', '🐉', '👑', '🤠', '🧙', '🦸', '🐧'];
    const container = document.querySelector(containerId + ' .avatars');
    if (!container) return;
    container.innerHTML = '';
    avatars.forEach(emoji => {
        const div = document.createElement('div');
        div.className = 'avatar-opt';
        div.textContent = emoji;
        div.onclick = () => {
            document.querySelectorAll(containerId + ' .avatar-opt').forEach(opt => opt.classList.remove('selected'));
            div.classList.add('selected');
            if (selectedCallback) selectedCallback(emoji);
        };
        container.appendChild(div);
        if (emoji === selectedAvatar) div.click();
    });
}

// Save profile (avatar + name)
function saveProfile() {
    const newName = document.getElementById('profileName').value.trim();
    const newAvatar = document.querySelector('#profileAvatarPicker .avatar-opt.selected')?.textContent || selectedAvatar;
    if (newName) selectedAvatar = newAvatar;
    if (socket && currentRoomId) {
        socket.emit('updateProfile', { name: newName, avatar: newAvatar });
        showToast('Profile updated', 'success');
    }
    toggleProfile();
}

// Raise slider helpers
function updateRaiseLabel(val) {
    raiseSliderValue = parseInt(val, 10);
    document.getElementById('raiseLabel').innerText = raiseSliderValue;
}
function setRaisePct(pct) {
    if (!currentGameState) return;
    const pot = currentGameState.pot;
    let raiseAmount = Math.floor(pot * pct);
    const minRaise = currentGameState.minRaise;
    const toCall = currentGameState.currentBet - (getMe()?.bet || 0);
    raiseAmount = Math.max(raiseAmount, minRaise + (toCall || 0));
    const slider = document.getElementById('raiseSlider');
    slider.max = Math.min(getMe()?.chips || 0, 100000);
    slider.value = Math.min(raiseAmount, slider.max);
    updateRaiseLabel(slider.value);
}
function sendRaise() {
    const amount = raiseSliderValue;
    if (amount <= 0) return showToast('Invalid raise amount', 'error');
    sendAction('raise', amount);
}

// ==================== SOCKET ACTIONS ====================
function createRoom() {
    const name = document.getElementById('createName').value.trim() || 'Guest';
    const chips = parseInt(document.getElementById('createChips').value, 10);
    const sb = parseInt(document.getElementById('createSB').value, 10);
    const bb = parseInt(document.getElementById('createBB').value, 10);
    if (chips < sb + bb) {
        showToast('Chips must cover both blinds', 'error');
        return;
    }
    const avatarElem = document.querySelector('#createAvatarPicker .avatar-opt.selected');
    const avatar = avatarElem ? avatarElem.textContent : '🎩';
    selectedAvatar = avatar;
    socket.emit('createRoom', { playerName: name, avatar, chips, smallBlind: sb, bigBlind: bb });
}

function joinRoom() {
    const roomId = document.getElementById('joinCode').value.trim().toUpperCase();
    const name = document.getElementById('joinName').value.trim() || 'Guest';
    const chips = parseInt(document.getElementById('joinChips').value, 10);
    const avatarElem = document.querySelector('#joinAvatarPicker .avatar-opt.selected');
    const avatar = avatarElem ? avatarElem.textContent : '🎩';
    selectedAvatar = avatar;
    socket.emit('joinRoom', { roomId, playerName: name, avatar, chips });
}

function startRound() {
    socket.emit('startRound');
}

function sendAction(action, amount = 0) {
    socket.emit('playerAction', { action, amount });
}

function handleRoundBtn() {
  if (currentGameState?.phase === 'showdown') {
    socket.emit('nextRound');
  } else if (currentGameState?.canStart) {
    startRound();
  } else {
    showToast('Need at least 2 players with chips to start', 'error');
  }
}

// ==================== RENDERING FUNCTIONS ====================
function getMe() {
    if (!currentGameState || !currentPlayerId) return null;
    return currentGameState.players.find(p => p.id === currentPlayerId);
}

function updateUI(state) {
    if (!state) return;
    currentGameState = state;
    document.getElementById('phaseLabel').innerText = state.phase.toUpperCase();
    document.getElementById('potAmount').innerText = state.pot;
    document.getElementById('lastAction').innerText = state.lastAction || '';
    document.getElementById('roomCodeDisplay').innerText = state.roomId;
    currentRoomId = state.roomId;

    // Update community cards
    const communityDiv = document.getElementById('communityCards');
    communityDiv.innerHTML = '';
    state.communityCards.forEach(card => {
        communityDiv.appendChild(renderCard(card, false, true));
    });

    // Update players around table
    renderPlayersRing(state);

    // Show/hide action panel (only if it's my turn and game not ended)
    const me = getMe();
    const isMyTurn = (state.currentPlayer === currentPlayerId) && !me?.folded && state.phase !== 'showdown';
    const actionPanel = document.getElementById('actionPanel');
    const roundCtrl = document.getElementById('roundCtrl');
    if (isMyTurn && state.phase !== 'waiting') {
        actionPanel.style.display = 'block';
        roundCtrl.style.display = 'none';
        updateActionButtons(state, me);
    } else {
        actionPanel.style.display = 'none';
        
        // Show round control button when:
        // 1. waiting + canStart (any sitting player) -> "Start Round"
        // 2. showdown (any player) -> "Next Round"
        if (state.phase === 'waiting' && state.canStart && me && me.sitting) {
            document.getElementById('roundBtn').innerText = 'Start Round';
            roundCtrl.style.display = 'flex';
        } 
        else if (state.phase === 'showdown' && me && me.sitting) {
            document.getElementById('roundBtn').innerText = 'Next Round';
            roundCtrl.style.display = 'flex';
        }
        else {
            roundCtrl.style.display = 'none';
        }
    }

    // Show showdown overlay if phase = showdown and we have results
    const overlay = document.getElementById('showdownOverlay');
    if (state.phase === 'showdown' && state.history?.length && state.history[state.history.length-1]?.payouts) {
        renderShowdown(state.history[state.history.length-1]);
        overlay.style.display = 'flex';
    } else {
        overlay.style.display = 'none';
    }

    // Update history panel
    // renderHistory(state.history);

    // Update stats panel (if open)
    renderStats(state);
}

function renderCard(card, hidden = false, isCommunity = false) {
    const div = document.createElement('div');
    div.className = `card ${hidden ? 'face-down' : (card.suit === '♥' || card.suit === '♦') ? 'red' : 'black'} ${isCommunity ? '' : 'small'}`;
    if (!hidden && card.rank && card.suit) {
        const rankSpan = document.createElement('div');
        rankSpan.className = 'card-rank';
        rankSpan.innerText = card.rank;
        const suitSpan = document.createElement('div');
        suitSpan.className = 'card-suit';
        suitSpan.innerText = card.suit;
        div.appendChild(rankSpan);
        div.appendChild(suitSpan);
    } else if (hidden) {
        // face-down style (already handled by CSS)
    }
    return div;
}

function renderPlayersRing(state) {
    const ring = document.getElementById('playersRing');
    ring.innerHTML = '';
    const players = state.players.filter(p => p.sitting);
    const count = players.length;
    if (count === 0) return;

    // Positions around the oval (angles)
    players.forEach((player, idx) => {
        const angle = (idx / count) * 2 * Math.PI - Math.PI / 2;
        const radiusX = 45; // percentage relative to table width
        const radiusY = 35;
        const left = 50 + radiusX * Math.cos(angle);
        const top = 50 + radiusY * Math.sin(angle);
        const seat = document.createElement('div');
        seat.className = `player-seat ${player.id === currentPlayerId ? 'me' : ''} ${player.folded ? 'folded' : ''} ${state.currentPlayer === player.id ? 'active-turn' : ''}`;
        seat.style.left = `${left}%`;
        seat.style.top = `${top}%`;
        seat.style.position = 'absolute';
        seat.style.transform = 'translate(-50%, -50%)';

        // Avatar
        const avatarWrap = document.createElement('div');
        avatarWrap.className = 'player-avatar-wrap';
        const avatarDiv = document.createElement('div');
        avatarDiv.className = 'player-avatar';
        avatarDiv.innerText = player.avatar || '🎴';
        avatarWrap.appendChild(avatarDiv);
        if (state.dealerIndex !== undefined && players[state.dealerIndex]?.id === player.id) {
            const dealerChip = document.createElement('div');
            dealerChip.className = 'dealer-chip';
            dealerChip.innerText = 'D';
            avatarWrap.appendChild(dealerChip);
        }
        if (player.allIn) {
            const allInBadge = document.createElement('div');
            allInBadge.className = 'allin-badge';
            allInBadge.innerText = 'ALL IN';
            avatarWrap.appendChild(allInBadge);
        }

        // Info card
        const infoDiv = document.createElement('div');
        infoDiv.className = 'player-info';
        infoDiv.innerHTML = `
            <div class="player-name">${player.name}</div>
            <div class="player-chips">${player.chips}</div>
        `;

        // Bet badge
        if (player.bet > 0) {
            const betBadge = document.createElement('div');
            betBadge.className = 'player-bet-badge';
            betBadge.innerText = player.bet;
            avatarWrap.appendChild(betBadge);
        }

        // Player's hole cards (only if me or showdown)
        const cardsDiv = document.createElement('div');
        cardsDiv.className = 'player-cards';
        if ((player.id === currentPlayerId || state.phase === 'showdown') && player.hand && player.hand.length) {
            player.hand.forEach(card => {
                if (card === null) {
                    const placeholder = document.createElement('div');
                    placeholder.className = 'card small face-down';
                    cardsDiv.appendChild(placeholder);
                } else {
                    cardsDiv.appendChild(renderCard(card, false, false));
                }
            });
        } else if (player.handCount > 0 && !player.folded) {
            for (let i = 0; i < player.handCount; i++) {
                const backCard = document.createElement('div');
                backCard.className = 'card small face-down';
                cardsDiv.appendChild(backCard);
            }
        }

        seat.appendChild(avatarWrap);
        seat.appendChild(infoDiv);
        if (cardsDiv.children.length) seat.appendChild(cardsDiv);
        ring.appendChild(seat);
    });
}

function updateActionButtons(state, me) {
    if (!me) return;
    const toCall = state.currentBet - me.bet;
    const canCheck = (toCall === 0);
    const checkBtn = document.getElementById('checkBtn');
    const callBtn = document.getElementById('callBtn');
    checkBtn.style.display = canCheck ? 'inline-block' : 'none';
    callBtn.style.display = !canCheck ? 'inline-block' : 'none';
    if (!canCheck) {
        document.getElementById('actionCallAmount').innerText = `To call: ${toCall}`;
    } else {
        document.getElementById('actionCallAmount').innerText = '';
    }
    document.getElementById('actionCurrentBet').innerText = `Current bet: ${state.currentBet}`;

    // Raise slider config
    const minRaiseTotal = state.currentBet + state.minRaise;
    const maxRaise = me.chips;
    const slider = document.getElementById('raiseSlider');
    slider.min = Math.min(minRaiseTotal - me.bet, maxRaise);
    slider.max = maxRaise;
    slider.value = Math.min(slider.min, maxRaise);
    updateRaiseLabel(slider.value);
}

function renderShowdown(roundResult) {
    const container = document.getElementById('showdownResults');
    const allHandsContainer = document.getElementById('showdownAllHands');
    container.innerHTML = '';
    allHandsContainer.innerHTML = '';
    if (!roundResult.payouts) return;
    roundResult.payouts.forEach(payout => {
        const row = document.createElement('div');
        row.className = 'winner-row';
        row.innerHTML = `
            <div class="w-avatar">${payout.player.avatar}</div>
            <div class="w-info">
                <div class="w-name">${payout.player.name}</div>
                <div class="w-hand">${payout.handName || ''}</div>
            </div>
            <div class="w-amount">+${payout.amount}</div>
        `;
        container.appendChild(row);
    });
    if (roundResult.allResults) {
        roundResult.allResults.forEach(res => {
            const handRow = document.createElement('div');
            handRow.className = 'hand-row';
            handRow.innerHTML = `
                <div class="h-avatar">${res.player.avatar}</div>
                <div class="h-name">${res.player.name}</div>
                <div class="h-hand">${res.handName || 'High Card'}</div>
                <div class="h-cards"></div>
            `;
            if (res.bestCards) {
                const cardsDiv = handRow.querySelector('.h-cards');
                res.bestCards.slice(0, 2).forEach(card => {
                    cardsDiv.appendChild(renderCard(card, false, true));
                });
            }
            allHandsContainer.appendChild(handRow);
        });
    }
}

// function renderHistory(history) {
//     const list = document.getElementById('historyList');
//     list.innerHTML = '';
//     if (!history) return;
//     history.slice().reverse().forEach(round => {
//         const div = document.createElement('div');
//         div.className = 'history-item';
//         const winnerNames = round.payouts.map(p => p.player.name).join(', ');
//         div.innerHTML = `
//             <span class="history-round">#${round.round}</span>
//             <span class="history-winner">🏆 ${winnerNames}</span>
//             <span class="history-pot">💰 ${round.pot}</span>
//         `;
//         list.appendChild(div);
//     });
// }

function renderStats(state) {
  const container = document.getElementById('statsContent');
  if (!container) return;
  container.innerHTML = '';

  // ---- Player stats section ----
  const playerSection = document.createElement('div');
  playerSection.innerHTML = '<h4 style="margin:0 0 10px 0; color:var(--gold);">Players</h4>';
  state.players.forEach(player => {
    const buyInLine = (player.buyInCount > 0)
      ? `<div class="stat-item"><span class="stat-key">BUY‑INS</span><span class="stat-val gold">${player.buyInCount}×</span></div>
         <div class="stat-item"><span class="stat-key">TOTAL IN</span><span class="stat-val">${player.totalBoughtIn || player.chips}</span></div>`
      : '';

    const card = document.createElement('div');
    card.className = 'stat-card';
    card.innerHTML = `
      <div class="stat-player-header">
        <span class="stat-avatar">${player.avatar}</span>
        <span class="stat-name">${player.name}</span>
        <span class="stat-chips">${player.chips} chips</span>
      </div>
      <div class="stat-grid">
        <div class="stat-item"><span class="stat-key">PLAYED</span><span class="stat-val">${player.handsPlayed || 0}</span></div>
        <div class="stat-item"><span class="stat-key">WINS</span><span class="stat-val green">${player.wins || 0}</span></div>
        <div class="stat-item"><span class="stat-key">LOSSES</span><span class="stat-val red">${player.losses || 0}</span></div>
        <div class="stat-item"><span class="stat-key">BIGGEST WIN</span><span class="stat-val gold">${player.biggestWin || 0}</span></div>
        <div class="stat-item"><span class="stat-key">BIGGEST LOSS</span><span class="stat-val red">${player.biggestLoss || 0}</span></div>
        <div class="stat-item"><span class="stat-key">NET</span><span class="stat-val ${(player.totalWon - player.totalLost) >= 0 ? 'green' : 'red'}">${(player.totalWon - player.totalLost)}</span></div>
        ${buyInLine}
      </div>
    `;
    playerSection.appendChild(card);
  });
  container.appendChild(playerSection);

  // ---- Game event log section ----
  const eventSection = document.createElement('div');
  eventSection.style.marginTop = '20px';
  eventSection.innerHTML = '<h4 style="margin:0 0 10px 0; color:var(--gold);">Game Log</h4>';
  const eventList = document.createElement('div');
  eventList.style.maxHeight = '320px';
  eventList.style.overflowY = 'auto';
  eventList.style.fontSize = '0.75rem';

  // Safety: ensure eventLog exists
  const eventLog = state.eventLog || [];
  if (eventLog.length) {
    eventLog.forEach(ev => {
      const evDiv = document.createElement('div');
      evDiv.style.cssText = 'padding:6px 8px; border-bottom:1px solid var(--panel-border); display:flex; align-items:center; gap:8px;';
      if (ev.type === 'win') {
        evDiv.innerHTML = `
          <span style="color:var(--gold-light);">🏆 R${ev.round}</span>
          <span style="flex:1;">${ev.winnerName} won <b>${ev.amount}</b> chips</span>
          <span style="color:var(--text-dim);">${ev.handName || 'High Card'}</span>
        `;
      } else if (ev.type === 'buyin') {
        evDiv.innerHTML = `
          <span style="color:var(--gold);">💰 Buy‑in</span>
          <span style="flex:1;">${ev.playerName} bought <b>${ev.amount}</b> chips</span>
          <span style="color:var(--text-dim);">#${ev.buyInCount || ''}</span>
        `;
      } else if (ev.type === 'action') {
        const actionColors = { fold: '#e74c3c', call: '#3498db', check: '#2ecc71', raise: '#f39c12', allin: '#9b59b6' };
        const color = actionColors[ev.action] || 'var(--text)';
        const actionLabel = ev.action === 'raise' ? `raises to ${ev.amount}` :
                            ev.action === 'call'  ? `calls ${ev.amount}` :
                            ev.action === 'allin' ? `goes ALL IN` : ev.action;
        evDiv.innerHTML = `
          <span style="color:var(--text-dim);">R${ev.round}</span>
          <span style="flex:1;">${ev.playerName} <span style="color:${color}; font-weight:600;">${actionLabel}</span></span>
        `;
      }
      eventList.appendChild(evDiv);
    });
  } else {
    eventList.innerHTML = '<div style="color:var(--text-dim); padding:10px;">No events yet</div>';
  }
  eventSection.appendChild(eventList);
  container.appendChild(eventSection);
}

// ==================== FALLING CARDS LOBBY ====================
function startCardRain() {
    const container = document.getElementById('cardRain');
    if (!container) return;
    const suits = ['♠', '♥', '♦', '♣'];
    setInterval(() => {
        const card = document.createElement('div');
        card.className = 'falling-card';
        card.innerText = suits[Math.floor(Math.random() * suits.length)];
        card.style.left = Math.random() * 100 + '%';
        card.style.fontSize = (Math.random() * 1.5 + 1) + 'rem';
        card.style.animationDuration = Math.random() * 5 + 5 + 's';
        card.style.animationDelay = '0s';
        container.appendChild(card);
        setTimeout(() => card.remove(), 10000);
    }, 400);
}

// ==================== SOCKET EVENT HANDLERS ====================
function initSocket() {
    socket = io();

    socket.on('buyInSuccess', ({ newChips }) => {
        showToast(`Buy-in successful! You now have ${newChips} chips`, 'success');
    });

    socket.on('joined', ({ roomId, playerId }) => {
        currentRoomId = roomId;
        currentPlayerId = playerId;
        showToast(`Joined room ${roomId}`, 'success');
        document.getElementById('lobby').classList.remove('active');
        document.getElementById('game').classList.add('active');
    });

    socket.on('gameState', (state) => {
        updateUI(state);
    });

    socket.on('error', ({ msg }) => {
        showToast(msg, 'error');
    });
}

// ==================== INITIALIZATION ====================
document.addEventListener('DOMContentLoaded', () => {
    initSocket();
    startCardRain();
    buildAvatarPicker('#createAvatarPicker', (emoji) => selectedAvatar = emoji);
    buildAvatarPicker('#joinAvatarPicker', (emoji) => selectedAvatar = emoji);
    buildAvatarPicker('#profileAvatarPicker', (emoji) => selectedAvatar = emoji);
    document.getElementById('profileName').value = '';
});