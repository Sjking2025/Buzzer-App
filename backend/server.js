const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const { initializeGameState } = require('./gameState');
const { registerSocketHandlers } = require('./socketHandlers');

const app = express();
const server = http.createServer(app);

// ─── Security: Environment Config ─────────────────────────────
const HOST_PIN = process.env.HOST_PIN || 'ADMIN2025';
const NODE_ENV = process.env.NODE_ENV || 'development';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173').split(',').map(o => o.trim());

// ─── Security: Helmet HTTP Headers ────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false, // Disabled — frontend is on a separate origin
  crossOriginEmbedderPolicy: false,
}));

// ─── Security: CORS — Restricted Origins ──────────────────────
app.use(cors({
  origin: function (origin, callback) {
    // Allow requests with no origin (mobile apps, curl, health checks)
    if (!origin) return callback(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true
}));

app.use(express.json());

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Root endpoint
app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'buzzer-app-backend' });
});

// ─── Initialize Socket.io ─────────────────────────────────────
const io = new Server(server, {
  cors: {
    origin: ALLOWED_ORIGINS,
    methods: ['GET', 'POST'],
    credentials: true
  },
  transports: ['polling', 'websocket'],
  allowEIO3: true
});

// Initialize Game State
const gameState = initializeGameState();

// Register Socket Handlers (pass HOST_PIN for server-side auth)
io.on('connection', (socket) => {
  console.log('New client connected:', socket.id);
  registerSocketHandlers(io, socket, gameState, HOST_PIN);
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on 0.0.0.0:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
  console.log(`Allowed origins: ${ALLOWED_ORIGINS.join(', ')}`);
  if (NODE_ENV === 'development') {
    console.log(`Host PIN (dev only): ${HOST_PIN}`);
  }
});

// Handle Railway SIGTERM gracefully
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  server.close(() => {
    console.log('Server closed.');
    process.exit(0);
  });
});
