/**
 * Auth Route - Fastify Plugin
 * Authentication endpoints with 2FA, sessions, and password reset
 */

import { FastifyPluginAsync } from 'fastify';
import { hashPassword, comparePassword, needsRehash } from '../utils/auth';
import { requireAuthFastify } from '../middleware/auth';
import { SecurityService } from '../services/SecurityService';
import { platformEmailService } from '../services/PlatformEmailService';
import { prisma } from '../utils/prisma';
import { Logger } from '../utils/logger';
import { PermissionService } from '../services/PermissionService';
import { z } from 'zod';
import { profilePreferencesSchema } from '../schemas/profilePreferences';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { redisClient } from '../utils/redis';
import { getPublicUploadsDir } from '../utils/uploadPaths';

function stripSensitiveUserFields<T extends Record<string, any>>(user: T) {
    const {
        passwordHash: _passwordHash,
        twoFactorSecret: _twoFactorSecret,
        twoFactorBackupCodes: _twoFactorBackupCodes,
        resetToken: _resetToken,
        resetTokenExpiry: _resetTokenExpiry,
        ...safeUser
    } = user;
    return safeUser;
}

// Schemas
const registerSchema = z.object({
    email: z.string().email(),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    fullName: z.string().min(2, 'Full name is required')
});

const loginSchema = z.object({
    email: z.string().email(),
    password: z.string(),
    token: z.string().optional() // Optional 2FA token
});

const resetPasswordSchema = z.object({
    token: z.string(),
    newPassword: z.string().min(8, 'Password must be at least 8 characters')
});

const changePasswordSchema = z.object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string()
        .min(8, 'Password must be at least 8 characters')
        .regex(/[a-zA-Z]/, 'Password must contain at least one letter')
        .regex(/[0-9]/, 'Password must contain at least one number'),
    confirmPassword: z.string()
}).refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword']
});

// Simple in-memory rate limiter as fallback if Redis is unavailable.
const loginAttempts = new Map<string, { count: number; firstAttempt: number }>();
const WINDOW_MS = 60 * 60 * 1000; // 1 hour
const MAX_FAILED_ATTEMPTS_PER_IDENTITY = 10;
const MAX_FAILED_ATTEMPTS_PER_IP = 50;
const MAX_MAP_SIZE = 10_000; // Cap to prevent unbounded memory growth
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000; // Cleanup every 10 minutes

function normalizeLoginEmail(email: string): string {
    return email.trim().toLowerCase();
}

function hashLoginIdentity(email: string): string {
    return crypto.createHash('sha256').update(normalizeLoginEmail(email)).digest('hex');
}

function getLoginThrottleKeys(ip: string, email: string): { ipKey: string; identityKey: string } {
    const emailHash = hashLoginIdentity(email);
    return {
        ipKey: `login:failed:ip:${ip}`,
        identityKey: `login:failed:identity:${ip}:${emailHash}`,
    };
}

/**
 * Periodically clean up expired entries from the in-memory rate limit map.
 * Prevents memory leak when Redis is unavailable for extended periods.
 */
function cleanupExpiredEntries(): void {
    const now = Date.now();
    let cleaned = 0;

    for (const [ip, record] of loginAttempts) {
        if (now - record.firstAttempt > WINDOW_MS) {
            loginAttempts.delete(ip);
            cleaned++;
        }
    }

    if (cleaned > 0) {
        Logger.debug('Rate limit cleanup completed', { entriesRemoved: cleaned, remaining: loginAttempts.size });
    }
}

// Start cleanup interval (runs in background)
const cleanupInterval = setInterval(cleanupExpiredEntries, CLEANUP_INTERVAL_MS);

// Ensure cleanup interval is cleared on process exit (prevents test hangs)
if (typeof process !== 'undefined') {
    process.on('beforeExit', () => clearInterval(cleanupInterval));
}

/**
 * Check if a throttle key is currently rate limited (without incrementing).
 * Returns true if allowed to attempt login, false if blocked.
 */
function isThrottleKeyAllowedFallback(key: string, maxAttempts: number): boolean {
    const now = Date.now();
    const record = loginAttempts.get(key);

    if (!record) return true; // No record = allowed

    // Window expired, reset
    if (now - record.firstAttempt > WINDOW_MS) {
        loginAttempts.delete(key);
        return true;
    }

    // Check if at limit
    return record.count < maxAttempts;
}

/**
 * Increment failed login counter for a throttle key.
 * Enforces MAX_MAP_SIZE cap to prevent unbounded memory growth.
 */
function incrementFailedLoginFallback(key: string): void {
    const now = Date.now();
    const record = loginAttempts.get(key);

    if (!record) {
        // Enforce size cap before adding new entry
        if (loginAttempts.size >= MAX_MAP_SIZE) {
            // Remove oldest entries (first 10% or at least 100)
            const toRemove = Math.max(100, Math.floor(MAX_MAP_SIZE * 0.1));
            let removed = 0;
            for (const key of loginAttempts.keys()) {
                if (removed >= toRemove) break;
                loginAttempts.delete(key);
                removed++;
            }
            Logger.warn('Rate limit map size cap reached, evicted oldest entries', {
                evicted: removed,
                remaining: loginAttempts.size
            });
        }
        loginAttempts.set(key, { count: 1, firstAttempt: now });
        return;
    }

    // Window expired, reset
    if (now - record.firstAttempt > WINDOW_MS) {
        loginAttempts.set(key, { count: 1, firstAttempt: now });
        return;
    }

    record.count++;
}

/**
 * Check if the login attempt is allowed for both the coarse IP bucket and the
 * finer-grained IP+email identity bucket.
 * Returns true if allowed, false if blocked by rate limit.
 */
async function isLoginAllowed(ip: string, email: string): Promise<boolean> {
    const { ipKey, identityKey } = getLoginThrottleKeys(ip, email);

    try {
        const [ipCount, identityCount] = await Promise.all([
            redisClient.get(ipKey),
            redisClient.get(identityKey),
        ]);

        const isIpAllowed = !ipCount || parseInt(ipCount, 10) < MAX_FAILED_ATTEMPTS_PER_IP;
        const isIdentityAllowed = !identityCount || parseInt(identityCount, 10) < MAX_FAILED_ATTEMPTS_PER_IDENTITY;
        return isIpAllowed && isIdentityAllowed;
    } catch (error) {
        Logger.warn('Rate limit check fallback to memory', { error });
        return isThrottleKeyAllowedFallback(ipKey, MAX_FAILED_ATTEMPTS_PER_IP)
            && isThrottleKeyAllowedFallback(identityKey, MAX_FAILED_ATTEMPTS_PER_IDENTITY);
    }
}

/**
 * Increment failed login counters in Redis.
 */
async function incrementFailedLogin(ip: string, email: string): Promise<void> {
    const windowSeconds = 60 * 60; // 1 hour
    const { ipKey, identityKey } = getLoginThrottleKeys(ip, email);

    try {
        const [ipCount, identityCount] = await Promise.all([
            redisClient.incr(ipKey),
            redisClient.incr(identityKey),
        ]);

        const expirations: Promise<number>[] = [];
        if (ipCount === 1) {
            expirations.push(redisClient.expire(ipKey, windowSeconds));
        }
        if (identityCount === 1) {
            expirations.push(redisClient.expire(identityKey, windowSeconds));
        }
        if (expirations.length > 0) {
            await Promise.all(expirations);
        }
    } catch (error) {
        Logger.warn('Failed login increment fallback to memory', { error });
        incrementFailedLoginFallback(ipKey);
        incrementFailedLoginFallback(identityKey);
    }
}

function detectImageType(buffer: Buffer): { ext: string; mime: string } | null {
    if (buffer.length < 12) return null;

    // JPEG
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        return { ext: '.jpg', mime: 'image/jpeg' };
    }
    // PNG
    if (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
    ) {
        return { ext: '.png', mime: 'image/png' };
    }
    // GIF
    if (
        buffer[0] === 0x47 &&
        buffer[1] === 0x49 &&
        buffer[2] === 0x46 &&
        buffer[3] === 0x38
    ) {
        return { ext: '.gif', mime: 'image/gif' };
    }
    // WEBP (RIFF....WEBP)
    if (
        buffer[0] === 0x52 &&
        buffer[1] === 0x49 &&
        buffer[2] === 0x46 &&
        buffer[3] === 0x46 &&
        buffer[8] === 0x57 &&
        buffer[9] === 0x45 &&
        buffer[10] === 0x42 &&
        buffer[11] === 0x50
    ) {
        return { ext: '.webp', mime: 'image/webp' };
    }

    return null;
}

const authRoutes: FastifyPluginAsync = async (fastify) => {
    // Ensure upload directory exists
    const uploadDir = getPublicUploadsDir();
    if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
    }

    // REGISTER
    fastify.post('/register', async (request, reply) => {
        try {
            const parsed = registerSchema.safeParse(request.body);
            if (!parsed.success) {
                return reply.code(400).send({ error: parsed.error.issues[0].message });
            }
            const { email: rawEmail, password, fullName } = parsed.data;
            const email = rawEmail.trim().toLowerCase();

            // Check if this is the first user (superadmin bootstrap - always allowed)
            const userCount = await prisma.user.count();
            const isSuperAdmin = userCount === 0;

            // If not the first user, check if registrations are enabled
            if (!isSuperAdmin) {
                const platformSettings = await prisma.platformSettings.findUnique({
                    where: { key: 'default' }
                });

                // Default to enabled if no settings exist, but check if explicitly disabled
                if (platformSettings && !platformSettings.registrationEnabled) {
                    return reply.code(403).send({ error: 'New registrations are currently disabled' });
                }
            }

            const existingUser = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
            if (existingUser) return reply.code(400).send({ error: 'User already exists' });

            const passwordHash = await hashPassword(password);

            let user;
            try {
                user = await prisma.user.create({
                    data: { email, passwordHash, fullName, isSuperAdmin }
                });
            } catch (createError: any) {
                // Handle race condition: concurrent registration with same email
                if (createError.code === 'P2002') {
                    return reply.code(400).send({ error: 'User already exists' });
                }
                throw createError;
            }

            const { accessToken, refreshToken } = await SecurityService.createSession(
                user.id, request.ip, request.headers['user-agent'] as string
            );
            return { token: accessToken, refreshToken, user: { id: user.id, email: user.email, fullName: user.fullName, avatarUrl: user.avatarUrl, isSuperAdmin: user.isSuperAdmin } };
        } catch (error) {
            Logger.error('Register error', { error });
            return reply.code(500).send({ error: 'Internal server error' });
        }
    });

    // LOGIN
    fastify.post('/login', async (request, reply) => {
        try {
            const ip = request.ip;

            const parsed = loginSchema.safeParse(request.body);
            if (!parsed.success) {
                return reply.code(400).send({ error: parsed.error.issues[0].message });
            }
            const { email: rawEmail, password, token: twoFactorToken } = parsed.data;
            const email = rawEmail.trim();

            // Check if this login identity or the source IP is currently rate limited.
            if (!(await isLoginAllowed(ip, email))) {
                return reply.code(429).send({ error: 'Too many login attempts, please try again later.' });
            }

            const user = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
            if (!user) {
                // Increment failed attempt counter - only on actual failed login
                await incrementFailedLogin(ip, email);
                return reply.code(401).send({ error: 'Invalid credentials' });
            }

            const isValid = await comparePassword(password, user.passwordHash);
            if (!isValid) {
                // Increment failed attempt counter - only on actual failed login
                await incrementFailedLogin(ip, email);
                return reply.code(401).send({ error: 'Invalid credentials' });
            }

            // Transparently upgrade legacy bcrypt hashes to Argon2id on successful login
            if (needsRehash(user.passwordHash)) {
                hashPassword(password)
                    .then((upgradedHash) => prisma.user.update({ where: { id: user.id }, data: { passwordHash: upgradedHash } }))
                    .catch((rehashErr) => Logger.warn('Failed to rehash legacy password', { userId: user.id, error: rehashErr }));
            }

            // 2FA Check (successful password, check 2FA if enabled)
            if (user.isTwoFactorEnabled) {
                if (!twoFactorToken) {
                    // Why 401 + requireTwoFactor: returning 200 with requireTwoFactor
                    // leaks that the email/password combo is valid, enabling enumeration.
                    return reply.code(401).send({ requireTwoFactor: true });
                }
                if (!user.twoFactorSecret) {
                    Logger.error('2FA enabled without a configured secret', { userId: user.id });
                    return reply.code(401).send({ error: 'Invalid 2FA configuration' });
                }

                const isTokenValid = SecurityService.verifyTwoFactorToken(twoFactorToken, user.twoFactorSecret)
                    || await SecurityService.redeemBackupCode(user.id, twoFactorToken, user.twoFactorBackupCodes);
                if (!isTokenValid) {
                    // Increment failed attempt counter for bad 2FA
                    await incrementFailedLogin(ip, email);
                    return reply.code(401).send({ error: 'Invalid 2FA code' });
                }
            }

            // Successful login - no rate limit increment!
            const { accessToken, refreshToken } = await SecurityService.createSession(user.id, ip, request.headers['user-agent'] as string);

            return {
                token: accessToken,
                refreshToken,
                user: { id: user.id, email: user.email, fullName: user.fullName, avatarUrl: user.avatarUrl, isSuperAdmin: user.isSuperAdmin, timezone: user.timezone, dateFormat: user.dateFormat, timeFormat: user.timeFormat }
            };
        } catch (error) {
            Logger.error('Login error', { error });
            return reply.code(500).send({ error: 'Internal server error' });
        }
    });

    // ME (Protected)
    fastify.get('/me', { preHandler: requireAuthFastify }, async (request, reply) => {
        try {
            const userId = request.user!.id;
            const user = await prisma.user.findUnique({
                where: { id: userId },
                include: { accounts: true }
            });
            if (!user) return reply.code(404).send({ error: 'User not found' });
            const safeUser = stripSensitiveUserFields(user);

            // If valid account context, resolve permissions
            const accountId = request.accountId;
            let permissions = {};
            if (accountId) {
                permissions = await PermissionService.resolvePermissions(userId, accountId);
            }

            return { ...safeUser, permissions };
        } catch (error) {
            Logger.error('GET /me error', { error });
            return reply.code(500).send({ error: 'Internal server error' });
        }
    });

    // UPDATE PROFILE
    fastify.put('/me', { preHandler: requireAuthFastify }, async (request, reply) => {
        try {
            const userId = request.user!.id;
            const { fullName, shiftStart, shiftEnd, emailSignature } = request.body as any;
            const preferences = profilePreferencesSchema.safeParse(request.body);
            if (!preferences.success) {
                return reply.code(400).send({ error: 'Invalid date and time preferences' });
            }

            // Why: explicit whitelist prevents mass-assignment if new sensitive fields are added to User model
            const data: Record<string, unknown> = {};
            Object.assign(data, preferences.data);
            if (fullName !== undefined) data.fullName = fullName;
            if (shiftStart !== undefined) data.shiftStart = shiftStart;
            if (shiftEnd !== undefined) data.shiftEnd = shiftEnd;
            if (emailSignature !== undefined) data.emailSignature = emailSignature;

            const updatedUser = await prisma.user.update({
                where: { id: userId },
                data
            });
            return stripSensitiveUserFields(updatedUser);
        } catch (error) {
            Logger.error('Update profile error', { error });
            return reply.code(500).send({ error: 'Failed to update profile' });
        }
    });

    // UPLOAD AVATAR
    // Why max 5MB: avatars are small images; unbounded uploads can OOM the server
    // when toBuffer() loads the entire file into memory.
    const MAX_AVATAR_SIZE = 5 * 1024 * 1024; // 5 MB
    fastify.post('/upload-avatar', { preHandler: requireAuthFastify }, async (request, reply) => {
        try {
            const userId = request.user!.id;
            const data = await request.file({ limits: { fileSize: MAX_AVATAR_SIZE } });
            if (!data) return reply.code(400).send({ error: 'No file uploaded' });

            const fileBuffer = await data.toBuffer();

            // Check if file was truncated (exceeded size limit)
            if ((data as any).file?.truncated) {
                return reply.code(400).send({ error: 'File too large. Maximum avatar size is 5MB.' });
            }

            const detected = detectImageType(fileBuffer);
            if (!detected) {
                return reply.code(400).send({ error: 'Only image files are allowed!' });
            }

            const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
            const filename = 'avatar-' + uniqueSuffix + detected.ext;
            const filePath = path.join(uploadDir, filename);

            await fs.promises.writeFile(filePath, fileBuffer);

            const avatarUrl = `/uploads/${filename}`;
            await prisma.user.update({ where: { id: userId }, data: { avatarUrl } });
            return { avatarUrl };
        } catch (error) {
            Logger.error('Upload error', { error });
            return reply.code(500).send({ error: 'Failed to upload avatar' });
        }
    });

    // FORGOT PASSWORD
    fastify.post('/forgot-password', async (request, reply) => {
        try {
            const { email: rawEmail } = (request.body || {}) as { email?: string };
            if (!rawEmail || typeof rawEmail !== 'string' || !rawEmail.trim()) {
                return reply.code(400).send({ error: 'Email is required' });
            }
            const email = rawEmail.trim();

            const user = (await prisma.user.findUnique({ where: { email } }))
                || (await prisma.user.findUnique({ where: { email: email.toLowerCase() } }))
                || (typeof prisma.user.findFirst === 'function'
                    ? await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } })
                    : null);
            if (!user) {
                return { message: 'If an account exists, a reset link has been sent.' };
            }

            const resetToken = crypto.randomBytes(32).toString('hex');
            const resetTokenExpiry = new Date(Date.now() + 3600000);

            // Why hash: storing the token in plaintext means a DB leak gives
            // attackers password-reset capability. Hashing prevents this.
            const hashedResetToken = crypto.createHash('sha256').update(resetToken).digest('hex');

            await prisma.user.update({
                where: { id: user.id },
                data: { resetToken: hashedResetToken, resetTokenExpiry }
            });

            // Why no email param: including the email in the URL leaks it into
            // browser history, server logs, and referrer headers.
            const resetLink = `${process.env.CLIENT_URL || 'http://localhost:5173'}/reset-password?token=${resetToken}`;

            const sent = await platformEmailService.sendPlatformEmail(
                user.email, 'Password Reset Request',
                `<p>You requested a password reset. Click <a href="${resetLink}">here</a> to reset your password.</p>`,
                { textContent: `You requested a password reset. Reset your password: ${resetLink}` }
            );
            if (!sent.success) Logger.error('Password reset email could not be sent', { userId: user.id, error: sent.error });

            return { message: 'If an account exists, a reset link has been sent.' };
        } catch (error) {
            Logger.error('Forgot password error', { error });
            return reply.code(500).send({ error: 'Internal server error' });
        }
    });

    // RESET PASSWORD
    fastify.post('/reset-password', async (request, reply) => {
        try {
            const parsed = resetPasswordSchema.safeParse(request.body);
            if (!parsed.success) {
                return reply.code(400).send({ error: parsed.error.issues[0].message });
            }
            const { token, newPassword } = parsed.data;

            // Hash the incoming token to compare against stored hash
            const hashedToken = crypto.createHash('sha256').update(token).digest('hex');

            const user = await prisma.user.findFirst({
                where: {
                    resetToken: hashedToken,
                    resetTokenExpiry: { gte: new Date() }
                }
            });
            if (!user || !user.resetToken || user.resetToken !== hashedToken || !user.resetTokenExpiry || user.resetTokenExpiry < new Date()) {
                return reply.code(400).send({ error: 'Invalid or expired token' });
            }

            const passwordHash = await hashPassword(newPassword);
            await prisma.$transaction(async (tx) => {
                await tx.user.update({
                    where: { id: user.id },
                    data: { passwordHash, resetToken: null, resetTokenExpiry: null }
                });
                // Revoke all active refresh tokens so stolen sessions cannot persist after password reset
                await tx.refreshToken.updateMany({
                    where: { userId: user.id, revokedAt: null },
                    data: { revokedAt: new Date() }
                });
            });

            return { message: 'Password has been reset successfully' };
        } catch (error) {
            Logger.error('Reset password error', { error });
            return reply.code(500).send({ error: 'Internal server error' });
        }
    });

    // CHANGE PASSWORD (Authenticated)
    fastify.post('/change-password', { preHandler: requireAuthFastify }, async (request, reply) => {
        try {
            const parsed = changePasswordSchema.safeParse(request.body);
            if (!parsed.success) {
                return reply.code(400).send({ error: parsed.error.issues[0].message });
            }
            const { currentPassword, newPassword } = parsed.data;
            const userId = request.user!.id;

            const user = await prisma.user.findUnique({ where: { id: userId } });
            if (!user) {
                return reply.code(404).send({ error: 'User not found' });
            }

            // Verify current password
            const isCurrentValid = await comparePassword(currentPassword, user.passwordHash);
            if (!isCurrentValid) {
                return reply.code(401).send({ error: 'Current password is incorrect' });
            }

            // Ensure new password is different from current
            const isSamePassword = await comparePassword(newPassword, user.passwordHash);
            if (isSamePassword) {
                return reply.code(400).send({ error: 'New password cannot be the same as current password' });
            }

            // Hash and save new password + revoke sessions atomically
            const newPasswordHash = await hashPassword(newPassword);
            await prisma.$transaction(async (tx) => {
                await tx.user.update({
                    where: { id: userId },
                    data: { passwordHash: newPasswordHash }
                });

                // Why: existing JWTs remain valid until expiry. Revoking all refresh
                // tokens forces re-login, closing any stolen sessions.
                await tx.refreshToken.updateMany({
                    where: { userId, revokedAt: null },
                    data: { revokedAt: new Date() }
                });
            });

            Logger.info('Password changed successfully', { userId });
            return { message: 'Password changed successfully' };
        } catch (error) {
            Logger.error('Change password error', { error });
            return reply.code(500).send({ error: 'Internal server error' });
        }
    });

    // 2FA SETUP
    fastify.post('/2fa/setup', { preHandler: requireAuthFastify }, async (request, reply) => {
        try {
            const user = await prisma.user.findUnique({ where: { id: request.user!.id } });
            if (!user) return reply.code(404).send({ error: 'User not found' });
            const { secret, qrCodeUrl } = await SecurityService.generateTwoFactorSecret(user);
            return { secret, qrCodeUrl };
        } catch (error) {
            Logger.error('2FA setup error', { error });
            return reply.code(500).send({ error: 'Internal server error' });
        }
    });

    // 2FA VERIFY & ENABLE
    fastify.post('/2fa/verify', { preHandler: requireAuthFastify }, async (request, reply) => {
        try {
            const { token, secret } = (request.body || {}) as { token?: string; secret?: string };
            if (!token || typeof token !== 'string' || !secret || typeof secret !== 'string' || secret.trim().length < 16) {
                return reply.code(400).send({ error: 'Valid 2FA token and secret are required' });
            }
            const existing = await prisma.user.findUnique({
                where: { id: request.user!.id },
                select: { isTwoFactorEnabled: true }
            });
            if (!existing) return reply.code(404).send({ error: 'User not found' });
            if (existing.isTwoFactorEnabled) {
                return reply.code(409).send({ error: 'Two-factor authentication is already enabled' });
            }
            const isValid = SecurityService.verifyTwoFactorToken(token.trim(), secret.trim());
            if (!isValid) return reply.code(400).send({ error: 'Invalid token' });
            const backupCodes = await SecurityService.enableTwoFactor(request.user!.id, secret.trim());
            return { message: '2FA enabled successfully', backupCodes };
        } catch (error) {
            Logger.error('2FA verify error', { error });
            return reply.code(500).send({ error: 'Internal server error' });
        }
    });

    // REFRESH TOKEN
    fastify.post('/refresh', async (request, reply) => {
        try {
            const { refreshToken } = request.body as { refreshToken?: string };
            if (!refreshToken) return reply.code(400).send({ error: 'Refresh token required' });
            const tokens = await SecurityService.refreshSession(refreshToken, request.ip, request.headers['user-agent'] as string);
            return tokens;
        } catch (error) {
            return reply.code(401).send({ error: 'Invalid or expired refresh token' });
        }
    });

    // REVOKE SESSION (LOGOUT)
    fastify.post('/revoke', { preHandler: requireAuthFastify }, async (request, reply) => {
        try {
            const { refreshToken } = request.body as { refreshToken?: string };
            if (refreshToken) {
                // Why: verify the token belongs to the requesting user to prevent cross-user session revocation
                const hashedToken = crypto.createHash('sha256').update(refreshToken).digest('hex');
                const tokenRecord = await prisma.refreshToken.findUnique({ where: { token: hashedToken } });

                if (!tokenRecord || tokenRecord.userId !== request.user!.id) {
                    return reply.code(403).send({ error: 'Token does not belong to this user' });
                }

                await prisma.refreshToken.update({
                    where: { id: tokenRecord.id },
                    data: { revokedAt: new Date() }
                });
            }
            return { message: 'Logged out successfully' };
        } catch (error) {
            return reply.code(500).send({ error: 'Internal server error' });
        }
    });

    // REVOKE ALL SESSIONS
    fastify.post('/revoke-all', { preHandler: requireAuthFastify }, async (request, reply) => {
        try {
            await SecurityService.revokeUserSessions(request.user!.id);
            return { message: 'All sessions revoked' };
        } catch (error) {
            return reply.code(500).send({ error: 'Internal server error' });
        }
    });
};

export default authRoutes;
