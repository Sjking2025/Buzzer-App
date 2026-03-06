const { addToQueue, getSortedQueue } = require('./utils/timestampQueue');
const { calculateScore } = require('./utils/scoring');
const {
    sanitizeString,
    isValidTeamName,
    validatePayload,
    rateLimiter,
    isHostAuthenticated
} = require('./security');

/**
 * Creates a filtered game state suitable for non-host clients.
 * Strips socket IDs and internal data — only exposes team names and scores.
 */
function getPublicGameState(gameState) {
    const publicTeams = {};
    for (const [id, team] of Object.entries(gameState.teams)) {
        if (!team.disconnected) {
            publicTeams[id] = {
                id: team.id,
                name: team.name,
                score: team.score,
                totalScore: team.totalScore
            };
        }
    }

    return {
        teams: publicTeams,
        currentRoundId: gameState.currentRoundId,
        buzzerEnabled: gameState.buzzerEnabled,
        buzzerQueue: gameState.buzzerQueue.map(item => ({
            teamId: item.teamId,
            name: item.name,
            timestamp: item.timestamp
        })),
        activeTeam: gameState.activeTeam
    };
}

/**
 * Wraps a socket event handler with error handling.
 */
function safeHandler(socket, handler) {
    return (...args) => {
        try {
            handler(...args);
        } catch (err) {
            console.error(`[Socket Error] ${socket.id}:`, err.message);
            socket.emit('error', { message: 'An internal error occurred' });
        }
    };
}

function registerSocketHandlers(io, socket, gameState, hostPin) {

    // Send initial state to the connecting client (public view)
    socket.emit('game-update', getPublicGameState(gameState));
    socket.emit('buzzer-status', { enabled: gameState.buzzerEnabled });
    socket.emit('queue-update', gameState.buzzerQueue);

    // --- GET GAME STATE ---
    socket.on('get-game-state', safeHandler(socket, () => {
        if (isHostAuthenticated(socket)) {
            socket.emit('game-update', gameState);
        } else {
            socket.emit('game-update', getPublicGameState(gameState));
        }
        socket.emit('buzzer-status', { enabled: gameState.buzzerEnabled });
        socket.emit('queue-update', gameState.buzzerQueue);
    }));

    // ─── HOST AUTHENTICATION ──────────────────────────────────
    socket.on('host-authenticate', safeHandler(socket, (data) => {
        // Rate limit: max 5 auth attempts per 60 seconds
        if (!rateLimiter.check(socket.id, 'auth', 5, 60000)) {
            return socket.emit('host-auth-result', {
                success: false,
                error: 'Too many attempts. Try again later.'
            });
        }

        const validation = validatePayload(data, {
            pin: { type: 'string', required: true, maxLength: 100 }
        });

        if (!validation.valid) {
            return socket.emit('host-auth-result', {
                success: false,
                error: 'Invalid request'
            });
        }

        if (data.pin === hostPin) {
            socket.isHost = true;
            socket.join('host-room');
            socket.emit('host-auth-result', { success: true });
            // Send full state to authenticated host
            socket.emit('game-update', gameState);
            console.log(`Host authenticated: ${socket.id}`);
        } else {
            socket.emit('host-auth-result', {
                success: false,
                error: 'Incorrect PIN. Access denied.'
            });
            console.warn(`Failed host auth attempt from: ${socket.id}`);
        }
    }));

    // --- JOIN TEAM ---
    socket.on('join-team', safeHandler(socket, (data) => {
        // Rate limit: max 3 join attempts per 10 seconds
        if (!rateLimiter.check(socket.id, 'join', 3, 10000)) {
            return socket.emit('error', { message: 'Too many join attempts. Please wait.' });
        }

        // Validate payload
        const validation = validatePayload(data, {
            teamName: { type: 'string', required: true, maxLength: 50 }
        });
        if (!validation.valid) {
            return socket.emit('error', { message: validation.error });
        }

        // Sanitize team name
        const cleanName = sanitizeString(data.teamName, 50);
        if (!cleanName) {
            return socket.emit('error', { message: 'Invalid team name' });
        }

        // Validate allowed characters
        if (!isValidTeamName(cleanName)) {
            return socket.emit('error', { message: 'Team name contains invalid characters' });
        }

        gameState.teams[socket.id] = {
            id: socket.id,
            name: cleanName,
            score: 0,
            totalScore: 0
        };

        socket.join('game-room');

        // Broadcast updated game state (public view to all, full state to hosts)
        const publicState = getPublicGameState(gameState);
        io.emit('game-update', publicState);

        // Also send full state to host sockets
        io.to('host-room').emit('game-update', gameState);

        console.log(`Team joined: ${cleanName} (${socket.id})`);
    }));

    // --- BUZZER PRESS ---
    socket.on('buzzer-press', safeHandler(socket, (data) => {
        if (!gameState.buzzerEnabled) return;

        // Rate limit: max 5 buzzes per 3 seconds
        if (!rateLimiter.check(socket.id, 'buzzer', 5, 3000)) {
            return socket.emit('error', { message: 'Buzzer rate limited. Slow down.' });
        }

        // Validate payload
        const validation = validatePayload(data, {
            clientTimestamp: { type: 'number', required: true, min: 0, max: Date.now() + 60000 }
        });
        if (!validation.valid) {
            return socket.emit('error', { message: 'Invalid buzzer data' });
        }

        const serverTimestamp = Date.now();
        const team = gameState.teams[socket.id];

        if (team) {
            // Prevent duplicate buzzes
            const alreadyBuzzed = gameState.buzzerQueue.some(t => t.teamId === socket.id);
            if (alreadyBuzzed) return;

            addToQueue(gameState.buzzerQueue, {
                teamId: team.id,
                name: team.name,
                timestamp: serverTimestamp,
                clientTimestamp: data.clientTimestamp
            });

            // Broadcast to ALL connected clients (including host)
            io.emit('queue-update', gameState.buzzerQueue);
        }
    }));

    // --- HOST CONTROLS (all require host authentication) ──────

    socket.on('host-enable-buzzer', safeHandler(socket, () => {
        if (!isHostAuthenticated(socket)) {
            return socket.emit('error', { message: 'Unauthorized: host access required' });
        }
        gameState.buzzerEnabled = true;
        io.emit('buzzer-status', { enabled: true });
    }));

    socket.on('host-disable-buzzer', safeHandler(socket, () => {
        if (!isHostAuthenticated(socket)) {
            return socket.emit('error', { message: 'Unauthorized: host access required' });
        }
        gameState.buzzerEnabled = false;
        io.emit('buzzer-status', { enabled: false });
    }));

    socket.on('host-reset-buzzer', safeHandler(socket, () => {
        if (!isHostAuthenticated(socket)) {
            return socket.emit('error', { message: 'Unauthorized: host access required' });
        }
        gameState.buzzerEnabled = false;
        gameState.buzzerQueue = [];
        gameState.activeTeam = null;
        io.emit('game-reset');
        io.emit('queue-update', []);
        io.emit('buzzer-status', { enabled: false });
    }));

    // End question: no points, clear queue
    socket.on('host-end-question', safeHandler(socket, () => {
        if (!isHostAuthenticated(socket)) {
            return socket.emit('error', { message: 'Unauthorized: host access required' });
        }
        gameState.buzzerEnabled = false;
        gameState.buzzerQueue = [];
        gameState.activeTeam = null;
        io.emit('game-reset');
        io.emit('queue-update', []);
        io.emit('buzzer-status', { enabled: false });
        console.log('Question ended by host (no points awarded)');
    }));

    socket.on('host-pass-answer', safeHandler(socket, () => {
        if (!isHostAuthenticated(socket)) {
            return socket.emit('error', { message: 'Unauthorized: host access required' });
        }
        if (gameState.buzzerQueue.length > 0) {
            const passedTeam = gameState.buzzerQueue.shift(); // Remove rank 1
            console.log(`Passed: ${passedTeam.name}`);
            io.emit('queue-update', gameState.buzzerQueue);
        }
    }));

    socket.on('host-correct-answer', safeHandler(socket, (data) => {
        if (!isHostAuthenticated(socket)) {
            return socket.emit('error', { message: 'Unauthorized: host access required' });
        }

        // Validate points payload
        const validation = validatePayload(data, {
            points: { type: 'number', required: false, min: 1, max: 100 }
        });
        if (!validation.valid) {
            return socket.emit('error', { message: validation.error });
        }

        const activeQueueItem = gameState.buzzerQueue[0];
        if (activeQueueItem) {
            const teamId = activeQueueItem.teamId;
            if (gameState.teams[teamId]) {
                const awarded = (data && typeof data.points === 'number') ? data.points : 10;
                gameState.teams[teamId].score += awarded;
                gameState.teams[teamId].totalScore += awarded;

                // Clear queue & disable buzzer after correct answer
                gameState.buzzerQueue = [];
                gameState.buzzerEnabled = false;
                gameState.activeTeam = null;

                io.emit('score-update', gameState.teams);
                io.emit('queue-update', []);
                io.emit('buzzer-status', { enabled: false });
                io.emit('game-reset');
                console.log(`Correct! ${gameState.teams[teamId].name} awarded ${awarded} points`);
            }
        }
    }));

    // --- DISCONNECT ---
    socket.on('disconnect', () => {
        // Clean up rate limiter data
        rateLimiter.cleanup(socket.id);

        const team = gameState.teams[socket.id];
        if (team) {
            console.log(`Team disconnected: ${team.name} (${socket.id})`);
            // Remove from queue if present
            const queueIndex = gameState.buzzerQueue.findIndex(t => t.teamId === socket.id);
            if (queueIndex !== -1) {
                gameState.buzzerQueue.splice(queueIndex, 1);
                io.emit('queue-update', gameState.buzzerQueue);
            }
            // Mark as disconnected but keep score
            gameState.teams[socket.id].disconnected = true;
            io.emit('game-update', getPublicGameState(gameState));
            io.to('host-room').emit('game-update', gameState);
        } else {
            console.log('Client disconnected:', socket.id);
        }
    });
}

module.exports = { registerSocketHandlers };
