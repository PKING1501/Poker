// ============================================================
// POKER ENGINE — Cryptographically fair Texas Hold'em
// ============================================================
const crypto = require('crypto');

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['2','3','4','5','6','7','8','9','10','J','Q','K','A'];
const RANK_VALUES = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'10':10,'J':11,'Q':12,'K':13,'A':14 };

function createDeck() {
  const deck = [];
  for (const suit of SUITS)
    for (const rank of RANKS)
      deck.push({ rank, suit, value: RANK_VALUES[rank] });
  return deck;
}

function shuffleDeck(deck) {
  const d = [...deck];
  for (let i = d.length - 1; i > 0; i--) {
    const randomBytes = crypto.randomBytes(4);
    const randomValue = randomBytes.readUInt32BE(0);
    const j = randomValue % (i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

// ========== HAND EVALUATOR (unchanged, keep as in original) ==========
function getBestHand(cards) {
  const combos = combinations(cards, 5);
  let best = null;
  for (const combo of combos) {
    const score = evaluateFiveCard(combo);
    if (!best || compareScore(score, best.score) > 0) best = { score, cards: combo };
  }
  return best;
}
function combinations(arr, k) {
  if (k === 0) return [[]];
  if (arr.length < k) return [];
  const [first, ...rest] = arr;
  const withFirst = combinations(rest, k - 1).map(c => [first, ...c]);
  const withoutFirst = combinations(rest, k);
  return [...withFirst, ...withoutFirst];
}
function evaluateFiveCard(cards) {
  const sorted = [...cards].sort((a, b) => b.value - a.value);
  const values = sorted.map(c => c.value);
  const suits = sorted.map(c => c.suit);
  const isFlush = suits.every(s => s === suits[0]);
  const isStraight = checkStraight(values);
  const counts = countValues(values);
  const countVals = Object.values(counts).sort((a, b) => b - a);
  const ranksByCount = getRanksByCount(counts);
  if (isFlush && isStraight) {
    const highVal = straightHighCard(values);
    if (highVal === 14) return { rank: 9, tiebreakers: [14], name: 'Royal Flush' };
    return { rank: 8, tiebreakers: [highVal], name: 'Straight Flush' };
  }
  if (countVals[0] === 4) return { rank: 7, tiebreakers: [...ranksByCount[4], ...ranksByCount[1]], name: 'Four of a Kind' };
  if (countVals[0] === 3 && countVals[1] === 2) return { rank: 6, tiebreakers: [...ranksByCount[3], ...ranksByCount[2]], name: 'Full House' };
  if (isFlush) return { rank: 5, tiebreakers: values, name: 'Flush' };
  if (isStraight) return { rank: 4, tiebreakers: [straightHighCard(values)], name: 'Straight' };
  if (countVals[0] === 3) return { rank: 3, tiebreakers: [...ranksByCount[3], ...ranksByCount[1]], name: 'Three of a Kind' };
  if (countVals[0] === 2 && countVals[1] === 2) return { rank: 2, tiebreakers: [...ranksByCount[2].slice(0,2), ...ranksByCount[1]], name: 'Two Pair' };
  if (countVals[0] === 2) return { rank: 1, tiebreakers: [...ranksByCount[2], ...ranksByCount[1]], name: 'One Pair' };
  return { rank: 0, tiebreakers: values, name: 'High Card' };
}
function countValues(values) {
  const counts = {};
  for (const v of values) counts[v] = (counts[v] || 0) + 1;
  return counts;
}
function getRanksByCount(counts) {
  const byCount = {};
  for (const [val, cnt] of Object.entries(counts)) {
    if (!byCount[cnt]) byCount[cnt] = [];
    byCount[cnt].push(Number(val));
  }
  for (const cnt of Object.keys(byCount)) byCount[cnt].sort((a, b) => b - a);
  return byCount;
}
function checkStraight(sortedValues) {
  const unique = [...new Set(sortedValues)];
  if (unique.length < 5) return false;
  const top5 = unique.slice(0, 5);
  if (top5[0] - top5[4] === 4) return true;
  if (unique[0] === 14) {
    const low = unique.slice(1, 5);
    if (low.length === 4 && low[0] === 5 && low[3] === 2) return true;
  }
  return false;
}
function straightHighCard(sortedValues) {
  const unique = [...new Set(sortedValues)];
  if (unique[0] === 14 && unique.slice(1,5).join(',') === '5,4,3,2') return 5;
  return unique[0];
}
function compareScore(a, b) {
  if (a.rank !== b.rank) return a.rank - b.rank;
  for (let i = 0; i < Math.max(a.tiebreakers.length, b.tiebreakers.length); i++) {
    const diff = (a.tiebreakers[i] || 0) - (b.tiebreakers[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

// ========== GAME STATE MACHINE ==========
class PokerGame {
  constructor(roomId) {
    this.roomId = roomId;
    this.players = [];
    this.deck = [];
    this.communityCards = [];
    this.pot = 0;
    this.currentBet = 0;
    this.smallBlind = 10;
    this.bigBlind = 20;
    this.dealerIndex = -1;
    this.currentPlayerId = null;
    this.phase = 'waiting';
    this.roundNumber = 0;
    this.history = [];
    this.lastAction = null;
    this.minRaise = 20;
    this.roundStarterId = null;    // player index that started current betting round
    this.lastRaisePlayerId = null;
    this.eventLog = [];   // array of strings or objects
  }

  addPlayer(id, name, avatar, chips = 1000) {
    if (this.players.find(p => p.id === id)) return false;
    if (this.players.length >= 9) return false;
    this.players.push({
      id, name, avatar, chips,
      hand: [], bet: 0, totalBet: 0,
      folded: false, allIn: false,
      sitting: true,
      wins: 0, losses: 0, handsPlayed: 0,
      biggestWin: 0, biggestLoss: 0,
      totalWon: 0, totalLost: 0,
      buyInCount: 0,          // ← ADD THIS
      totalBoughtIn: chips    // ← ADD THIS (tracks total chips ever bought)
    });
    return true;
  }

  removePlayer(id) {
    this.players = this.players.filter(p => p.id !== id);
  }

  getPlayer(id) {
    return this.players.find(p => p.id === id);
  }

  canStart() {
    const active = this.players.filter(p => p.sitting && p.chips > 0);
    return active.length >= 2 && this.phase === 'waiting';
  }

  // Buy in additional chips (only allowed when not in a hand)
  buyIn(playerId, amount) {
    const player = this.getPlayer(playerId);
    if (!player) return { ok: false, msg: 'Player not found' };
    if (this.phase !== 'waiting') return { ok: false, msg: 'Cannot buy in mid-hand' };
    if (amount < this.bigBlind) return { ok: false, msg: `Minimum buy-in is ${this.bigBlind}` };
    const maxBuyIn = 10000;
    if (player.chips + amount > maxBuyIn) return { ok: false, msg: `Cannot exceed ${maxBuyIn} chips` };
    player.chips += amount;
    player.buyInCount++;           // ← ADD
    player.totalBoughtIn += amount; // ← ADD
    this.eventLog.unshift({
      type: 'buyin',
      playerName: player.name,
      amount: amount,
      buyInCount: player.buyInCount,  // ← ADD (put this after the increment)
      timestamp: Date.now()
    });
    // Keep only last 100 events
    if (this.eventLog.length > 100) this.eventLog.pop();
    return { ok: true, newChips: player.chips };
  }

  isBettingRoundComplete() {
    const active = this.activePlayers().filter(p => !p.allIn && !p.folded);
    if (active.length === 0) return true;

    // All bets must be equal
    const allBetsEqual = active.every(p => p.bet === this.currentBet);
    if (!allBetsEqual) return false;

    // If there was a raise, we need to have completed a full cycle after it
    if (this.lastRaisePlayerId) {
      const raisePlayer = active.find(p => p.id === this.lastRaisePlayerId);
      if (!raisePlayer) {
        // Raiser folded – treat as no pending raise
        this.lastRaisePlayerId = null;
      } else {
        const raiseIndex = active.findIndex(p => p.id === this.lastRaisePlayerId);
        const nextAfterRaise = (raiseIndex + 1) % active.length;
        const currentIndex = active.findIndex(p => p.id === this.currentPlayerId);
        const completed = (currentIndex === nextAfterRaise);
        if (completed) this.lastRaisePlayerId = null;
        return completed;
      }
    }

    // No pending raise: complete when we return to the round starter
    const starterIndex = active.findIndex(p => p.id === this.roundStarterId);
    const currentIndex = active.findIndex(p => p.id === this.currentPlayerId);
    return currentIndex === starterIndex;
  }

  startRound() {
    const active = this.players.filter(p => p.sitting && p.chips > 0);
    if (active.length < 2) return false;

    this.roundNumber++;
    this.deck = shuffleDeck(createDeck());
    this.communityCards = [];
    this.pot = 0;
    this.currentBet = 0;
    this.minRaise = this.bigBlind;
    this.lastAction = null;

    for (const p of this.players) {
      p.hand = [];
      p.bet = 0;
      p.totalBet = 0;
      p.folded = false;
      p.allIn = false;
    }

    // Set initial dealer if first round (no previous round)
    if (this.dealerIndex === -1) {
      const sittingIndices = this.players.map((p, idx) => p.sitting ? idx : -1).filter(i => i !== -1);
      if (sittingIndices.length) this.dealerIndex = sittingIndices[0];
    }

    const activeList = this.activePlayers();
    if (activeList.length < 2) return false;

    // Find dealer position in the active list
    let dealerPos = activeList.findIndex(p => p.id === this.players[this.dealerIndex]?.id);
    if (dealerPos === -1) dealerPos = 0;

    const sbPos = (dealerPos + 1) % activeList.length;
    const bbPos = (sbPos + 1) % activeList.length;

    this.postBlind(sbPos, this.smallBlind);
    this.postBlind(bbPos, this.bigBlind);
    this.currentBet = this.bigBlind;
    this.minRaise = this.bigBlind;

    // Deal hole cards
    for (let i = 0; i < 2; i++) {
      for (const p of active) p.hand.push(this.deck.pop());
    }

    this.phase = 'preflop';
    // First to act is after BB
    const firstToActPos = (bbPos + 1) % activeList.length;
    this.currentPlayerId = activeList[firstToActPos].id;
    this.roundStarterId = this.currentPlayerId;
    this.lastRaisePlayerId = null;
    return true;
  }

  postBlind(playerIndex, amount) {
    const active = this.activePlayers();
    if (playerIndex >= active.length) return;
    const target = active[playerIndex];
    if (!target) return;
    const actual = Math.min(amount, target.chips);
    target.chips -= actual;
    target.bet = actual;
    target.totalBet = actual;
    this.pot += actual;
    if (target.chips === 0) target.allIn = true;
  }

  activePlayers() {
    return this.players.filter(p => p.sitting && !p.folded && (p.chips > 0 || p.allIn));
  }

  nextActiveIndex(currentActiveIndex) {
    const active = this.activePlayers();
    if (active.length === 0) return 0;
    return (currentActiveIndex + 1) % active.length;
  }

  getCurrentPlayer() {
    const active = this.activePlayers().filter(p => !p.allIn);
    if (active.length === 0) return null;
    return active.find(p => p.id === this.currentPlayerId);
  }

  playerAction(playerId, action, amount = 0) {
    const player = this.getPlayer(playerId);
    if (!player) return { ok: false, msg: 'Player not found' };

    const current = this.getCurrentPlayer();
    if (!current || current.id !== playerId) return { ok: false, msg: 'Not your turn' };

    let result = { ok: true };

    switch (action) {
      case 'fold':
        player.folded = true;
        this.lastAction = `${player.name} folded`;
        this.eventLog.unshift({
          type: 'action',
          round: this.roundNumber,
          playerName: player.name,
          action: 'fold',
          timestamp: Date.now()
        });
        break;

      case 'check':
        if (player.bet < this.currentBet)
          return { ok: false, msg: 'Cannot check, must call or raise' };
        this.lastAction = `${player.name} checked`;
        this.eventLog.unshift({
          type: 'action',
          round: this.roundNumber,
          playerName: player.name,
          action: 'check',
          timestamp: Date.now()
        });
        break;

      case 'call': {
        const toCall = Math.min(this.currentBet - player.bet, player.chips);
        player.chips -= toCall;
        player.bet += toCall;
        player.totalBet += toCall;
        this.pot += toCall;
        if (player.chips === 0) player.allIn = true;
        this.lastAction = `${player.name} called ${toCall}`;
        this.eventLog.unshift({
          type: 'action',
          round: this.roundNumber,
          playerName: player.name,
          action: 'call',
          amount: toCall,
          timestamp: Date.now()
        });
        break;
      }

      case 'raise': {
        const minRaiseTotal = this.currentBet + this.minRaise;
        const raiseTotal = Math.max(amount, minRaiseTotal);
        const toAdd = Math.min(raiseTotal - player.bet, player.chips);
        if (toAdd <= 0) return { ok: false, msg: 'Invalid raise' };

        this.minRaise = toAdd - (this.currentBet - player.bet);
        player.chips -= toAdd;
        player.bet += toAdd;
        player.totalBet += toAdd;
        this.pot += toAdd;
        this.currentBet = player.bet;

        if (player.chips === 0) player.allIn = true;
        this.lastAction = `${player.name} raised to ${player.bet}`;
        this.lastRaisePlayerId = player.id;
        result.resetBettingRound = true;

        this.eventLog.unshift({
          type: 'action',
          round: this.roundNumber,
          playerName: player.name,
          action: 'raise',
          amount: player.bet,
          timestamp: Date.now()
        });
        break;
      }

      case 'allin': {
        const allInAmount = player.chips;
        player.bet += allInAmount;
        player.totalBet += allInAmount;
        this.pot += allInAmount;
        player.chips = 0;
        player.allIn = true;

        if (player.bet > this.currentBet) {
          this.currentBet = player.bet;
          this.lastRaisePlayerId = player.id;
          result.resetBettingRound = true;
        }
        this.lastAction = `${player.name} went all-in for ${allInAmount}`;
        this.eventLog.unshift({
          type: 'action',
          round: this.roundNumber,
          playerName: player.name,
          action: 'allin',
          amount: allInAmount,
          timestamp: Date.now()
        });
        break;
      }

      default:
        return { ok: false, msg: 'Unknown action' };
    }

    // Trim log to last 100 events
    if (this.eventLog.length > 100) this.eventLog.length = 100;

    // Advance turn after any action
    this.advanceTurn(result.resetBettingRound);
    return result;
  }

  allBetsEqual() {
    const active = this.activePlayers().filter(p => !p.allIn && !p.folded);
    if (active.length === 0) return true;
    return active.every(p => p.bet === this.currentBet);
  }

  advanceTurn(resetRound = false) {
    const active = this.activePlayers().filter(p => !p.allIn);
    const nonFolded = this.players.filter(p => p.sitting && !p.folded);

    if (nonFolded.length === 1) {
      this.endRound([{ player: nonFolded[0], amount: this.pot }]);
      return;
    }

    if (active.filter(p => !p.folded).length <= 1) {
      this.runItOut();
      return;
    }

    // Find current player position in active list
    let currentIdx = active.findIndex(p => p.id === this.currentPlayerId);
    if (currentIdx === -1) currentIdx = 0;
    const nextIdx = (currentIdx + 1) % active.length;
    const nextPlayerId = active[nextIdx].id;

    // If the next player is the last raiser AND all bets are equal, the round is complete
    if (this.lastRaisePlayerId && nextPlayerId === this.lastRaisePlayerId && this.allBetsEqual()) {
      this.nextPhase();
      return;
    }

    // Move to next player
    this.currentPlayerId = nextPlayerId;

    // Check if betting round is complete after moving
    if (this.isBettingRoundComplete()) {
      this.nextPhase();
    }
  }

  checkBettingComplete(reset = false) {
    if (reset) return false;
    const active = this.activePlayers().filter(p => !p.allIn && !p.folded);
    if (active.length === 0) return true;
    return active.every(p => p.bet === this.currentBet);
  }

  nextPhase() {
    // Reset bets for new street
    for (const p of this.players) p.bet = 0;
    this.currentBet = 0;
    this.minRaise = this.bigBlind;

    switch (this.phase) {
      case 'preflop':
        this.communityCards.push(this.deck.pop(), this.deck.pop(), this.deck.pop());
        this.phase = 'flop';
        break;
      case 'flop':
        this.communityCards.push(this.deck.pop());
        this.phase = 'turn';
        break;
      case 'turn':
        this.communityCards.push(this.deck.pop());
        this.phase = 'river';
        break;
      case 'river':
        this.phase = 'showdown';
        this.resolveShowdown();
        return;
    }

    // Find first active player to act on new street (clockwise from dealer)
    const active = this.activePlayers().filter(p => !p.allIn);
    if (active.length === 0) return;

    // Get dealer player object
    const dealerPlayer = this.players[this.dealerIndex];
    if (!dealerPlayer) {
      this.currentPlayerId = active[0].id;
      this.roundStarterId = this.currentPlayerId;
      return;
    }

    // Find dealer position in active list
    let dealerPos = active.findIndex(p => p.id === dealerPlayer.id);
    if (dealerPos === -1) dealerPos = 0;
    // First to act is next after dealer
    const firstPos = (dealerPos + 1) % active.length;
    this.currentPlayerId = active[firstPos].id;
    this.roundStarterId = this.currentPlayerId;
    this.lastRaisePlayerId = null;
  }

  runItOut() {
    while (this.communityCards.length < 5) this.communityCards.push(this.deck.pop());
    this.phase = 'showdown';
    this.resolveShowdown();
  }

  resolveShowdown() {
    const contestants = this.players.filter(p => p.sitting && !p.folded);
    const results = [];
    for (const p of contestants) {
      const best = getBestHand([...p.hand, ...this.communityCards]);
      results.push({ player: p, score: best.score, bestCards: best.cards, handName: best.score.name });
    }
    results.sort((a, b) => compareScore(b.score, a.score));

    const winnerScore = results[0].score;
    const winners = results.filter(r => compareScore(r.score, winnerScore) === 0);
    const share = Math.floor(this.pot / winners.length);
    const remainder = this.pot - share * winners.length;

    const payouts = winners.map((w, i) => ({
      player: w.player,
      amount: share + (i === 0 ? remainder : 0),
      handName: w.handName,
      bestCards: w.bestCards
    }));

    this.endRound(payouts, results);
  }

  endRound(payouts, allResults = []) {
    this.phase = 'showdown';
    const roundResult = { round: this.roundNumber, payouts, allResults, pot: this.pot };

    for (const p of this.players) {
      if (!p.sitting) continue;
      const payout = payouts.find(pay => pay.player.id === p.id);
      if (payout) {
        p.chips += payout.amount;
        p.wins++;
        p.totalWon += payout.amount;
        if (payout.amount > p.biggestWin) p.biggestWin = payout.amount;
      } else if (!p.folded || p.totalBet > 0) {
        const loss = p.totalBet;
        if (loss > p.biggestLoss) p.biggestLoss = loss;
        p.totalLost += loss;
        p.losses++;
      }
      if (p.totalBet > 0) p.handsPlayed++;
    }

    this.history.push(roundResult);
    if (this.history.length > 10) this.history.shift();
    for (const payout of payouts) {
      this.eventLog.unshift({
        type: 'win',
        round: this.roundNumber,
        winnerName: payout.player.name,
        amount: payout.amount,
        handName: payout.handName,
        timestamp: Date.now()
      });
    }
    // Trim eventLog
    if (this.eventLog.length > 100) this.eventLog.pop();
    return roundResult;
  }

  nextRound() {
    if (this.phase !== 'showdown') return false;
    this.phase = 'waiting';
    
    // Rotate dealer to next sitting player for the next round
    const sittingPlayers = this.players.map((p, idx) => p.sitting ? idx : -1).filter(i => i !== -1);
    if (sittingPlayers.length > 0) {
      const currentDealerPos = sittingPlayers.indexOf(this.dealerIndex);
      const nextDealerPos = (currentDealerPos + 1) % sittingPlayers.length;
      this.dealerIndex = sittingPlayers[nextDealerPos];
    }
    
    // Reset hand-specific state
    for (const p of this.players) {
      p.hand = [];
      p.bet = 0;
      p.totalBet = 0;
      p.folded = false;
      p.allIn = false;
    }
    this.communityCards = [];
    this.pot = 0;
    this.currentBet = 0;
    this.lastAction = null;
    return true;
  }

  getPublicState(requestingPlayerId = null) {
    return {
      roomId: this.roomId,
      phase: this.phase,
      pot: this.pot,
      communityCards: this.communityCards,
      currentBet: this.currentBet,
      minRaise: this.minRaise,
      dealerIndex: this.dealerIndex,
      currentPlayer: this.getCurrentPlayer()?.id || null,
      lastAction: this.lastAction,
      roundNumber: this.roundNumber,
      smallBlind: this.smallBlind,
      bigBlind: this.bigBlind,
      // ← DELETE the two misplaced lines that were here
      eventLog: this.eventLog.slice(0, 50),
      players: this.players.map(p => ({
        id: p.id, name: p.name, avatar: p.avatar, chips: p.chips, bet: p.bet,
        folded: p.folded, allIn: p.allIn, sitting: p.sitting, handCount: p.hand.length,
        hand: (p.id === requestingPlayerId || this.phase === 'showdown') ? p.hand : p.hand.map(() => null),
        wins: p.wins, losses: p.losses, handsPlayed: p.handsPlayed,
        biggestWin: p.biggestWin, biggestLoss: p.biggestLoss,
        totalWon: p.totalWon, totalLost: p.totalLost,
        buyInCount: p.buyInCount || 0,       // ← CORRECT position
        totalBoughtIn: p.totalBoughtIn || p.chips  // ← CORRECT (p.chips not bare chips)
      })),
      history: this.history.slice(-10),
      canStart: this.canStart()
    };
  }
}

module.exports = { PokerGame, getBestHand, shuffleDeck };