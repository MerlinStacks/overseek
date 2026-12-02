import { User } from '@prisma/client';
import { createGuardrails, generateSecret, generateURI, verifySync } from 'otplib';
import * as qrcode from 'qrcode';
import { generateToken } from '../utils/auth';
import crypto from 'crypto';
import { prisma } from '../utils/prisma';
import { Logger } from '../utils/logger';
import { encrypt, decrypt } from '../utils/encryption';

// Otplib 12 generated 10-byte secrets; keep persisted enrollments valid while
// new otplib 13 enrollments use its stronger 20-byte default.
const LEGACY_TOTP_GUARDRAILS = createGuardrails({ MIN_SECRET_BYTES: 10 });

export class SecurityService {

    // -------------------
    // Helper: Hash Token
    // -------------------

    /**
     * Hashes a token using SHA-256 for secure storage.
     * Client receives plaintext token; DB stores only the hash.
     */
    private static hashToken(token: string): string {
        return crypto.createHash('sha256').update(token).digest('hex');
    }

    // -------------------
    // Two-Factor Auth
    // -------------------

    static async generateTwoFactorSecret(user: User) {
        const secret = generateSecret();
        const otpauth = generateURI({
            issuer: process.env.APP_NAME || 'Commerce Platform',
            label: user.email,
            secret,
        });
        const qrCodeUrl = await qrcode.toDataURL(otpauth);

        return {
            secret,
            qrCodeUrl
        };
    }

    static verifyTwoFactorToken(token: string, secret: string): boolean {
        const resolvedSecret = decrypt(secret);
        return verifySync({ token, secret: resolvedSecret, guardrails: LEGACY_TOTP_GUARDRAILS }).valid;
    }

    static async redeemBackupCode(userId: string, code: string, storedHashes: unknown): Promise<boolean> {
        if (!Array.isArray(storedHashes) || storedHashes.length === 0) return false;
        const normalized = code.trim().toLowerCase();
        if (!normalized) return false;
        const candidateHash = this.hashToken(normalized);
        const matchIndex = storedHashes.findIndex(
            (item) => typeof item === 'string' && item.length === candidateHash.length &&
                crypto.timingSafeEqual(Buffer.from(item, 'utf8'), Buffer.from(candidateHash, 'utf8'))
        );
        if (matchIndex === -1) return false;

        const remaining = storedHashes.filter((_, idx) => idx !== matchIndex);
        await prisma.user.update({
            where: { id: userId },
            data: { twoFactorBackupCodes: remaining as any }
        });
        return true;
    }

    static async enableTwoFactor(userId: string, secret: string) {
        // Generate backup codes — return plaintext to user once, store hashes
        const backupCodes = Array.from({ length: 10 }, () => crypto.randomBytes(4).toString('hex'));
        const hashedBackupCodes = backupCodes.map(code => this.hashToken(code));

        await prisma.user.update({
            where: { id: userId },
            data: {
                twoFactorSecret: encrypt(secret),
                isTwoFactorEnabled: true,
                twoFactorBackupCodes: hashedBackupCodes as any
            }
        });

        return backupCodes;
    }

    // -------------------
    // Session Management
    // -------------------

    static async createSession(userId: string, ipAddress?: string, userAgent?: string) {
        // Create Refresh Token first to get the session ID
        const refreshTokenPlain = crypto.randomBytes(40).toString('hex');
        const refreshTokenHash = this.hashToken(refreshTokenPlain);
        // EDGE CASE FIX: Extended refresh token expiry to 30 days (was 7 days)
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

        const refreshTokenRecord = await prisma.refreshToken.create({
            data: {
                token: refreshTokenHash, // Store hash, not plaintext
                userId,
                expiresAt,
                ipAddress,
                userAgent
            }
        });

        // Create Access Token with sessionId for current session identification
        const accessToken = generateToken({ userId, sessionId: refreshTokenRecord.id });

        Logger.debug('[SecurityService] Token generated', { userId, sessionId: refreshTokenRecord.id });

        return { accessToken, refreshToken: refreshTokenPlain }; // Return plaintext to client
    }

    static async refreshSession(token: string, ipAddress?: string, userAgent?: string) {
        // Hash the incoming token to compare against stored hash
        const tokenHash = this.hashToken(token);

        const refreshToken = await prisma.refreshToken.findUnique({
            where: { token: tokenHash },
            include: { user: true }
        });

        if (!refreshToken || refreshToken.revokedAt || new Date() > refreshToken.expiresAt) {
            if (refreshToken?.revokedAt) {
                // Token Reuse Detection: revoke all active sessions for this user
                Logger.warn('Revoked refresh token reused — revoking user sessions', { userId: refreshToken.userId });
                await this.revokeUserSessions(refreshToken.userId);
            } else {
                Logger.warn('Refresh token validation failed', {
                    reason: !refreshToken ? 'not_found' : 'expired'
                });
            }
            throw new Error('Invalid refresh token');
        }

        // Rotate Token - generate new plaintext, store new hash
        const newRefreshTokenPlain = crypto.randomBytes(40).toString('hex');
        const newRefreshTokenHash = this.hashToken(newRefreshTokenPlain);
        // EDGE CASE FIX: 30-day expiry for rotated refresh tokens
        const newExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

        // Atomically claim & revoke old token inside transaction to prevent concurrent rotation races
        const newRefreshTokenRecord = await prisma.$transaction(async (tx) => {
            const revoked = await tx.refreshToken.updateMany({
                where: { id: refreshToken.id, revokedAt: null },
                data: { revokedAt: new Date() }
            });
            if (revoked.count !== 1) {
                throw new Error('Refresh token already rotated');
            }
            return tx.refreshToken.create({
                data: {
                    token: newRefreshTokenHash, // Store hash
                    userId: refreshToken.userId,
                    expiresAt: newExpiresAt,
                    ipAddress,
                    userAgent
                }
            });
        });

        // Include new sessionId in access token
        const newAccessToken = generateToken({ userId: refreshToken.userId, sessionId: newRefreshTokenRecord.id });

        return { accessToken: newAccessToken, refreshToken: newRefreshTokenPlain }; // Return plaintext
    }

    static async revokeUserSessions(userId: string) {
        await prisma.refreshToken.updateMany({
            where: { userId, revokedAt: null },
            data: { revokedAt: new Date() }
        });
    }

    /**
     * Revokes ALL existing refresh tokens across all users.
     * Use when migrating from plaintext to hashed token storage.
     */
    static async revokeAllSessions() {
        const result = await prisma.refreshToken.updateMany({
            where: { revokedAt: null },
            data: { revokedAt: new Date() }
        });
        Logger.info('Revoked all existing refresh tokens', { count: result.count });
        return result.count;
    }
}
