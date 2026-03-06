/**
 * security.js — Centralized security utilities for Buzzer App
 * 
 * Provides: input sanitization, payload validation, rate limiting,
 * and host authentication helpers.
 */

// ─── Input Sanitization ───────────────────────────────────────

/**
 * Strips HTML tags, trims whitespace, and enforces max length.
 * Returns null if the result is empty.
 */
function sanitizeString(str, maxLength = 50) {
    if (typeof str !== 'string') return null;

    // Strip HTML tags
    let clean = str.replace(/<[^>]*>/g, '');

    // Remove potentially dangerous characters (control chars, null bytes)
    clean = clean.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');

    // Trim whitespace
    clean = clean.trim();

    // Enforce max length
    if (clean.length > maxLength) {
        clean = clean.substring(0, maxLength);
    }

    // Return null if empty after sanitization
    return clean.length > 0 ? clean : null;
}

/**
 * Validates that a team name contains only safe characters:
 * alphanumeric, spaces, hyphens, underscores, dots, and common symbols.
 */
function isValidTeamName(name) {
    if (typeof name !== 'string') return false;
    // Allow letters (incl unicode), digits, spaces, hyphens, underscores, dots, apostrophes
    const SAFE_NAME_REGEX = /^[\p{L}\p{N}\s\-_.'!@#&]+$/u;
    return SAFE_NAME_REGEX.test(name) && name.trim().length >= 1 && name.trim().length <= 50;
}

// ─── Payload Validation ───────────────────────────────────────

/**
 * Validates a socket event payload against a schema.
 * Schema format: { fieldName: { type: 'string'|'number'|'boolean', required: true|false, min: N, max: N } }
 * Returns { valid: boolean, error: string|null }
 */
function validatePayload(data, schema) {
    if (typeof data !== 'object' || data === null) {
        return { valid: false, error: 'Payload must be an object' };
    }

    for (const [field, rules] of Object.entries(schema)) {
        const value = data[field];

        // Check required fields
        if (rules.required && (value === undefined || value === null)) {
            return { valid: false, error: `Missing required field: ${field}` };
        }

        // Skip optional fields that are not present
        if (value === undefined || value === null) continue;

        // Type check
        if (rules.type && typeof value !== rules.type) {
            return { valid: false, error: `Field '${field}' must be of type ${rules.type}` };
        }

        // Number range checks
        if (rules.type === 'number') {
            if (rules.min !== undefined && value < rules.min) {
                return { valid: false, error: `Field '${field}' must be >= ${rules.min}` };
            }
            if (rules.max !== undefined && value > rules.max) {
                return { valid: false, error: `Field '${field}' must be <= ${rules.max}` };
            }
            if (!Number.isFinite(value)) {
                return { valid: false, error: `Field '${field}' must be a finite number` };
            }
        }

        // String length checks
        if (rules.type === 'string') {
            if (rules.maxLength !== undefined && value.length > rules.maxLength) {
                return { valid: false, error: `Field '${field}' exceeds max length of ${rules.maxLength}` };
            }
        }
    }

    return { valid: true, error: null };
}

// ─── Rate Limiter ─────────────────────────────────────────────

/**
 * In-memory per-socket rate limiter.
 * Tracks event counts per socket + event type within a sliding window.
 */
class RateLimiter {
    constructor() {
        // Map<socketId, Map<eventType, { timestamps: number[] }>>
        this.store = new Map();
    }

    /**
     * Check if a socket is allowed to perform an action.
     * @param {string} socketId - The socket's ID
     * @param {string} eventType - Event category (e.g., 'buzzer', 'join')
     * @param {number} maxAttempts - Max attempts allowed in the window
     * @param {number} windowMs - Time window in milliseconds
     * @returns {boolean} true if allowed, false if rate-limited
     */
    check(socketId, eventType, maxAttempts, windowMs) {
        const now = Date.now();

        if (!this.store.has(socketId)) {
            this.store.set(socketId, new Map());
        }

        const socketStore = this.store.get(socketId);

        if (!socketStore.has(eventType)) {
            socketStore.set(eventType, { timestamps: [] });
        }

        const record = socketStore.get(eventType);

        // Remove expired timestamps
        record.timestamps = record.timestamps.filter(t => now - t < windowMs);

        // Check if under limit
        if (record.timestamps.length >= maxAttempts) {
            return false;
        }

        // Record this attempt
        record.timestamps.push(now);
        return true;
    }

    /**
     * Clean up data for a disconnected socket.
     */
    cleanup(socketId) {
        this.store.delete(socketId);
    }
}

// ─── Host Authentication ──────────────────────────────────────

/**
 * Check if a socket has been authenticated as host.
 */
function isHostAuthenticated(socket) {
    return socket.isHost === true;
}

// ─── Exports ──────────────────────────────────────────────────

const rateLimiter = new RateLimiter();

module.exports = {
    sanitizeString,
    isValidTeamName,
    validatePayload,
    rateLimiter,
    isHostAuthenticated
};
