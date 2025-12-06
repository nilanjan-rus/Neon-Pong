/* NEON PONG ULTIMATE v9.0 - REAL Global Multiplayer with Supabase Matchmaking */

// ==================== CONFIGURATION ====================
const CONFIG = {
    canvas: { width: 700, height: 400 },
    paddle: { width: 12, height: 80, speed: 7 },
    ball: { radius: 8, baseSpeed: 5, maxSpeed: 15 },
    powerups: { spawnInterval: 8000, duration: 5000 },
    ai: {
        easy: { speed: 2.0, reaction: 0.08, error: 140, delay: 220 },
        medium: { speed: 2.8, reaction: 0.15, error: 100, delay: 160 },
        hard: { speed: 4.5, reaction: 0.4, error: 50, delay: 80 },
        insane: { speed: 6.5, reaction: 0.85, error: 15, delay: 30 }
    },
    bytezApiKey: '202ee886079ab8fbc11990bad181a0e3',
    supabaseUrl: 'https://kxndistludubzkjrbqqc.supabase.co',
    supabaseKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt4bmRpc3RsdWR1YnpranJicXFjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQ2MDIwNTgsImV4cCI6MjA4MDE3ODA1OH0.NzWLLmh26Gp09X-pRqeCiUrxwHeYaHJpwZWoPYkmt80',
    syncRate: 1000 / 60 // 60 FPS sync
};

// ==================== GAME STATE ====================
const state = {
    mode: 'ai',
    difficulty: 'easy',
    winScore: 7,
    powerupsEnabled: true,
    player1: { name: 'PLAYER 1', color: '#00f0ff', type: 'classic' },
    player2: { name: 'PLAYER 2', color: '#ff00ff', type: 'classic' },
    settings: {
        sfx: true, sfxVolume: 0.5,
        bgm: true, bgmVolume: 0.3,
        particles: true, shake: true, commentary: true
    },
    isOnline: false, isHost: false,
    myPeerId: null
};

let game = {
    canvas: null, ctx: null,
    running: false, paused: false,
    paddle1: null, paddle2: null,
    ball: null, balls: [],
    powerups: [], particles: [], trails: [],
    stats: { rally: 0, bestRally: 0, totalHits: 0, startTime: 0 },
    animationId: null, timerInterval: null, powerupInterval: null
};

const keys = { w: false, s: false, ArrowUp: false, ArrowDown: false };

// ==================== SUPABASE CLIENT ====================
let supabase = null;
try {
    if (window.supabase) {
        supabase = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey);
        console.log('Supabase connected!');
    }
} catch(e) { 
    console.log('Supabase not available:', e);
}

// ==================== PEERJS FOR WEBRTC ====================
let peer = null;
let conn = null;
let roomCode = '';
let isHost = false;
let hostReady = false;
let guestReady = false;
let countdownInterval = null;
let searchInterval = null;
let matchmakingSubscription = null;

// ==================== LEADERBOARD ====================
const Leaderboard = {
    async load(filter = 'all') {
        const list = document.getElementById('leaderboardList');
        if (!list) return;
        list.innerHTML = '<div class="loading">Loading...</div>';
        
        let entries = [];
        if (supabase) {
            try {
                let query = supabase.from('leaderboard').select('*')
                    .order('score', { ascending: false })
                    .order('time_seconds', { ascending: true })
                    .limit(50);
                
                if (filter === 'today') {
                    query = query.gte('created_at', new Date().toISOString().split('T')[0]);
                } else if (filter === 'week') {
                    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
                    query = query.gte('created_at', weekAgo);
                }
                
                const { data } = await query;
                entries = data || [];
            } catch(e) { console.log('Leaderboard load error:', e); }
        }
        
        if (entries.length === 0) {
            entries = JSON.parse(localStorage.getItem('pongLeaderboard') || '[]');
        }
        
        if (entries.length === 0) {
            list.innerHTML = '<div class="loading">No entries yet! Play a game to get on the board.</div>';
            return;
        }
        
        list.innerHTML = entries.slice(0, 20).map((e, i) => {
            const rankClass = i === 0 ? 'gold' : i === 1 ? 'silver' : i === 2 ? 'bronze' : '';
            return `<div class="leaderboard-entry ${rankClass}">
                <span class="lb-rank ${rankClass}">#${i + 1}</span>
                <span class="lb-name">${e.name || 'Unknown'}</span>
                <span class="lb-score">${e.score} pts</span>
                <span class="lb-time">${formatTime(e.time_seconds || 0)}</span>
            </div>`;
        }).join('');
    },
    
    async save(name, score, timeSeconds) {
        const entry = { name, score, time_seconds: timeSeconds, created_at: new Date().toISOString() };
        
        if (supabase) {
            try { 
                await supabase.from('leaderboard').insert([entry]); 
                console.log('Score saved to Supabase!');
            } catch(e) { console.log('Save error:', e); }
        }
        
        const local = JSON.parse(localStorage.getItem('pongLeaderboard') || '[]');
        local.push(entry);
        local.sort((a, b) => b.score - a.score || a.time_seconds - b.time_seconds);
        localStorage.setItem('pongLeaderboard', JSON.stringify(local.slice(0, 100)));
    },
    
    show(filter) {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        event.target.classList.add('active');
        this.load(filter);
    }
};

// ==================== AI COMMENTARY (BYTEZ) ====================
const COMMENTATOR_NAMES = [
    'RONIN', 'BLAZE', 'PHOENIX', 'STRIKER', 'VORTEX', 'CIPHER',
    'NOVA', 'APEX', 'TITAN', 'SHADOW', 'STORM', 'ECLIPSE'
];
let currentCommentatorIndex = 0;

const Commentary = {
    lastMessage: '',
    lastTime: 0,
    
    getCommentatorName() {
        const name = COMMENTATOR_NAMES[currentCommentatorIndex];
        currentCommentatorIndex = (currentCommentatorIndex + 1) % COMMENTATOR_NAMES.length;
        return name;
    },
    
    async show(type, context = '') {
        if (!state.settings.commentary) return;
        if (Date.now() - this.lastTime < 4000) return;
        
        const fallbacks = {
            gameStart: ["Let's GO! 🎮", "Game ON!", "May the best win!", "Here we go!"],
            score: ["GOAL! 💥", "Nice shot!", "What a play!", "Incredible!"],
            rally: ["Amazing rally! 🔥", "Keep it going!", "Intense!", "On fire!"],
            matchPoint: ["MATCH POINT! 😱", "So close!", "The pressure is ON!"],
            victory: ["VICTORY! 🏆", "CHAMPION!", "GG!", "Dominant performance!"]
        };
        
        let message = fallbacks[type]?.[Math.floor(Math.random() * fallbacks[type].length)] || '';
        
        // Try Bytez API for dynamic commentary
        try {
            const prompts = {
                gameStart: 'A Pong game is starting! Give an exciting 5 word max commentary to hype up players.',
                score: `Score update in Pong! ${context} Give a 5 word max excited reaction.`,
                rally: `${context} hit rally in Pong! Give a 5 word max hype comment.`,
                matchPoint: 'Match point in a Pong game! Give a 5 word max tense commentary.',
                victory: `${context} wins the Pong match! Give a 5 word max celebration.`
            };
            
            const response = await fetch('https://api.bytez.com/model/google/gemini-2.5-flash/run', {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json', 
                    'Authorization': `Bearer ${CONFIG.bytezApiKey}` 
                },
                body: JSON.stringify({ 
                    messages: [{ role: 'user', content: prompts[type] || 'React to pong game in 5 words' }] 
                })
            });
            
            const data = await response.json();
            if (data.output) {
                const aiMessage = (typeof data.output === 'string' ? data.output : data.output.content || data.output.text || '').trim();
                if (aiMessage && aiMessage.length < 60) {
                    message = aiMessage;
                }
            }
        } catch(e) { 
            console.log('Bytez API error, using fallback');
        }
        
        if (message && message !== this.lastMessage) {
            this.lastMessage = message;
            this.lastTime = Date.now();
            
            const bubble = document.getElementById('commentaryBubble');
            const text = document.getElementById('commentaryText');
            const nameEl = document.querySelector('.commentary-name');
            if (bubble && text) {
                text.textContent = message;
                // Update commentator name
                if (nameEl) {
                    nameEl.textContent = this.getCommentatorName();
                }
                bubble.classList.add('show');
                setTimeout(() => bubble.classList.remove('show'), 4000);
            }
        }
    }
};

// ==================== AUDIO ====================
const Audio = {
    ctx: null,
    currentBGM: null,
    lobbyTrack: 1,
    gameTrack: 4,
    isInGame: false,
    
    init() {
        if (!this.ctx) {
            try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch(e) {}
        }
    },
    
    playSFX(type) {
        if (!state.settings.sfx || !this.ctx) return;
        try {
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.connect(gain);
            gain.connect(this.ctx.destination);
            
            const sounds = {
                hit: { freq: 440, dur: 0.08, type: 'square' },
                score: { freq: 880, dur: 0.2, type: 'sine' },
                wall: { freq: 220, dur: 0.05, type: 'square' },
                powerup: { freq: 660, dur: 0.15, type: 'sine' },
                countdown: { freq: 550, dur: 0.1, type: 'sine' }
            };
            const s = sounds[type] || sounds.hit;
            
            osc.type = s.type;
            osc.frequency.value = s.freq;
            gain.gain.setValueAtTime(state.settings.sfxVolume * 0.3, this.ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + s.dur);
            osc.start();
            osc.stop(this.ctx.currentTime + s.dur);
        } catch(e) {}
    },
    
    playLobbyMusic() {
        if (!state.settings.bgm) return;
        this.stopAll();
        this.isInGame = false;
        const bgm = document.getElementById(`bgm${this.lobbyTrack}`);
        if (bgm) {
            bgm.volume = state.settings.bgmVolume;
            bgm.play().catch(() => {});
            this.currentBGM = bgm;
        }
    },
    
    playGameMusic() {
        if (!state.settings.bgm) return;
        this.stopAll();
        this.isInGame = true;
        const bgm = document.getElementById(`bgm${this.gameTrack}`);
        if (bgm) {
            bgm.volume = state.settings.bgmVolume;
            bgm.play().catch(() => {});
            this.currentBGM = bgm;
        }
    },
    
    playBGM() {
        // Play appropriate music based on context
        if (this.isInGame) {
            this.playGameMusic();
        } else {
            this.playLobbyMusic();
        }
    },
    
    stopAll() {
        [1,2,3,4,5].forEach(i => {
            const bgm = document.getElementById(`bgm${i}`);
            if (bgm) { bgm.pause(); bgm.currentTime = 0; }
        });
        this.currentBGM = null;
    },
    
    stopBGM() {
        this.stopAll();
    },
    
    selectLobbyTrack(n) {
        this.lobbyTrack = n;
        document.querySelectorAll('.track-btn[data-track="lobby"]').forEach((b, i) => b.classList.toggle('active', i === n - 1));
        if (!this.isInGame && state.settings.bgm) {
            this.playLobbyMusic();
        }
    },
    
    selectGameTrack(n) {
        this.gameTrack = n;
        document.querySelectorAll('.track-btn[data-track="game"]').forEach((b, i) => b.classList.toggle('active', i === n - 4));
        if (this.isInGame && state.settings.bgm) {
            this.playGameMusic();
        }
    },
    
    selectTrack(n) {
        // Legacy support
        if (n <= 3) {
            this.selectLobbyTrack(n);
        } else {
            this.selectGameTrack(n);
        }
    }
};

// ==================== UTILITIES ====================
function formatTime(s) {
    return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

function showToast(msg, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
}

function generateCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array(6).fill().map(() => chars[Math.floor(Math.random() * chars.length)]).join('');
}

function generatePeerId() {
    return 'PONG_' + Math.random().toString(36).substring(2, 15);
}

// ==================== MENU ====================
const Menu = {
    showScreen(id) {
        document.querySelectorAll('.menu-panel, #gameScreen').forEach(p => p.classList.add('hidden'));
        document.getElementById(id)?.classList.remove('hidden');
        
        const title = document.getElementById('mainTitle');
        if (title) title.style.display = (id === 'gameScreen' || id === 'gameOverScreen') ? 'none' : 'block';
        
        if (id === 'leaderboardMenu') Leaderboard.load();
        if (id === 'mobileMenu') {
            const url = document.getElementById('gameUrl');
            if (url) url.textContent = window.location.href;
        }
        if (id === 'multiplayerMenu') {
            this.updateOnlineStats();
        }
    },
    
    async updateOnlineStats() {
        // Get real player count from Supabase matchmaking queue
        let count = 0;
        if (supabase) {
            try {
                const { data } = await supabase.from('matchmaking').select('id', { count: 'exact' });
                count = data?.length || 0;
            } catch(e) {}
        }
        document.getElementById('playersOnline').textContent = count || '--';
        document.getElementById('matchesLive').textContent = Math.floor(count / 2) || '--';
    },
    
    selectMode(mode) {
        state.mode = mode;
        this.showScreen('playerSetupMenu');
        
        document.getElementById('player2Setup').classList.toggle('hidden', mode === 'ai');
        document.getElementById('difficultySection').classList.toggle('hidden', mode !== 'ai');
    },
    
    selectPaddleType(player, type) {
        const container = document.getElementById(`p${player}PaddleTypes`);
        container?.querySelectorAll('.paddle-type-btn').forEach(b => b.classList.toggle('active', b.dataset.type === type));
        state[`player${player}`].type = type;
    },
    
    setDifficulty(diff) {
        state.difficulty = diff;
        document.querySelectorAll('.diff-btn').forEach(b => b.classList.toggle('active', b.dataset.diff === diff));
    },
    
    togglePowerups(enabled) {
        state.powerupsEnabled = enabled;
        document.querySelectorAll('.powerup-toggle-btn').forEach((b, i) => b.classList.toggle('active', i === (enabled ? 0 : 1)));
    },
    
    quitGame() {
        if (confirm('Thanks for playing NEON PONG! Close the game?')) {
            window.close();
            showToast('Thanks for playing!', 'info');
        }
    }
};

// ==================== SETTINGS ====================
const Settings = {
    setWinScore(score) {
        state.winScore = score;
        document.querySelectorAll('.score-btn').forEach(b => b.classList.toggle('active', parseInt(b.textContent) === score));
    }
};

// ==================== REAL MULTIPLAYER WITH SUPABASE MATCHMAKING ====================
const Multiplayer = {
    myMatchmakingId: null,
    myCreatedAt: null,
    pollInterval: null,
    searchStartTime: 0,
    realtimeSubscription: null,
    
    // ========== GLOBAL MATCHMAKING (FIND MATCH) ==========
    async findMatch() {
        Menu.showScreen('matchmakingScreen');
        this.searchStartTime = Date.now();
        
        // Generate unique peer ID
        state.myPeerId = generatePeerId();
        
        // Get player name from input
        const nameInput = document.getElementById('onlinePlayerName');
        state.player1.name = (nameInput?.value?.trim().toUpperCase()) || 'PLAYER_' + Math.random().toString(36).substring(2, 6).toUpperCase();
        
        console.log('Starting matchmaking with peer ID:', state.myPeerId);
        
        // Update search timer
        searchInterval = setInterval(() => {
            const elapsed = Math.floor((Date.now() - this.searchStartTime) / 1000);
            document.getElementById('searchTime').textContent = formatTime(elapsed);
        }, 1000);
        
        // Initialize PeerJS first, then join matchmaking
        try {
            peer = new Peer(state.myPeerId, {
                debug: 2,
                config: {
                    iceServers: [
                        { urls: 'stun:stun.l.google.com:19302' },
                        { urls: 'stun:stun1.l.google.com:19302' },
                        { urls: 'stun:stun2.l.google.com:19302' }
                    ]
                }
            });
            
            peer.on('open', async (id) => {
                console.log('PeerJS ready with ID:', id);
                document.querySelector('.status-dot')?.classList.add('online');
                document.querySelector('.status-text').textContent = 'Searching...';
                showToast('Connected to server', 'success');
                
                // Now add to matchmaking queue
                await this.joinMatchmakingQueue();
            });
            
            peer.on('connection', (connection) => {
                console.log('Incoming connection from:', connection.peer);
                conn = connection;
                isHost = true;
                state.isHost = true;
                
                // Get opponent info from metadata
                if (connection.metadata) {
                    state.player2.name = connection.metadata.name || 'OPPONENT';
                    state.player2.color = connection.metadata.color || '#ff00ff';
                    state.player2.type = connection.metadata.type || 'classic';
                }
                
                this.setupGameConnection();
                this.cleanupMatchmaking();
                this.showOpponentFound(state.player2.name);
            });
            
            peer.on('error', (err) => {
                console.error('Peer error:', err);
                if (err.type === 'peer-unavailable') {
                    showToast('Opponent disconnected, searching...', 'error');
                } else {
                    showToast('Connection error: ' + err.type, 'error');
                }
            });
            
            peer.on('disconnected', () => {
                console.log('Peer disconnected');
                showToast('Disconnected, reconnecting...', 'error');
                peer.reconnect();
            });
            
        } catch(e) {
            showToast('Failed to connect to server', 'error');
            console.error('PeerJS init error:', e);
        }
    },
    
    async joinMatchmakingQueue() {
        if (!supabase) {
            showToast('Database not available, using P2P...', 'info');
            this.simulateMatchmaking();
            return;
        }
        
        try {
            // First, clean up any old entries from this session
            await supabase.from('matchmaking')
                .delete()
                .eq('status', 'waiting')
                .lt('created_at', new Date(Date.now() - 60000).toISOString()); // Remove entries older than 1 min
            
            // Insert into matchmaking queue
            const insertData = {
                peer_id: state.myPeerId,
                name: state.player1.name,
                color: state.player1.color,
                paddle_type: state.player1.type,
                status: 'waiting',
                created_at: new Date().toISOString()
            };
            
            console.log('Inserting into matchmaking:', insertData);
            
            const { data, error } = await supabase
                .from('matchmaking')
                .insert([insertData])
                .select();
            
            if (error) {
                console.error('Matchmaking insert error:', error);
                showToast('Matchmaking error: ' + error.message, 'error');
                this.simulateMatchmaking();
                return;
            }
            
            if (!data || data.length === 0) {
                console.error('No data returned from insert');
                this.simulateMatchmaking();
                return;
            }
            
            this.myMatchmakingId = data[0].id;
            this.myCreatedAt = data[0].created_at;
            console.log('Joined matchmaking queue with ID:', this.myMatchmakingId);
            showToast('Searching for opponents...', 'info');
            
            // Start polling for opponents
            this.startMatchmakingPoll();
            
        } catch(e) {
            console.error('Matchmaking error:', e);
            showToast('Matchmaking failed', 'error');
            this.simulateMatchmaking();
        }
    },
    
    startMatchmakingPoll() {
        console.log('Starting matchmaking poll...');
        
        // Poll every 1.5 seconds
        this.pollInterval = setInterval(async () => {
            if (!supabase || !this.myMatchmakingId) return;
            
            try {
                // Get all waiting players
                const { data: allPlayers, error } = await supabase
                    .from('matchmaking')
                    .select('*')
                    .eq('status', 'waiting')
                    .order('created_at', { ascending: true });
                
                if (error) {
                    console.error('Poll error:', error);
                    return;
                }
                
                // Filter out myself
                const otherPlayers = (allPlayers || []).filter(p => p.peer_id !== state.myPeerId);
                
                // Update queue count (including myself)
                const totalInQueue = (allPlayers || []).length;
                document.getElementById('queueCount').textContent = totalInQueue;
                
                console.log(`Queue: ${totalInQueue} players, ${otherPlayers.length} opponents available`);
                
                if (otherPlayers.length > 0) {
                    // Found opponent(s)!
                    const opponent = otherPlayers[0]; // Get the first (oldest) waiting player
                    
                    // Determine who should initiate connection based on created_at
                    // The NEWER player (later timestamp) connects to the OLDER player
                    const myTime = new Date(this.myCreatedAt).getTime();
                    const opponentTime = new Date(opponent.created_at).getTime();
                    
                    console.log(`My time: ${myTime}, Opponent time: ${opponentTime}`);
                    
                    if (myTime > opponentTime) {
                        // I'm newer, I should connect to the older player
                        console.log('I am newer, connecting to opponent:', opponent.peer_id);
                        
                        // Stop polling
                        clearInterval(this.pollInterval);
                        this.pollInterval = null;
                        
                        // Mark myself as connecting (not the opponent)
                        await supabase.from('matchmaking')
                            .update({ status: 'connecting' })
                            .eq('id', this.myMatchmakingId);
                        
                        // Connect to opponent
                        this.connectToOpponent(opponent);
                    } else {
                        // I'm older, wait for opponent to connect to me
                        console.log('I am older, waiting for connection from:', opponent.peer_id);
                        document.getElementById('matchmakingStatus').textContent = 'Opponent found! Connecting...';
                    }
                }
                
            } catch(e) {
                console.error('Poll error:', e);
            }
        }, 1500);
    },
    
    async connectToOpponent(opponent) {
        console.log('Connecting to opponent:', opponent.peer_id);
        document.getElementById('matchmakingStatus').textContent = 'Connecting to ' + (opponent.name || 'opponent') + '...';
        
        try {
            conn = peer.connect(opponent.peer_id, {
                reliable: true,
                metadata: { 
                    name: state.player1.name, 
                    color: state.player1.color,
                    type: state.player1.type 
                }
            });
            
            conn.on('open', () => {
                console.log('Connected to opponent successfully!');
                isHost = false;
                state.isHost = false;
                state.player2.name = opponent.name || 'OPPONENT';
                state.player2.color = opponent.color || '#ff00ff';
                state.player2.type = opponent.paddle_type || 'classic';
                
                this.setupGameConnection();
                this.cleanupMatchmaking();
                this.showOpponentFound(opponent.name);
            });
            
            conn.on('error', (err) => {
                console.error('Connection to opponent failed:', err);
                showToast('Failed to connect, retrying...', 'error');
                
                // Retry matchmaking
                this.cleanupMatchmaking();
                setTimeout(() => this.findMatch(), 2000);
            });
            
            // Timeout if connection doesn't open in 10 seconds
            setTimeout(() => {
                if (!conn || !conn.open) {
                    console.log('Connection timeout');
                    showToast('Connection timeout, retrying...', 'error');
                    this.cleanupMatchmaking();
                    setTimeout(() => this.findMatch(), 2000);
                }
            }, 10000);
            
        } catch(e) {
            console.error('Connect error:', e);
            showToast('Connection failed', 'error');
        }
    },
    
    async cleanupMatchmaking() {
        // Remove from matchmaking queue
        if (supabase && this.myMatchmakingId) {
            try {
                await supabase.from('matchmaking')
                    .delete()
                    .eq('id', this.myMatchmakingId);
                console.log('Removed from matchmaking queue');
            } catch(e) {
                console.error('Cleanup error:', e);
            }
        }
        
        clearInterval(this.pollInterval);
        this.pollInterval = null;
        this.myMatchmakingId = null;
    },
    
    showOpponentFound(opponentName) {
        clearInterval(searchInterval);
        searchInterval = null;
        
        Menu.showScreen('opponentFoundScreen');
        
        // Set proper player names
        const myName = state.player1.name || 'PLAYER';
        const theirName = opponentName || 'OPPONENT';
        
        // Update opponent found screen
        document.getElementById('yourName').textContent = myName;
        document.getElementById('opponentName').textContent = theirName;
        document.getElementById('opponentRegion').textContent = '🌍 Connected';
        
        // Store opponent name properly
        if (isHost) {
            state.player2.name = theirName;
        } else {
            // As guest, the opponent (host) is player1 for them, but player2 for display purposes
            state.player2.name = theirName;
        }
        
        showToast('Opponent found: ' + theirName, 'success');
        
        // Start countdown
        let count = 5;
        document.getElementById('matchCountdown').textContent = count;
        
        countdownInterval = setInterval(() => {
            count--;
            document.getElementById('matchCountdown').textContent = count;
            Audio.playSFX('countdown');
            
            if (count <= 0) {
                clearInterval(countdownInterval);
                countdownInterval = null;
                this.startOnlineGame();
            }
        }, 1000);
    },
    
    simulateMatchmaking() {
        showToast('Using P2P mode - Create or Join a Room instead', 'info');
        
        let count = 0;
        document.getElementById('queueCount').textContent = '1';
        
        this.pollInterval = setInterval(() => {
            count++;
            document.getElementById('matchmakingStatus').textContent = 
                count % 2 === 0 ? 'Searching for opponents...' : 'Waiting for players...';
            
            if (count > 15) {
                clearInterval(this.pollInterval);
                showToast('No opponents found. Use Create/Join Room!', 'info');
                Menu.showScreen('multiplayerMenu');
            }
        }, 2000);
    },
    
    cancelSearch() {
        console.log('Canceling search...');
        clearInterval(searchInterval);
        clearInterval(this.pollInterval);
        clearInterval(countdownInterval);
        searchInterval = null;
        this.pollInterval = null;
        countdownInterval = null;
        
        this.cleanupMatchmaking();
        
        if (conn) {
            conn.close();
            conn = null;
        }
        if (peer) {
            peer.destroy();
            peer = null;
        }
        
        document.querySelector('.status-dot')?.classList.remove('online');
        document.querySelector('.status-text').textContent = 'Offline';
        
        Menu.showScreen('multiplayerMenu');
    },
    
    // ========== PRIVATE ROOMS ==========
    async createRoom() {
        roomCode = generateCode();
        isHost = true;
        hostReady = false;
        guestReady = false;
        
        Menu.showScreen('privateRoomScreen');
        document.getElementById('roomCode').textContent = roomCode;
        document.getElementById('guestBadge').textContent = 'WAITING FOR PLAYER...';
        document.getElementById('guestBadge').classList.add('waiting');
        document.getElementById('guestDisplayName').textContent = '---';
        document.getElementById('guestReadyDisplay').innerHTML = '<span class="not-ready">NOT READY</span>';
        document.getElementById('hostReadyBtn').classList.remove('active');
        document.getElementById('roomCountdown').classList.add('hidden');
        
        // Initialize PeerJS with room code as ID
        try {
            peer = new Peer('NEONPONG_' + roomCode);
            
            peer.on('open', () => {
                console.log('Room created:', roomCode);
                document.querySelector('.status-dot')?.classList.add('online');
                document.querySelector('.status-text').textContent = 'Online';
                showToast('Room created! Share the code.', 'success');
            });
            
            peer.on('connection', (connection) => {
                console.log('Guest connected!');
                conn = connection;
                this.setupPrivateRoomConnection();
                
                // Update UI
                document.getElementById('guestBadge').textContent = 'GUEST';
                document.getElementById('guestBadge').classList.remove('waiting');
                showToast('Player joined!', 'success');
            });
            
            peer.on('error', (err) => {
                if (err.type === 'unavailable-id') {
                    roomCode = generateCode();
                    document.getElementById('roomCode').textContent = roomCode;
                    peer.destroy();
                    peer = new Peer('NEONPONG_' + roomCode);
                } else {
                    console.error('Peer error:', err);
                }
            });
            
        } catch(e) {
            showToast('Connection failed', 'error');
        }
    },
    
    showJoinRoom() {
        Menu.showScreen('joinRoomScreen');
        document.getElementById('joinCodeInput').value = '';
        document.getElementById('connectingStatus').classList.add('hidden');
    },
    
    async joinRoom() {
        const code = document.getElementById('joinCodeInput').value.toUpperCase().trim();
        if (code.length < 4) {
            showToast('Enter valid room code', 'error');
            return;
        }
        
        roomCode = code;
        isHost = false;
        hostReady = false;
        guestReady = false;
        
        document.getElementById('connectingStatus').classList.remove('hidden');
        
        try {
            peer = new Peer('NEONPONG_GUEST_' + Date.now());
            
            peer.on('open', () => {
                console.log('Connecting to room:', code);
                conn = peer.connect('NEONPONG_' + code, {
                    metadata: {
                        name: 'GUEST',
                        color: state.player2.color,
                        type: state.player2.type
                    }
                });
                
                conn.on('open', () => {
                    console.log('Connected to room!');
                    document.getElementById('connectingStatus').classList.add('hidden');
                    Menu.showScreen('guestLobbyScreen');
                    document.getElementById('guestRoomCode').textContent = code;
                    
                    document.querySelector('.status-dot')?.classList.add('online');
                    document.querySelector('.status-text').textContent = 'Online';
                    
                    this.setupPrivateRoomConnection();
                    
                    // Reset UI
                    document.getElementById('guestReadyBtn').classList.remove('active');
                    document.getElementById('hostReadyDisplay').innerHTML = '<span class="not-ready">NOT READY</span>';
                    document.getElementById('guestRoomCountdown').classList.add('hidden');
                    
                    // Send initial info
                    this.sendData({ 
                        type: 'guestJoined', 
                        name: document.getElementById('guestName')?.value || 'GUEST',
                        color: state.player2.color,
                        paddleType: state.player2.type
                    });
                    
                    showToast('Connected!', 'success');
                });
                
                conn.on('error', () => {
                    showToast('Connection failed', 'error');
                    document.getElementById('connectingStatus').classList.add('hidden');
                });
            });
            
            peer.on('error', (err) => {
                console.error('Peer error:', err);
                showToast('Room not found', 'error');
                document.getElementById('connectingStatus').classList.add('hidden');
            });
            
        } catch(e) {
            showToast('Connection failed', 'error');
        }
    },
    
    setupPrivateRoomConnection() {
        conn.on('data', (data) => this.handlePrivateRoomData(data));
        
        conn.on('close', () => {
            showToast('Player disconnected', 'error');
            if (!game.running) {
                Menu.showScreen('multiplayerMenu');
            }
        });
    },
    
    handlePrivateRoomData(data) {
        console.log('Received data:', data.type);
        
        switch(data.type) {
            case 'guestJoined':
                document.getElementById('guestDisplayName').textContent = data.name || 'GUEST';
                state.player2.name = data.name;
                state.player2.color = data.color || '#ff00ff';
                state.player2.type = data.paddleType || 'classic';
                
                // Send host info back
                this.sendData({
                    type: 'hostInfo',
                    name: document.getElementById('hostName')?.value || 'HOST',
                    color: state.player1.color,
                    paddleType: state.player1.type
                });
                break;
                
            case 'hostInfo':
                document.getElementById('hostDisplayName').textContent = data.name || 'HOST';
                state.player1.name = data.name;
                state.player1.color = data.color || '#00f0ff';
                state.player1.type = data.paddleType || 'classic';
                break;
                
            case 'guestInfo':
                document.getElementById('guestDisplayName').textContent = data.name || 'GUEST';
                state.player2.name = data.name;
                state.player2.color = data.color || '#ff00ff';
                state.player2.type = data.paddleType || 'classic';
                break;
                
            case 'ready':
                if (data.role === 'host') {
                    hostReady = data.ready;
                    const display = document.getElementById('hostReadyDisplay');
                    if (display) {
                        display.innerHTML = data.ready 
                            ? '<span class="is-ready">✓ READY</span>' 
                            : '<span class="not-ready">NOT READY</span>';
                    }
                } else {
                    guestReady = data.ready;
                    const display = document.getElementById('guestReadyDisplay');
                    if (display) {
                        display.innerHTML = data.ready 
                            ? '<span class="is-ready">✓ READY</span>' 
                            : '<span class="not-ready">NOT READY</span>';
                    }
                }
                this.checkBothReady();
                break;
                
            case 'countdown':
                this.showCountdown(data.count, !isHost);
                break;
                
            case 'startGame':
                this.startOnlineGame();
                break;
                
            case 'gameState':
                // Receive full game state from host
                if (!isHost && game.running) {
                    // Update ball position and velocity
                    game.ball.x = data.ball.x;
                    game.ball.y = data.ball.y;
                    game.ball.dx = data.ball.dx;
                    game.ball.dy = data.ball.dy;
                    
                    // Update paddle positions
                    game.paddle1.y = data.p1y;
                    // Don't override our own paddle position
                    // game.paddle2.y = data.p2y;
                    
                    // IMPORTANT: Sync scores from host
                    game.paddle1.score = data.score1;
                    game.paddle2.score = data.score2;
                    
                    // Sync balls and powerups
                    game.balls = data.balls || [game.ball];
                    game.powerups = data.powerups || [];
                    
                    // Sync stats
                    if (data.stats) {
                        game.stats.rally = data.stats.rally || 0;
                        game.stats.bestRally = data.stats.bestRally || 0;
                        game.stats.totalHits = data.stats.totalHits || 0;
                    }
                    
                    // Update UI
                    Game.updateScores();
                    Game.updateStats();
                }
                break;
                
            case 'paddleMove':
                // Receive opponent paddle movement
                if (isHost) {
                    game.paddle2.y = data.y;
                } else {
                    game.paddle1.y = data.y;
                }
                break;
                
            case 'chat':
                Chat.addMessage(data.message, false, data.emoji);
                break;
                
            case 'gameOver':
                Game.endGame(data.winner);
                break;
        }
    },
    
    setupGameConnection() {
        conn.on('data', (data) => this.handlePrivateRoomData(data));
        
        conn.on('close', () => {
            showToast('Opponent disconnected', 'error');
            if (game.running) {
                Game.endGame(state.player1.name + ' (Opponent Left)');
            }
        });
    },
    
    selectPaddle(role, type) {
        const container = document.getElementById(`${role}PaddleTypes`);
        container?.querySelectorAll('.paddle-type-mini').forEach(b => b.classList.toggle('active', b.dataset.type === type));
        
        if (role === 'host' && isHost) {
            state.player1.type = type;
            this.sendData({ 
                type: 'hostInfo', 
                name: document.getElementById('hostName')?.value || 'HOST', 
                color: state.player1.color, 
                paddleType: type 
            });
        } else if (role === 'guest' && !isHost) {
            state.player2.type = type;
            this.sendData({ 
                type: 'guestInfo', 
                name: document.getElementById('guestName')?.value || 'GUEST', 
                color: state.player2.color, 
                paddleType: type 
            });
        }
    },
    
    selectColor(role, color) {
        const container = document.getElementById(`${role}Colors`);
        container?.querySelectorAll('.color-mini').forEach(b => b.classList.toggle('active', b.dataset.color === color));
        
        if (role === 'host' && isHost) {
            state.player1.color = color;
            this.sendData({ 
                type: 'hostInfo', 
                name: document.getElementById('hostName')?.value || 'HOST', 
                color, 
                paddleType: state.player1.type 
            });
        } else if (role === 'guest' && !isHost) {
            state.player2.color = color;
            this.sendData({ 
                type: 'guestInfo', 
                name: document.getElementById('guestName')?.value || 'GUEST', 
                color, 
                paddleType: state.player2.type 
            });
        }
    },
    
    toggleReady(role) {
        const btn = document.getElementById(`${role}ReadyBtn`);
        
        if (role === 'host' && isHost) {
            hostReady = !hostReady;
            btn?.classList.toggle('active', hostReady);
            state.player1.name = document.getElementById('hostName')?.value || 'HOST';
            
            // Send ready state AND host info
            this.sendData({ type: 'ready', role: 'host', ready: hostReady });
            this.sendData({ 
                type: 'hostInfo', 
                name: state.player1.name, 
                color: state.player1.color, 
                paddleType: state.player1.type 
            });
            
        } else if (role === 'guest' && !isHost) {
            guestReady = !guestReady;
            btn?.classList.toggle('active', guestReady);
            state.player2.name = document.getElementById('guestName')?.value || 'GUEST';
            
            // Send ready state AND guest info
            this.sendData({ type: 'ready', role: 'guest', ready: guestReady });
            this.sendData({ 
                type: 'guestInfo', 
                name: state.player2.name, 
                color: state.player2.color, 
                paddleType: state.player2.type 
            });
        }
        
        this.checkBothReady();
    },
    
    checkBothReady() {
        console.log('Checking ready:', hostReady, guestReady, 'isHost:', isHost);
        
        if (hostReady && guestReady) {
            if (isHost) {
                // Only host starts the countdown
                this.startRoomCountdown();
            }
        }
    },
    
    startRoomCountdown() {
        let count = 5;
        
        // Show countdown on host screen
        this.showCountdown(count, true);
        
        countdownInterval = setInterval(() => {
            count--;
            this.showCountdown(count, true);
            this.sendData({ type: 'countdown', count });
            Audio.playSFX('countdown');
            
            if (count <= 0) {
                clearInterval(countdownInterval);
                this.sendData({ type: 'startGame' });
                this.startOnlineGame();
            }
        }, 1000);
    },
    
    showCountdown(count, isHostScreen) {
        const countdownEl = document.getElementById(isHostScreen ? 'roomCountdown' : 'guestRoomCountdown');
        const numberEl = document.getElementById(isHostScreen ? 'roomCountdownNumber' : 'guestCountdownNumber');
        
        if (countdownEl && numberEl) {
            countdownEl.classList.remove('hidden');
            numberEl.textContent = count;
        }
    },
    
    startOnlineGame() {
        console.log('Starting online game! isHost:', isHost);
        
        state.mode = 'online';
        state.isOnline = true;
        state.isHost = isHost;
        
        // Clear chat for new match
        Chat.clear();
        
        // Show game screen
        Menu.showScreen('gameScreen');
        document.getElementById('chatPanel')?.classList.remove('hidden');
        document.getElementById('pingDisplay')?.classList.remove('hidden');
        
        // Set player names from stored values
        const p1Name = state.player1.name || 'PLAYER 1';
        const p2Name = state.player2.name || 'PLAYER 2';
        
        // Update display names in game header
        document.getElementById('p1NameDisplay').textContent = p1Name;
        document.getElementById('p2NameDisplay').textContent = p2Name;
        document.getElementById('gameModeDisplay').textContent = 'ONLINE MATCH';
        
        // Initialize game
        Game.initCanvas();
        Game.initGame();
        Game.showCountdown();
        
        // Start sync loop (host sends state, guest sends paddle)
        if (isHost) {
            setInterval(() => {
                if (game.running && !game.paused && conn?.open) {
                    this.sendData({
                        type: 'gameState',
                        ball: { 
                            x: game.ball.x, 
                            y: game.ball.y,
                            dx: game.ball.dx,
                            dy: game.ball.dy
                        },
                        balls: game.balls.map(b => ({ x: b.x, y: b.y, dx: b.dx, dy: b.dy, radius: b.radius })),
                        p1y: game.paddle1.y,
                        p2y: game.paddle2.y,
                        score1: game.paddle1.score,
                        score2: game.paddle2.score,
                        powerups: game.powerups,
                        stats: game.stats
                    });
                }
            }, CONFIG.syncRate);
        }
    },
    
    sendData(data) {
        if (conn?.open) {
            try {
                conn.send(data);
            } catch(e) {
                console.error('Send error:', e);
            }
        }
    },
    
    copyCode() {
        navigator.clipboard?.writeText(roomCode);
        showToast('Code copied!', 'success');
    },
    
    setMyPaddle(type) {
        state.player1.type = type;
        document.querySelectorAll('#onlinePaddleTypes .paddle-type-btn-sm').forEach(b => {
            b.classList.toggle('active', b.dataset.type === type);
        });
    },
    
    setMyColor(color) {
        state.player1.color = color;
        document.querySelectorAll('#onlineColors .color-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.color === color);
        });
    },
    
    leaveRoom() {
        clearInterval(countdownInterval);
        clearInterval(this.pollInterval);
        clearInterval(searchInterval);
        
        if (conn) conn.close();
        if (peer) peer.destroy();
        conn = null;
        peer = null;
        hostReady = false;
        guestReady = false;
        
        document.querySelector('.status-dot')?.classList.remove('online');
        document.querySelector('.status-text').textContent = 'Offline';
        
        Menu.showScreen('multiplayerMenu');
    }
};

// ==================== CHAT ====================
const Chat = {
    clear() {
        const container = document.getElementById('chatMessages');
        if (container) container.innerHTML = '';
    },
    
    send() {
        const input = document.getElementById('chatInput');
        if (!input?.value.trim()) return;
        
        const msg = input.value.trim();
        this.addMessage(msg, true, false);
        Multiplayer.sendData({ type: 'chat', message: msg, emoji: false });
        input.value = '';
    },
    
    sendEmoji(emoji) {
        this.addMessage(emoji, true, true);
        Multiplayer.sendData({ type: 'chat', message: emoji, emoji: true });
    },
    
    addMessage(msg, sent, emoji) {
        const container = document.getElementById('chatMessages');
        if (!container) return;
        
        const div = document.createElement('div');
        div.className = `chat-message ${sent ? 'sent' : 'received'} ${emoji ? 'emoji' : ''}`;
        div.textContent = msg;
        container.appendChild(div);
        container.scrollTop = container.scrollHeight;
    },
    
    toggle() {
        const panel = document.getElementById('chatPanel');
        panel?.classList.toggle('minimized');
    }
};

// ==================== GAME ====================
// Loading Screen System
const LoadingScreen = {
    tips: [
        "TIP: Use power-ups strategically to gain advantage!",
        "TIP: Hit the ball with the edge of your paddle for sharper angles!",
        "TIP: Watch the ball speed indicator to predict fast shots!",
        "TIP: The ball speeds up with each hit - stay focused!",
        "TIP: Power-ups spawn randomly - grab them before your opponent!",
        "TIP: Take breaks to keep your reflexes sharp!",
        "TIP: Practice against AI to improve your skills!",
        "TIP: Multi-ball power-up can be chaotic but rewarding!",
        "TIP: Shield power-up blocks one goal attempt!",
        "TIP: Slow motion gives you time to reposition!"
    ],
    
    statuses: [
        "Initializing game engine...",
        "Loading paddle effects...",
        "Calibrating ball physics...",
        "Setting up arena...",
        "Preparing power-ups...",
        "Syncing game state...",
        "Optimizing performance...",
        "Almost ready...",
        "Starting match..."
    ],
    
    show(mode, difficulty, p1Name, p2Name, p1Type, p2Type, callback) {
        const screen = document.getElementById('gameLoadingScreen');
        if (!screen) {
            callback?.();
            return;
        }
        
        // Set loading screen content
        document.getElementById('loadingMode').textContent = mode;
        document.getElementById('loadingDifficulty').textContent = difficulty;
        document.getElementById('loadingP1Name').textContent = p1Name;
        document.getElementById('loadingP2Name').textContent = p2Name;
        
        // Set paddle types
        const p1Paddle = document.getElementById('loadingP1Paddle');
        const p2Paddle = document.getElementById('loadingP2Paddle');
        if (p1Paddle) p1Paddle.className = 'loading-player-paddle ' + (p1Type || 'classic');
        if (p2Paddle) p2Paddle.className = 'loading-player-paddle ' + (p2Type || 'classic');
        
        // Random tip
        const tipEl = document.getElementById('loadingTip');
        if (tipEl) tipEl.textContent = this.tips[Math.floor(Math.random() * this.tips.length)];
        
        // Show screen
        screen.classList.remove('hidden');
        
        // Animate progress
        let progress = 0;
        let statusIndex = 0;
        const progressBar = document.getElementById('loadingProgressBar');
        const percentEl = document.getElementById('loadingPercent');
        const statusEl = document.getElementById('loadingStatus');
        
        const updateProgress = () => {
            // Random increment between 5-15%
            const increment = 5 + Math.random() * 10;
            progress = Math.min(progress + increment, 100);
            
            if (progressBar) progressBar.style.width = progress + '%';
            if (percentEl) percentEl.textContent = Math.floor(progress) + '%';
            
            // Update status text
            const newStatusIndex = Math.min(Math.floor(progress / 12), this.statuses.length - 1);
            if (newStatusIndex !== statusIndex && statusEl) {
                statusIndex = newStatusIndex;
                statusEl.textContent = this.statuses[statusIndex];
            }
            
            if (progress < 100) {
                setTimeout(updateProgress, 150 + Math.random() * 200);
            } else {
                // Complete - hide after short delay
                setTimeout(() => {
                    screen.classList.add('hidden');
                    // Reset for next time
                    if (progressBar) progressBar.style.width = '0%';
                    if (percentEl) percentEl.textContent = '0%';
                    if (statusEl) statusEl.textContent = 'Initializing game engine...';
                    callback?.();
                }, 500);
            }
        };
        
        // Start progress after small delay
        setTimeout(updateProgress, 300);
    },
    
    hide() {
        document.getElementById('gameLoadingScreen')?.classList.add('hidden');
    }
};

const Game = {
    start() {
        // Get player setup
        state.player1.name = document.getElementById('player1Name')?.value?.toUpperCase() || 'PLAYER 1';
        state.player2.name = state.mode === 'ai' 
            ? `CPU (${state.difficulty.toUpperCase()})` 
            : (document.getElementById('player2Name')?.value?.toUpperCase() || 'PLAYER 2');
        
        const p1Color = document.querySelector('#p1Colors .color-btn.active')?.dataset.color || '#00f0ff';
        const p2Color = document.querySelector('#p2Colors .color-btn.active')?.dataset.color || '#ff00ff';
        state.player1.color = p1Color;
        state.player2.color = p2Color;
        
        // Get paddle types
        const p1Type = state.player1.type || 'classic';
        const p2Type = state.player2.type || 'classic';
        
        // Set online mode to false for local games
        state.isOnline = false;
        
        // Determine mode text and difficulty
        const modeText = state.mode === 'ai' ? 'VS COMPUTER' : '2 PLAYERS';
        const diffText = state.mode === 'ai' ? `${state.difficulty.toUpperCase()} MODE` : 'LOCAL MATCH';
        
        // Show loading screen first
        LoadingScreen.show(
            modeText,
            diffText,
            state.player1.name,
            state.player2.name,
            p1Type,
            p2Type,
            () => {
                // After loading complete, show game
                Menu.showScreen('gameScreen');
                document.getElementById('p1NameDisplay').textContent = state.player1.name;
                document.getElementById('p2NameDisplay').textContent = state.player2.name;
                document.getElementById('gameModeDisplay').textContent = modeText;
                
                // Hide chat for offline modes
                document.getElementById('chatPanel')?.classList.add('hidden');
                document.getElementById('pingDisplay')?.classList.add('hidden');
                
                this.initCanvas();
                this.initGame();
                Audio.init();
                Audio.playGameMusic();
                this.showCountdown();
            }
        );
    },
    
    initCanvas() {
        game.canvas = document.getElementById('gameCanvas');
        game.ctx = game.canvas.getContext('2d');
        game.canvas.width = CONFIG.canvas.width;
        game.canvas.height = CONFIG.canvas.height;
    },
    
    initGame() {
        const { width, height } = CONFIG.canvas;
        const { paddle } = CONFIG;
        
        game.paddle1 = {
            x: 15, 
            y: height / 2 - paddle.height / 2,
            width: paddle.width, 
            height: paddle.height,
            dy: 0, 
            score: 0,
            color: state.player1.color, 
            type: state.player1.type
        };
        
        game.paddle2 = {
            x: width - 15 - paddle.width, 
            y: height / 2 - paddle.height / 2,
            width: paddle.width, 
            height: paddle.height,
            dy: 0, 
            score: 0,
            color: state.player2.color, 
            type: state.player2.type
        };
        
        this.resetBall();
        
        game.balls = [game.ball];
        game.powerups = [];
        game.particles = [];
        game.trails = [];
        game.stats = { rally: 0, bestRally: 0, totalHits: 0, startTime: Date.now() };
        
        this.updateScores();
        this.updateStats();
    },
    
    resetBall(direction) {
        const speed = CONFIG.ball.baseSpeed;
        game.ball = {
            x: CONFIG.canvas.width / 2,
            y: CONFIG.canvas.height / 2,
            radius: CONFIG.ball.radius,
            speed: speed,
            dx: (direction || (Math.random() > 0.5 ? 1 : -1)) * speed,
            dy: (Math.random() - 0.5) * speed
        };
        game.balls = [game.ball];
        game.trails = [];
        game.stats.rally = 0;
        this.updateStats();
    },
    
    showCountdown() {
        const overlay = document.getElementById('countdownOverlay');
        const number = document.getElementById('countdownNumber');
        overlay?.classList.remove('hidden');
        
        let count = 3;
        const tick = () => {
            if (count > 0) {
                number.textContent = count;
                number.style.animation = 'none';
                void number.offsetWidth;
                number.style.animation = 'countdownPop 0.5s ease-out';
                Audio.playSFX('countdown');
                count--;
                setTimeout(tick, 800);
            } else {
                number.textContent = 'GO!';
                number.style.color = '#00ff88';
                Audio.playSFX('score');
                setTimeout(() => {
                    overlay?.classList.add('hidden');
                    game.running = true;
                    game.paused = false;
                    Commentary.show('gameStart');
                    this.startTimer();
                    this.startPowerups();
                    this.loop();
                }, 500);
            }
        };
        
        this.draw();
        setTimeout(tick, 500);
    },
    
    startTimer() {
        clearInterval(game.timerInterval);
        game.timerInterval = setInterval(() => {
            if (!game.paused && game.running) {
                const elapsed = Math.floor((Date.now() - game.stats.startTime) / 1000);
                document.getElementById('gameTimer').textContent = formatTime(elapsed);
            }
        }, 1000);
    },
    
    startPowerups() {
        if (!state.powerupsEnabled) return;
        clearInterval(game.powerupInterval);
        game.powerupInterval = setInterval(() => {
            if (!game.paused && game.running && game.powerups.length < 2) {
                this.spawnPowerup();
            }
        }, CONFIG.powerups.spawnInterval);
    },
    
    spawnPowerup() {
        const types = [
            { type: 'speed', icon: '⚡', color: '#ffcc00' },
            { type: 'grow', icon: '📏', color: '#00ff88' },
            { type: 'shrink', icon: '📉', color: '#ff00ff' },
            { type: 'multi', icon: '🎱', color: '#00f0ff' },
            { type: 'slow', icon: '🐢', color: '#ff6600' },
            { type: 'shield', icon: '🛡️', color: '#aaaaff' }
        ];
        
        const p = types[Math.floor(Math.random() * types.length)];
        game.powerups.push({
            ...p,
            x: 100 + Math.random() * (CONFIG.canvas.width - 200),
            y: 50 + Math.random() * (CONFIG.canvas.height - 100),
            radius: 20,
            pulse: 0
        });
    },
    
    loop() {
        if (!game.running) return;
        
        if (!game.paused) {
            this.update();
        }
        
        this.draw();
        game.animationId = requestAnimationFrame(() => this.loop());
    },
    
    update() {
        this.movePaddles();
        
        // Only host updates ball physics in online mode
        if (!state.isOnline || state.isHost) {
            this.moveBalls();
            this.checkPowerups();
        }
        
        this.updateParticles();
    },
    
    movePaddles() {
        const speed = CONFIG.paddle.speed;
        
        if (state.isOnline) {
            // Online mode - control YOUR paddle ONLY
            // Host = Player 1 (left paddle), Guest = Player 2 (right paddle)
            const myPaddle = state.isHost ? game.paddle1 : game.paddle2;
            
            // Both W/S and Arrow keys work for YOUR paddle
            if (keys.w || keys.ArrowUp) myPaddle.dy = -speed;
            else if (keys.s || keys.ArrowDown) myPaddle.dy = speed;
            else myPaddle.dy *= 0.85;
            
            myPaddle.y += myPaddle.dy;
            myPaddle.y = Math.max(0, Math.min(CONFIG.canvas.height - myPaddle.height, myPaddle.y));
            
            // Send paddle position to opponent at high frequency
            if (conn && conn.open) {
                Multiplayer.sendData({ type: 'paddleMove', y: myPaddle.y });
            }
            
        } else {
            // Offline mode - local controls
            // Player 1 controls (W/S)
            if (keys.w) game.paddle1.dy = -speed;
            else if (keys.s) game.paddle1.dy = speed;
            else game.paddle1.dy *= 0.85;
            
            game.paddle1.y += game.paddle1.dy;
            game.paddle1.y = Math.max(0, Math.min(CONFIG.canvas.height - game.paddle1.height, game.paddle1.y));
            
            // Player 2 / AI (Arrow keys or AI)
            if (state.mode === 'pvp') {
                if (keys.ArrowUp) game.paddle2.dy = -speed;
                else if (keys.ArrowDown) game.paddle2.dy = speed;
                else game.paddle2.dy *= 0.85;
            } else if (state.mode === 'ai') {
                this.moveAI();
            }
            
            game.paddle2.y += game.paddle2.dy;
            game.paddle2.y = Math.max(0, Math.min(CONFIG.canvas.height - game.paddle2.height, game.paddle2.y));
        }
    },
    
    moveAI() {
        const ai = CONFIG.ai[state.difficulty];
        const paddle = game.paddle2;
        const ball = game.ball;
        
        // Predict ball position
        let targetY = ball.y;
        if (ball.dx > 0) {
            const timeToReach = (paddle.x - ball.x) / ball.dx;
            targetY = ball.y + ball.dy * timeToReach * ai.reaction;
        }
        
        // Add error
        targetY += (Math.random() - 0.5) * ai.error;
        targetY = Math.max(50, Math.min(CONFIG.canvas.height - 50, targetY));
        
        const paddleCenter = paddle.y + paddle.height / 2;
        const diff = targetY - paddleCenter;
        
        if (Math.abs(diff) > 30) {
            paddle.dy = Math.sign(diff) * ai.speed;
        } else {
            paddle.dy *= 0.5;
        }
    },
    
    moveBalls() {
        game.balls.forEach((ball, index) => {
            // Trail
            if (state.settings.particles) {
                game.trails.push({ x: ball.x, y: ball.y, alpha: 1 });
                if (game.trails.length > 15) game.trails.shift();
            }
            
            ball.x += ball.dx;
            ball.y += ball.dy;
            
            // Wall collision
            if (ball.y - ball.radius < 0 || ball.y + ball.radius > CONFIG.canvas.height) {
                ball.dy *= -1;
                ball.y = ball.y < ball.radius ? ball.radius : CONFIG.canvas.height - ball.radius;
                Audio.playSFX('wall');
            }
            
            // Paddle collisions
            if (this.checkPaddleCollision(ball, game.paddle1)) {
                this.handlePaddleHit(ball, game.paddle1, 1);
            }
            if (this.checkPaddleCollision(ball, game.paddle2)) {
                this.handlePaddleHit(ball, game.paddle2, -1);
            }
            
            // Scoring
            if (ball.x < -50) {
                if (index === 0) this.score(2);
                else game.balls.splice(index, 1);
            } else if (ball.x > CONFIG.canvas.width + 50) {
                if (index === 0) this.score(1);
                else game.balls.splice(index, 1);
            }
        });
    },
    
    checkPaddleCollision(ball, paddle) {
        return ball.x - ball.radius < paddle.x + paddle.width &&
               ball.x + ball.radius > paddle.x &&
               ball.y > paddle.y &&
               ball.y < paddle.y + paddle.height;
    },
    
    handlePaddleHit(ball, paddle, direction) {
        const hitPos = (ball.y - paddle.y) / paddle.height;
        const angle = (hitPos - 0.5) * Math.PI * 0.6;
        
        ball.speed = Math.min(ball.speed + 0.2, CONFIG.ball.maxSpeed);
        ball.dx = direction * Math.cos(angle) * ball.speed;
        ball.dy = Math.sin(angle) * ball.speed;
        
        if (direction === 1) ball.x = paddle.x + paddle.width + ball.radius;
        else ball.x = paddle.x - ball.radius;
        
        game.stats.rally++;
        game.stats.totalHits++;
        if (game.stats.rally > game.stats.bestRally) game.stats.bestRally = game.stats.rally;
        
        if (game.stats.rally === 10 || game.stats.rally === 20) {
            Commentary.show('rally', game.stats.rally);
        }
        
        this.updateStats();
        Audio.playSFX('hit');
        
        if (state.settings.particles) {
            this.createParticles(ball.x, ball.y, paddle.color, 8);
        }
        if (state.settings.shake) this.screenShake();
    },
    
    checkPowerups() {
        game.powerups.forEach((p, i) => {
            p.pulse += 0.1;
            
            game.balls.forEach(ball => {
                const dx = ball.x - p.x;
                const dy = ball.y - p.y;
                if (Math.sqrt(dx*dx + dy*dy) < ball.radius + p.radius) {
                    this.applyPowerup(p, ball.dx > 0 ? 2 : 1);
                    game.powerups.splice(i, 1);
                    Audio.playSFX('powerup');
                }
            });
        });
    },
    
    applyPowerup(p, player) {
        const paddle = player === 1 ? game.paddle1 : game.paddle2;
        const enemy = player === 1 ? game.paddle2 : game.paddle1;
        
        switch(p.type) {
            case 'speed':
                game.ball.speed = Math.min(game.ball.speed * 1.5, CONFIG.ball.maxSpeed);
                break;
            case 'grow':
                paddle.height = Math.min(paddle.height * 1.3, 150);
                setTimeout(() => paddle.height = CONFIG.paddle.height, CONFIG.powerups.duration);
                break;
            case 'shrink':
                enemy.height = Math.max(enemy.height * 0.7, 40);
                setTimeout(() => enemy.height = CONFIG.paddle.height, CONFIG.powerups.duration);
                break;
            case 'multi':
                for (let i = 0; i < 2; i++) {
                    game.balls.push({
                        x: game.ball.x,
                        y: game.ball.y,
                        radius: CONFIG.ball.radius,
                        speed: game.ball.speed,
                        dx: game.ball.dx * (Math.random() > 0.5 ? 1 : -1),
                        dy: (Math.random() - 0.5) * game.ball.speed
                    });
                }
                break;
            case 'slow':
                game.ball.speed = Math.max(game.ball.speed * 0.6, 3);
                break;
        }
        
        showToast(`${p.icon} ${p.type.toUpperCase()}!`, 'success');
    },
    
    createParticles(x, y, color, count) {
        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = 2 + Math.random() * 4;
            game.particles.push({
                x, y,
                dx: Math.cos(angle) * speed,
                dy: Math.sin(angle) * speed,
                radius: 2 + Math.random() * 3,
                color,
                life: 30 + Math.random() * 20
            });
        }
    },
    
    updateParticles() {
        game.particles = game.particles.filter(p => {
            p.x += p.dx;
            p.y += p.dy;
            p.dx *= 0.95;
            p.dy *= 0.95;
            p.life--;
            return p.life > 0;
        });
        
        game.trails = game.trails.map((t, i) => ({
            ...t,
            alpha: (i + 1) / game.trails.length * 0.5
        }));
    },
    
    screenShake() {
        const wrapper = document.getElementById('canvasWrapper');
        if (wrapper) {
            wrapper.style.animation = 'none';
            void wrapper.offsetWidth;
            wrapper.style.animation = 'shake 0.2s ease';
        }
    },
    
    score(player) {
        if (player === 1) {
            game.paddle1.score++;
            Commentary.show('score', `${state.player1.name} scores!`);
        } else {
            game.paddle2.score++;
            Commentary.show('score', `${state.player2.name} scores!`);
        }
        
        Audio.playSFX('score');
        this.updateScores();
        
        // Check match point
        if (game.paddle1.score === state.winScore - 1 || game.paddle2.score === state.winScore - 1) {
            Commentary.show('matchPoint');
        }
        
        // Check win
        if (game.paddle1.score >= state.winScore) {
            this.endGame(state.player1.name);
        } else if (game.paddle2.score >= state.winScore) {
            this.endGame(state.player2.name);
        } else {
            this.resetBall(player === 1 ? -1 : 1);
        }
    },
    
    updateScores() {
        document.getElementById('score1').textContent = game.paddle1.score;
        document.getElementById('score2').textContent = game.paddle2.score;
    },
    
    updateStats() {
        document.getElementById('rallyCount').textContent = game.stats.rally;
        document.getElementById('bestRally').textContent = game.stats.bestRally;
        document.getElementById('ballSpeed').textContent = Math.round(game.ball.speed / CONFIG.ball.baseSpeed * 100) + '%';
    },
    
    draw() {
        const ctx = game.ctx;
        const { width, height } = CONFIG.canvas;
        
        // Background
        ctx.fillStyle = '#050510';
        ctx.fillRect(0, 0, width, height);
        
        // Grid
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
        ctx.lineWidth = 1;
        for (let x = 0; x < width; x += 40) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, height);
            ctx.stroke();
        }
        for (let y = 0; y < height; y += 40) {
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(width, y);
            ctx.stroke();
        }
        
        // Center line
        ctx.setLineDash([10, 10]);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        ctx.beginPath();
        ctx.moveTo(width / 2, 0);
        ctx.lineTo(width / 2, height);
        ctx.stroke();
        ctx.setLineDash([]);
        
        // Particles
        game.particles.forEach(p => {
            ctx.globalAlpha = p.life / 50;
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
            ctx.fill();
        });
        ctx.globalAlpha = 1;
        
        // Trail
        game.trails.forEach(t => {
            ctx.globalAlpha = t.alpha;
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.arc(t.x, t.y, game.ball.radius * 0.6, 0, Math.PI * 2);
            ctx.fill();
        });
        ctx.globalAlpha = 1;
        
        // Powerups
        game.powerups.forEach(p => {
            ctx.save();
            ctx.translate(p.x, p.y);
            
            // Glow
            const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, p.radius * 1.5);
            gradient.addColorStop(0, p.color + '80');
            gradient.addColorStop(1, 'transparent');
            ctx.fillStyle = gradient;
            ctx.beginPath();
            ctx.arc(0, 0, p.radius * 1.5, 0, Math.PI * 2);
            ctx.fill();
            
            // Circle
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(0, 0, p.radius + Math.sin(p.pulse) * 3, 0, Math.PI * 2);
            ctx.fill();
            
            // Icon
            ctx.fillStyle = '#000';
            ctx.font = '16px Arial';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(p.icon, 0, 0);
            
            ctx.restore();
        });
        
        // Balls
        game.balls.forEach(ball => {
            ctx.shadowColor = '#fff';
            ctx.shadowBlur = 20;
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.arc(ball.x, ball.y, ball.radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.shadowBlur = 0;
        });
        
        // Paddles
        this.drawPaddle(game.paddle1);
        this.drawPaddle(game.paddle2);
        
        // Pause overlay
        if (game.paused) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
            ctx.fillRect(0, 0, width, height);
            ctx.fillStyle = '#00f0ff';
            ctx.font = 'bold 48px Orbitron';
            ctx.textAlign = 'center';
            ctx.shadowColor = '#00f0ff';
            ctx.shadowBlur = 30;
            ctx.fillText('PAUSED', width / 2, height / 2);
            ctx.shadowBlur = 0;
        }
    },
    
    drawPaddle(paddle) {
        const ctx = game.ctx;
        ctx.save();
        
        const time = Date.now();
        const x = paddle.x;
        const y = paddle.y;
        const w = paddle.width;
        const h = paddle.height;
        const color = paddle.color || '#00f0ff';
        
        // Helper to convert hex to RGB
        const hexToRgb = (hex) => {
            const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
            return result ? {
                r: parseInt(result[1], 16),
                g: parseInt(result[2], 16),
                b: parseInt(result[3], 16)
            } : { r: 0, g: 240, b: 255 };
        };
        
        const rgb = hexToRgb(color);
        
        // Draw based on paddle type with COLOR support
        switch(paddle.type) {
            case 'fire':
                // Fire glow with user color tint
                ctx.shadowColor = color;
                ctx.shadowBlur = 35;
                
                // Fire gradient body with color blend
                const fireGrad = ctx.createLinearGradient(x, y, x, y + h);
                fireGrad.addColorStop(0, `rgba(${Math.min(255, rgb.r + 100)}, ${Math.max(0, rgb.g - 50)}, 0, 1)`);
                fireGrad.addColorStop(0.3, `rgba(${rgb.r}, ${Math.floor(rgb.g * 0.5)}, 0, 1)`);
                fireGrad.addColorStop(0.5, color);
                fireGrad.addColorStop(0.7, `rgba(${rgb.r}, ${Math.floor(rgb.g * 0.7)}, 0, 1)`);
                fireGrad.addColorStop(1, `rgba(${Math.min(255, rgb.r + 50)}, ${Math.min(255, rgb.g + 50)}, 0, 1)`);
                ctx.fillStyle = fireGrad;
                ctx.beginPath();
                ctx.roundRect(x, y, w, h, 4);
                ctx.fill();
                
                // Fire particles rising from paddle with color
                for (let i = 0; i < 6; i++) {
                    const particleY = y - 8 - Math.random() * 25;
                    const particleX = x + w/2 + (Math.random() - 0.5) * 20;
                    const size = 3 + Math.random() * 5;
                    const alpha = 0.6 + Math.random() * 0.4;
                    
                    ctx.fillStyle = `rgba(${rgb.r}, ${Math.floor(rgb.g * 0.5 + Math.random() * 100)}, 0, ${alpha})`;
                    ctx.beginPath();
                    ctx.arc(particleX, particleY, size, 0, Math.PI * 2);
                    ctx.fill();
                }
                
                // Fire particles at bottom
                for (let i = 0; i < 4; i++) {
                    const particleY = y + h + 8 + Math.random() * 20;
                    const particleX = x + w/2 + (Math.random() - 0.5) * 18;
                    const size = 2 + Math.random() * 4;
                    
                    ctx.fillStyle = `rgba(${rgb.r}, ${Math.floor(100 + Math.random() * 100)}, 0, 0.7)`;
                    ctx.beginPath();
                    ctx.arc(particleX, particleY, size, 0, Math.PI * 2);
                    ctx.fill();
                }
                
                // Inner glow core
                ctx.fillStyle = `rgba(255, 255, 200, 0.3)`;
                ctx.beginPath();
                ctx.roundRect(x + 2, y + h * 0.3, w - 4, h * 0.4, 3);
                ctx.fill();
                break;
                
            case 'ice':
                // Ice glow with color tint
                ctx.shadowColor = color;
                ctx.shadowBlur = 30;
                
                // Ice gradient body with color
                const iceGrad = ctx.createLinearGradient(x, y, x, y + h);
                iceGrad.addColorStop(0, '#ffffff');
                iceGrad.addColorStop(0.2, `rgba(${Math.min(255, rgb.r + 100)}, ${Math.min(255, rgb.g + 100)}, 255, 1)`);
                iceGrad.addColorStop(0.5, color);
                iceGrad.addColorStop(0.8, `rgba(${Math.min(255, rgb.r + 50)}, ${Math.min(255, rgb.g + 50)}, 255, 1)`);
                iceGrad.addColorStop(1, '#ffffff');
                ctx.fillStyle = iceGrad;
                ctx.beginPath();
                ctx.roundRect(x, y, w, h, 4);
                ctx.fill();
                
                // Ice crystals / sparkles
                for (let i = 0; i < 5; i++) {
                    const sparkleY = y + Math.random() * h;
                    const sparkleX = x + Math.random() * w;
                    const sparkleSize = 1 + Math.random() * 3;
                    const sparkleAlpha = 0.5 + Math.sin(time / 200 + i) * 0.5;
                    
                    ctx.globalAlpha = sparkleAlpha;
                    ctx.fillStyle = '#ffffff';
                    ctx.beginPath();
                    ctx.arc(sparkleX, sparkleY, sparkleSize, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.globalAlpha = 1;
                
                // Frost edges
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.roundRect(x, y, w, h, 4);
                ctx.stroke();
                
                // Snowflakes
                ctx.font = '12px Arial';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
                ctx.fillText('❄', x + w/2, y + 12);
                ctx.fillText('❄', x + w/2, y + h/2);
                ctx.fillText('❄', x + w/2, y + h - 12);
                break;
                
            case 'magic':
                // Magic rainbow with color influence
                const hue = (time / 10) % 360;
                const baseHue = Math.atan2(rgb.g - 128, rgb.r - 128) * 180 / Math.PI;
                ctx.shadowColor = `hsl(${(hue + baseHue) % 360}, 100%, 50%)`;
                ctx.shadowBlur = 35;
                
                // Magic gradient with shifting colors
                const magicGrad = ctx.createLinearGradient(x, y, x, y + h);
                magicGrad.addColorStop(0, `hsl(${(hue + baseHue) % 360}, 100%, 60%)`);
                magicGrad.addColorStop(0.25, `hsl(${(hue + baseHue + 60) % 360}, 100%, 50%)`);
                magicGrad.addColorStop(0.5, color);
                magicGrad.addColorStop(0.75, `hsl(${(hue + baseHue + 180) % 360}, 100%, 50%)`);
                magicGrad.addColorStop(1, `hsl(${(hue + baseHue + 240) % 360}, 100%, 60%)`);
                ctx.fillStyle = magicGrad;
                ctx.beginPath();
                ctx.roundRect(x, y, w, h, 4);
                ctx.fill();
                
                // Magic sparkles orbiting
                for (let i = 0; i < 6; i++) {
                    const angle = (time / 500 + i * Math.PI / 3) % (Math.PI * 2);
                    const sparkleX = x + w/2 + Math.cos(angle) * 15;
                    const sparkleY = y + h/2 + Math.sin(angle) * (h/2 - 5);
                    const sparkleSize = 2 + Math.sin(time / 100 + i) * 1;
                    
                    ctx.fillStyle = `hsla(${(hue + i * 60) % 360}, 100%, 70%, 0.9)`;
                    ctx.beginPath();
                    ctx.arc(sparkleX, sparkleY, sparkleSize, 0, Math.PI * 2);
                    ctx.fill();
                }
                
                // Magic stars
                ctx.font = '14px Arial';
                ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
                ctx.fillText('✨', x + w/2, y + 10);
                ctx.fillText('⭐', x + w/2, y + h/2);
                ctx.fillText('✨', x + w/2, y + h - 10);
                break;
                
            case 'neon':
                // Intense neon glow with color
                ctx.shadowColor = color;
                ctx.shadowBlur = 50;
                
                // Neon body with pulsing
                const pulse = 0.7 + Math.sin(time / 80) * 0.3;
                const neonGrad = ctx.createLinearGradient(x, y, x, y + h);
                neonGrad.addColorStop(0, color);
                neonGrad.addColorStop(0.3, `rgba(255, 255, 255, ${pulse})`);
                neonGrad.addColorStop(0.5, color);
                neonGrad.addColorStop(0.7, `rgba(255, 255, 255, ${pulse})`);
                neonGrad.addColorStop(1, color);
                ctx.fillStyle = neonGrad;
                ctx.beginPath();
                ctx.roundRect(x, y, w, h, 4);
                ctx.fill();
                
                // Multiple glow layers
                ctx.shadowBlur = 30;
                ctx.strokeStyle = color;
                ctx.lineWidth = 3;
                ctx.stroke();
                
                ctx.shadowBlur = 60;
                ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.5)`;
                ctx.lineWidth = 6;
                ctx.stroke();
                
                // Flickering effect
                if (Math.random() > 0.95) {
                    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
                    ctx.fillRect(x, y, w, h);
                }
                break;
                
            case 'cyber':
                // Cyber glow with color
                ctx.shadowColor = color;
                ctx.shadowBlur = 25;
                
                // Cyber gradient with color
                const cyberGrad = ctx.createLinearGradient(x, y, x, y + h);
                cyberGrad.addColorStop(0, color);
                cyberGrad.addColorStop(0.3, `rgba(${Math.floor(rgb.r * 0.7)}, ${Math.floor(rgb.g * 0.7)}, ${Math.floor(rgb.b * 0.7)}, 1)`);
                cyberGrad.addColorStop(0.5, `rgba(${Math.floor(rgb.r * 0.4)}, ${Math.floor(rgb.g * 0.4)}, ${Math.floor(rgb.b * 0.4)}, 1)`);
                cyberGrad.addColorStop(0.7, `rgba(${Math.floor(rgb.r * 0.7)}, ${Math.floor(rgb.g * 0.7)}, ${Math.floor(rgb.b * 0.7)}, 1)`);
                cyberGrad.addColorStop(1, color);
                ctx.fillStyle = cyberGrad;
                ctx.beginPath();
                ctx.roundRect(x, y, w, h, 4);
                ctx.fill();
                
                // Circuit lines
                ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
                ctx.lineWidth = 1;
                for (let i = 1; i < 6; i++) {
                    ctx.beginPath();
                    ctx.moveTo(x, y + (h / 6) * i);
                    ctx.lineTo(x + w, y + (h / 6) * i);
                    ctx.stroke();
                }
                
                // Scanning line with glow
                const scanY = y + ((time / 8) % h);
                ctx.shadowColor = color;
                ctx.shadowBlur = 15;
                ctx.strokeStyle = color;
                ctx.lineWidth = 3;
                ctx.beginPath();
                ctx.moveTo(x - 2, scanY);
                ctx.lineTo(x + w + 2, scanY);
                ctx.stroke();
                
                // Data points
                ctx.fillStyle = color;
                for (let i = 0; i < 3; i++) {
                    const dotY = y + 10 + (h - 20) * (i / 2);
                    ctx.beginPath();
                    ctx.arc(x + w/2, dotY, 2, 0, Math.PI * 2);
                    ctx.fill();
                }
                break;
                
            default: // classic
                // Classic glow with color
                ctx.shadowColor = color;
                ctx.shadowBlur = 25;
                
                // Classic gradient body
                const classicGrad = ctx.createLinearGradient(x, y, x, y + h);
                classicGrad.addColorStop(0, color);
                classicGrad.addColorStop(0.2, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.9)`);
                classicGrad.addColorStop(0.5, `rgba(${Math.floor(rgb.r * 0.7)}, ${Math.floor(rgb.g * 0.7)}, ${Math.floor(rgb.b * 0.7)}, 1)`);
                classicGrad.addColorStop(0.8, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.9)`);
                classicGrad.addColorStop(1, color);
                ctx.fillStyle = classicGrad;
                ctx.beginPath();
                ctx.roundRect(x, y, w, h, 4);
                ctx.fill();
                
                // Highlight shine
                ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
                ctx.beginPath();
                ctx.roundRect(x + 2, y + 4, w - 4, h / 4, 2);
                ctx.fill();
                
                // Edge glow
                ctx.strokeStyle = `rgba(255, 255, 255, 0.3)`;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.roundRect(x, y, w, h, 4);
                ctx.stroke();
                break;
        }
        
        // Draw shield effect if active
        if (paddle.hasShield) {
            ctx.strokeStyle = `rgba(100, 150, 255, ${0.5 + Math.sin(time / 100) * 0.3})`;
            ctx.lineWidth = 4;
            ctx.shadowColor = '#6699ff';
            ctx.shadowBlur = 20;
            
            // Shield arc
            const shieldX = paddle.x < CONFIG.canvas.width / 2 ? x - 15 : x + w + 15;
            ctx.beginPath();
            if (paddle.x < CONFIG.canvas.width / 2) {
                ctx.arc(shieldX + 15, y + h/2, h/2 + 10, -Math.PI/2, Math.PI/2, true);
            } else {
                ctx.arc(shieldX - 15, y + h/2, h/2 + 10, -Math.PI/2, Math.PI/2, false);
            }
            ctx.stroke();
            
            // Shield particles
            for (let i = 0; i < 3; i++) {
                const particleAngle = (time / 300 + i * Math.PI * 2/3) % (Math.PI * 2);
                const particleX = shieldX + Math.cos(particleAngle) * 5;
                const particleY = y + h/2 + Math.sin(particleAngle) * (h/2 + 5);
                
                ctx.fillStyle = `rgba(100, 150, 255, ${0.7 + Math.sin(time/100 + i) * 0.3})`;
                ctx.beginPath();
                ctx.arc(particleX, particleY, 3, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        
        ctx.restore();
    },
    
    togglePause() {
        game.paused = !game.paused;
        document.getElementById('pauseText').textContent = game.paused ? 'RESUME' : 'PAUSE';
        document.getElementById('pauseIcon').textContent = game.paused ? '▶️' : '⏸️';
    },
    
    confirmExit() {
        game.paused = true;
        document.getElementById('exitModal')?.classList.remove('hidden');
    },
    
    closeModal() {
        document.getElementById('exitModal')?.classList.add('hidden');
        game.paused = false;
    },
    
    endGame(winner) {
        game.running = false;
        clearInterval(game.timerInterval);
        clearInterval(game.powerupInterval);
        cancelAnimationFrame(game.animationId);
        
        const gameTime = Math.floor((Date.now() - game.stats.startTime) / 1000);
        
        Commentary.show('victory', winner);
        
        // Send game over to opponent
        if (state.isOnline && state.isHost) {
            Multiplayer.sendData({ type: 'gameOver', winner });
        }
        
        // Update game over screen
        document.getElementById('winnerName').textContent = winner;
        document.getElementById('fs1Name').textContent = state.player1.name.substring(0, 8);
        document.getElementById('fs2Name').textContent = state.player2.name.substring(0, 8);
        document.getElementById('fs1Score').textContent = game.paddle1.score;
        document.getElementById('fs2Score').textContent = game.paddle2.score;
        document.getElementById('finalBestRally').textContent = game.stats.bestRally;
        document.getElementById('finalTotalHits').textContent = game.stats.totalHits;
        document.getElementById('finalTime').textContent = formatTime(gameTime);
        
        // Save to leaderboard if player won vs AI
        if (winner === state.player1.name && state.mode === 'ai') {
            Leaderboard.save(state.player1.name, game.paddle1.score, gameTime);
        }
        
        Menu.showScreen('gameOverScreen');
        Audio.stopBGM();
    },
    
    playAgain() {
        if (state.isOnline) {
            // For online, go back to multiplayer menu
            Multiplayer.leaveRoom();
            Menu.showScreen('multiplayerMenu');
        } else {
            Menu.showScreen('gameScreen');
            this.initGame();
            Audio.playBGM();
            this.showCountdown();
        }
    },
    
    exitToMenu() {
        game.running = false;
        clearInterval(game.timerInterval);
        clearInterval(game.powerupInterval);
        cancelAnimationFrame(game.animationId);
        
        document.getElementById('exitModal')?.classList.add('hidden');
        Menu.showScreen('mainMenu');
        Audio.stopBGM();
        
        if (state.isOnline) {
            Multiplayer.leaveRoom();
        }
        state.isOnline = false;
    }
};

// ==================== BACKGROUND ANIMATION ====================
class Background {
    constructor() {
        this.canvas = document.getElementById('bgCanvas');
        if (!this.canvas) return;
        this.ctx = this.canvas.getContext('2d');
        this.particles = [];
        this.resize();
        this.init();
        this.animate();
        window.addEventListener('resize', () => this.resize());
    }
    
    resize() {
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight;
    }
    
    init() {
        for (let i = 0; i < 50; i++) {
            this.particles.push({
                x: Math.random() * this.canvas.width,
                y: Math.random() * this.canvas.height,
                radius: Math.random() * 2 + 0.5,
                dx: (Math.random() - 0.5) * 0.5,
                dy: (Math.random() - 0.5) * 0.5,
                color: ['#00f0ff', '#ff00ff', '#00ff88'][Math.floor(Math.random() * 3)]
            });
        }
    }
    
    animate() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        
        this.particles.forEach(p => {
            p.x += p.dx;
            p.y += p.dy;
            
            if (p.x < 0) p.x = this.canvas.width;
            if (p.x > this.canvas.width) p.x = 0;
            if (p.y < 0) p.y = this.canvas.height;
            if (p.y > this.canvas.height) p.y = 0;
            
            this.ctx.beginPath();
            this.ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
            this.ctx.fillStyle = p.color;
            this.ctx.globalAlpha = 0.5;
            this.ctx.fill();
        });
        
        this.ctx.globalAlpha = 1;
        requestAnimationFrame(() => this.animate());
    }
}

// ==================== EVENT LISTENERS ====================
document.addEventListener('keydown', e => {
    if (e.key in keys) { keys[e.key] = true; e.preventDefault(); }
    if (e.key === ' ' && game.running) { Game.togglePause(); e.preventDefault(); }
    if (e.key === 'Escape' && game.running) Game.confirmExit();
    if (e.key === 'Enter' && document.activeElement?.id === 'chatInput') Chat.send();
});

document.addEventListener('keyup', e => {
    if (e.key in keys) keys[e.key] = false;
});

// Color button listeners
document.querySelectorAll('#p1Colors .color-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('#p1Colors .color-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
    });
});

document.querySelectorAll('#p2Colors .color-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('#p2Colors .color-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
    });
});

// Settings listeners
document.getElementById('sfxToggle')?.addEventListener('change', e => state.settings.sfx = e.target.checked);
document.getElementById('bgmToggle')?.addEventListener('change', e => {
    state.settings.bgm = e.target.checked;
    if (e.target.checked) Audio.playBGM(); else Audio.stopBGM();
});
document.getElementById('sfxVolume')?.addEventListener('input', e => {
    state.settings.sfxVolume = e.target.value / 100;
    document.getElementById('sfxVolumeVal').textContent = e.target.value + '%';
});
document.getElementById('bgmVolume')?.addEventListener('input', e => {
    state.settings.bgmVolume = e.target.value / 100;
    document.getElementById('bgmVolumeVal').textContent = e.target.value + '%';
    if (Audio.currentBGM) Audio.currentBGM.volume = state.settings.bgmVolume;
});
document.getElementById('shakeToggle')?.addEventListener('change', e => state.settings.shake = e.target.checked);
document.getElementById('particleToggle')?.addEventListener('change', e => state.settings.particles = e.target.checked);
document.getElementById('commentaryToggle')?.addEventListener('change', e => state.settings.commentary = e.target.checked);

// Audio control buttons
document.getElementById('audioToggle')?.addEventListener('click', () => {
    state.settings.sfx = !state.settings.sfx;
    document.querySelector('.audio-icon').textContent = state.settings.sfx ? '🔊' : '🔇';
    document.getElementById('audioToggle').classList.toggle('muted', !state.settings.sfx);
});

document.getElementById('musicToggle')?.addEventListener('click', () => {
    state.settings.bgm = !state.settings.bgm;
    document.querySelector('.music-icon').textContent = state.settings.bgm ? '🎵' : '🔇';
    document.getElementById('musicToggle').classList.toggle('muted', !state.settings.bgm);
    if (state.settings.bgm) Audio.playBGM(); else Audio.stopBGM();
});

// Touch controls for mobile
document.getElementById('gameCanvas')?.addEventListener('touchmove', e => {
    e.preventDefault();
    if (!game.running || game.paused) return;
    
    const touch = e.touches[0];
    const rect = game.canvas.getBoundingClientRect();
    const y = (touch.clientY - rect.top) / rect.height * CONFIG.canvas.height;
    
    if (state.isOnline) {
        const myPaddle = state.isHost ? game.paddle1 : game.paddle2;
        myPaddle.y = y - myPaddle.height / 2;
        myPaddle.y = Math.max(0, Math.min(CONFIG.canvas.height - myPaddle.height, myPaddle.y));
        Multiplayer.sendData({ type: 'paddleMove', y: myPaddle.y });
    } else {
        const paddle = touch.clientX < rect.left + rect.width / 2 ? game.paddle1 : game.paddle2;
        if (state.mode === 'ai' && paddle === game.paddle2) return;
        paddle.y = y - paddle.height / 2;
        paddle.y = Math.max(0, Math.min(CONFIG.canvas.height - paddle.height, paddle.y));
    }
});

// ==================== INITIALIZATION ====================
window.addEventListener('load', () => {
    // Hide loading screen after 2 seconds
    setTimeout(() => {
        document.getElementById('loadingScreen')?.classList.add('hidden');
    }, 2000);
    
    // Initialize background
    new Background();
    
    // Enable audio context on first click
    document.body.addEventListener('click', () => Audio.init(), { once: true });
    
    // Check Supabase connection
    if (supabase) {
        document.querySelector('.status-text').textContent = 'Ready';
    }
});

// Add shake animation CSS
const style = document.createElement('style');
style.textContent = `
    @keyframes shake {
        0%, 100% { transform: translate(0); }
        25% { transform: translate(-3px, -3px); }
        75% { transform: translate(3px, 3px); }
    }
    @keyframes countdownPop {
        0% { transform: scale(2); opacity: 0; }
        50% { transform: scale(0.9); }
        100% { transform: scale(1); opacity: 1; }
    }
`;
document.head.appendChild(style);

console.log('NEON PONG ULTIMATE v9.0 loaded!');
console.log('Real multiplayer with Supabase matchmaking + PeerJS WebRTC');