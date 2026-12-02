import dns from 'dns/promises';
import net from 'net';

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback,
 * link-local, or cloud-metadata range that must not be reached by SSRF.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
    const normalized = ip.replace(/^::ffff:/i, '');

    if (net.isIPv4(normalized)) {
        const parts = normalized.split('.').map(Number);
        if (parts.length !== 4 || parts.some(Number.isNaN)) return true;
        const [a, b] = parts;
        if (a === 0) return true; // 0.0.0.0/8
        if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
        if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
        if (a === 127) return true; // 127.0.0.0/8 (loopback)
        if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
        if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
        if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
        if (a >= 224) return true; // multicast & reserved
        return false;
    }

    if (net.isIPv6(normalized)) {
        const lower = normalized.toLowerCase();
        if (lower === '::' || lower === '::1') return true;
        if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA fc00::/7
        if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true; // fe80::/10 link-local
        if (lower.startsWith('ff')) return true; // multicast
        return false;
    }

    return true;
}

/**
 * Validates that an outbound store/webhook URL uses HTTP(S) and does not resolve
 * to a loopback, RFC1918, link-local, or cloud-metadata address.
 *
 * Set `ALLOW_PRIVATE_WOO_URLS=true` in local/staging Docker environments that
 * intentionally target internal hostnames.
 */
export async function assertSafeOutboundUrl(rawUrl: string): Promise<URL> {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new Error('Invalid URL format');
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('URL must use http or https protocol');
    }

    if (process.env.ALLOW_PRIVATE_WOO_URLS === 'true') {
        return parsed;
    }

    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
        hostname === 'localhost' ||
        hostname.endsWith('.localhost') ||
        hostname.endsWith('.local') ||
        hostname.endsWith('.internal') ||
        hostname === 'metadata.google.internal'
    ) {
        throw new Error('Private or internal store URLs are not allowed');
    }

    if (net.isIP(hostname)) {
        if (isPrivateOrReservedIp(hostname)) {
            throw new Error('Private or reserved IP addresses are not allowed');
        }
        return parsed;
    }

    try {
        const records = await dns.lookup(hostname, { all: true });
        if (records.length === 0 || records.some((r) => isPrivateOrReservedIp(r.address))) {
            throw new Error('Store URL resolves to a private or reserved IP address');
        }
    } catch (error: any) {
        if (error?.message?.includes('private or reserved')) {
            throw error;
        }
        // Let the downstream HTTP client report ENOTFOUND/network errors as before
    }

    return parsed;
}
