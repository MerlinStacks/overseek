import { useState, useEffect } from 'react';
import { RefreshCw, AlertTriangle, Download, X, Sparkles } from 'lucide-react';
import { Logger } from '../../utils/logger';
/* eslint-disable react-refresh/only-export-components */

/**
 * PWAUpdateModal - Prominent update notification for PWA users.
 * 
 * Features:
 * - Detects service worker updates
 * - Checks app version against server
 * - Shows modal for major updates
 * - Banner for minor updates
 * - Force update option for critical updates
 */

// Vite-injected build version (auto-generated at build time)
declare const __APP_VERSION__: string;
declare const __APP_BUILD_ID__: string;
declare const __APP_BUILT_AT__: string;
export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '2026.01.22';
const APP_BUILD_ID = typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : '';
const APP_BUILT_AT = typeof __APP_BUILT_AT__ !== 'undefined' ? __APP_BUILT_AT__ : '';

interface UpdateInfo {
    type: 'minor' | 'major' | 'critical';
    message?: string;
    features?: string[];
}

interface PWAUpdateModalProps {
    isOpen: boolean;
    onClose: () => void;
    onUpdate: () => void;
    updateInfo?: UpdateInfo;
}

export function PWAUpdateModal({ isOpen, onClose, onUpdate, updateInfo }: PWAUpdateModalProps) {
    if (!isOpen) return null;

    const isCritical = updateInfo?.type === 'critical';
    const isMajor = updateInfo?.type === 'major' || isCritical;

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            {/* Backdrop */}
            <div
                className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                onClick={isCritical ? undefined : onClose}
            />

            {/* Modal */}
            <div className="relative bg-slate-800 border border-white/10 rounded-xl p-6 max-w-sm w-full shadow-lg animate-scale-in">
                {/* Close button (not for critical updates) */}
                {!isCritical && (
                    <button
                        aria-label="Close update notification"
                        onClick={onClose}
                        className="absolute top-4 right-4 p-2 rounded-xl hover:bg-white/10 transition-colors"
                    >
                        <X size={20} className="text-slate-400" />
                    </button>
                )}

                {/* Icon */}
                <div className={`
                    w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-4
                    ${isCritical
                        ? 'bg-rose-500/20'
                        : isMajor
                            ? 'bg-amber-500/20'
                            : 'bg-indigo-500/20'
                    }
                `}>
                    {isCritical ? (
                        <AlertTriangle size={32} className="text-rose-400" />
                    ) : isMajor ? (
                        <Sparkles size={32} className="text-amber-400" />
                    ) : (
                        <Download size={32} className="text-indigo-400" />
                    )}
                </div>

                {/* Title */}
                <h2 className="text-xl font-bold text-white text-center mb-2">
                    {isCritical
                        ? 'Critical Update Required'
                        : isMajor
                            ? 'New Version Available!'
                            : 'Update Available'
                    }
                </h2>

                {/* Description */}
                <p className="text-slate-400 text-center text-sm mb-4">
                    {isCritical
                        ? 'Your app version is outdated and may not work correctly. Please update now.'
                        : updateInfo?.message || 'A new version of OverSeek is available with improvements and bug fixes.'
                    }
                </p>

                {/* Features list for major updates */}
                {updateInfo?.features && updateInfo.features.length > 0 && (
                    <div className="bg-slate-700/50 rounded-xl p-3 mb-4">
                        <p className="text-xs font-medium text-slate-300 mb-2">What's new:</p>
                        <ul className="space-y-1">
                            {updateInfo.features.slice(0, 4).map((feature, i) => (
                                <li key={i} className="text-xs text-slate-400 flex items-center gap-2">
                                    <span className="text-emerald-400">✓</span>
                                    {feature}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {/* Actions */}
                <div className="space-y-2">
                    <button
                        onClick={onUpdate}
                        className={`
                            w-full py-3 px-4 rounded-lg font-semibold
                            flex items-center justify-center gap-2
                            active:scale-[0.98] transition-all
                            ${isCritical
                                ? 'bg-rose-600 text-white'
                                : 'mobile-brand-solid'
                            }
                        `}
                    >
                        <RefreshCw size={18} />
                        Update Now
                    </button>

                    {!isCritical && (
                        <button
                            onClick={onClose}
                            className="w-full py-3 px-4 rounded-xl font-medium text-slate-400 hover:text-slate-300 hover:bg-white/5 transition-colors"
                        >
                            Maybe Later
                        </button>
                    )}
                </div>

                {/* Version info */}
                <p className="text-[10px] text-slate-500 text-center mt-4">
                    Current: v{APP_VERSION}
                </p>
            </div>
        </div>
    );
}

/**
 * Hook to manage PWA update state
 */
export function usePWAUpdate() {
    const [updateAvailable, setUpdateAvailable] = useState(false);
    const [showModal, setShowModal] = useState(false);
    const [updateInfo, setUpdateInfo] = useState<UpdateInfo>({ type: 'minor' });

    useEffect(() => {
        let cancelled = false;
        let latestCheck = 0;
        const checkVersion = async () => {
            if (cancelled) return;
            const check = ++latestCheck;
            try {
                const response = await fetch('/health/version', {
                    cache: 'no-store',
                    headers: { 'Cache-Control': 'no-cache' }
                });
                if (!response.ok) return;
                const data = await response.json();
                if (cancelled || check !== latestCheck) return;
                const serverDate = Date.parse(data.builtAt);
                const appDate = Date.parse(APP_BUILT_AT);
                // A worker activation or a date change alone is not a release.
                // Ignore legacy/malformed metadata and older deployment replicas.
                if (typeof data.buildId !== 'string' || !data.buildId ||
                    !APP_BUILD_ID || !Number.isFinite(serverDate) || !Number.isFinite(appDate)) return;

                setShowModal(false);
                setUpdateInfo({ type: 'minor' });
                const hasUpdate = data.buildId !== APP_BUILD_ID && serverDate > appDate;
                setUpdateAvailable(hasUpdate);
                if (hasUpdate) {
                    const daysDiff = Math.floor((serverDate - appDate) / (1000 * 60 * 60 * 24));

                    if (daysDiff > 30) {
                        setUpdateInfo({
                            type: 'critical',
                            message: 'Your app is significantly outdated. Some features may not work correctly.'
                        });
                        setShowModal(true);
                    } else if (daysDiff > 7) {
                        setUpdateInfo({
                            type: 'major',
                            message: data.message,
                            features: data.features
                        });

                        // Show modal if not dismissed recently
                        const lastDismissed = localStorage.getItem('pwa-update-dismissed');
                        const hoursSinceDismissed = lastDismissed
                            ? (Date.now() - parseInt(lastDismissed)) / (1000 * 60 * 60)
                            : 999;

                        if (hoursSinceDismissed > 24) {
                            setShowModal(true);
                        }
                    }
                }
            } catch (err) {
                Logger.warn('[PWA] Version check failed', { error: err });
            }
        };

        // Listen for service worker updates
        const handleSWUpdate = (event: MessageEvent) => {
            if (event.data?.type === 'SW_UPDATED') {
                Logger.info('[PWA] Service worker updated');
                void checkVersion();
            }
        };

        navigator.serviceWorker?.addEventListener('message', handleSWUpdate);

        // Check version on mount
        queueMicrotask(() => {
            void checkVersion();
        });

        return () => {
            cancelled = true;
            navigator.serviceWorker?.removeEventListener('message', handleSWUpdate);
        };
    }, []);

    const handleUpdate = async () => {
        if ('caches' in window) {
            try {
                const names = await caches.keys();
                await Promise.all(names.map(name => caches.delete(name)));
            } catch {
                /* Ignore cache cleanup errors before reload */
            }
        }

        if ('serviceWorker' in navigator) {
            try {
                const registration = await navigator.serviceWorker.getRegistration();
                await registration?.update();
            } catch {
                /* Proceed with reload even if SW update check fails */
            }
        }

        window.location.reload();
    };

    const dismissModal = () => {
        if (updateInfo.type !== 'critical') {
            setShowModal(false);
            localStorage.setItem('pwa-update-dismissed', Date.now().toString());
        }
    };

    return {
        updateAvailable,
        showModal,
        updateInfo,
        handleUpdate,
        dismissModal,
        setShowModal
    };
}

/**
 * Compact update banner for the header
 */
export function PWAUpdateBanner({
    onTap,
    className = ''
}: {
    onTap: () => void;
    className?: string;
}) {
    return (
        <button
            onClick={onTap}
            className={`
                w-full mobile-brand-solid
                text-center py-3 px-4
                flex items-center justify-center gap-2 
                text-sm font-medium 
                hover:bg-[var(--primary-hover)]
                active:scale-[0.99] transition-all
                ${className}
            `}
        >
            <RefreshCw size={16} className="animate-spin-slow" />
            New version available — tap to update
        </button>
    );
}
