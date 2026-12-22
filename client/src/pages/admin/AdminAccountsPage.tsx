import { useEffect, useState, useCallback } from 'react';
import { Logger } from '../../utils/logger';
import { useAuth } from '../../context/AuthContext';
import { useAccount } from '../../context/AccountContext';
import { useNavigate } from 'react-router-dom';
import { LogIn, Trash2 } from 'lucide-react';
import { cn } from '../../utils/cn';

interface Account {
    id: string;
    name: string;
    domain: string | null;
    createdAt: string;
    _count: { users: number };
    features: AccountFeature[];
    users?: { userId: string, role: string }[]; // We might need to fetch users separately or include them if needed for impersonation
}

interface AccountFeature {
    id: string;
    featureKey: string;
    isEnabled: boolean;
}

const KNOWN_FEATURES = [
    'AI_MANAGER',
    'META_ADS',
    'GOOGLE_ADS',
    'ADVANCED_REPORTS',
    'AI_WRITER',
    'GOLD_PRICE_CALCULATOR',
    'AD_TRACKING',
    'EMAIL',
    'EMAIL_DESIGNER_V2',
    'DELIVERY_ESTIMATES',
    'FEED_EXPORTS',
    'BOT_SHIELD',
    'TRACKING_EMAIL_EVENTS'
];

const FEATURE_LABELS: Record<string, string> = {
    AI_MANAGER: 'AI Manager',
    AI_WRITER: 'AI Writer',
    META_ADS: 'Meta Ads',
    GOOGLE_ADS: 'Google Ads',
    ADVANCED_REPORTS: 'Advanced Reports',
    GOLD_PRICE_CALCULATOR: 'Gold Pricing',
    AD_TRACKING: 'Ad Tracking',
    EMAIL: 'Email',
    EMAIL_DESIGNER_V2: 'Email Designer V2',
    DELIVERY_ESTIMATES: 'Delivery Estimates',
    FEED_EXPORTS: 'Feeds',
    BOT_SHIELD: 'Bot Shield',
    TRACKING_EMAIL_EVENTS: 'Tracking Email',
};

export function AdminAccountsPage() {
    const { token, login } = useAuth();
    const { currentAccount, refreshAccounts } = useAccount();
    const navigate = useNavigate();
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [loading, setLoading] = useState(true);
    const [deleteTarget, setDeleteTarget] = useState<Account | null>(null);
    const [confirmName, setConfirmName] = useState('');
    const [deleting, setDeleting] = useState(false);
    const [pendingFeature, setPendingFeature] = useState<string | null>(null);
    const [featureError, setFeatureError] = useState('');

    const fetchAccounts = useCallback(() => {
        fetch('/api/admin/accounts', {
            headers: { Authorization: `Bearer ${token}` }
        })
            .then(res => {
                if (!res.ok) {
                    throw new Error(`Failed to fetch accounts: ${res.status}`);
                }
                return res.json();
            })
            .then(data => {
                setAccounts(data);
                setLoading(false);
            })
            .catch(err => {
                Logger.error('AdminAccountsPage fetch error:', { error: err });
                setLoading(false);
            });
    }, [token]);

    useEffect(() => {
        fetchAccounts();
    }, [fetchAccounts]);

    const handleImpersonate = async (accountId: string) => {
        // First we need to find the OWNER of the account to impersonate
        // The /accounts endpoint includes `_count`, but maybe we should include `users` to find the owner?
        // Let's just fetch users for this account quickly
        try {
            const usersRes = await fetch(`/api/accounts/${accountId}/users`, { // This endpoint allows finding users
                headers: { Authorization: `Bearer ${token}` }
            });

            if (!usersRes.ok) {
                alert(`Failed to fetch users: ${usersRes.status}`);
                return;
            }

            const users = await usersRes.json();

            // Just pick the first element (likely owner or first staff) for demo
            // In a real app we'd let admin pick WHICH user to impersonate
            if (!Array.isArray(users) || users.length === 0) {
                alert('No users found in this account');
                return;
            }

            const targetUser = users.find((entry) => entry?.user?.id)?.user;
            if (!targetUser?.id) {
                alert('No valid users found in this account');
                return;
            }

            if (!confirm(`Impersonate ${targetUser.fullName || targetUser.email}?`)) return;

            const res = await fetch('/api/admin/impersonate', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ targetUserId: targetUser.id })
            });

            if (!res.ok) {
                const errorData = await res.json().catch(() => ({ error: 'Unknown error' }));
                alert('Impersonation failed: ' + (errorData.error || res.status));
                return;
            }

            const data = await res.json();
            if (data.token) {
                // EDGE CASE FIX: Pass refresh token for silent refresh support
                login(data.token, data.user, data.refreshToken);
                navigate('/dashboard');
            } else {
                alert('Impersonation failed: ' + data.error);
            }
        } catch (e) {
            Logger.error('An error occurred', { error: e });
            alert('Failed to start impersonation');
        }
    };

    const toggleFeature = async (accountId: string, featureKey: string, currentValue: boolean) => {
        if (pendingFeature) return;
        setPendingFeature(`${accountId}:${featureKey}`);
        setFeatureError('');
        try {
            const res = await fetch(`/api/admin/accounts/${accountId}/toggle-feature`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ featureKey, isEnabled: !currentValue })
            });

            if (res.ok) {
                // Update local state
                setAccounts(prev => prev.map(acc => {
                    if (acc.id !== accountId) return acc;

                    const existingFeatureIndex = acc.features.findIndex(f => f.featureKey === featureKey);
                    const newFeatures = [...acc.features];

                    if (existingFeatureIndex >= 0) {
                        newFeatures[existingFeatureIndex] = { ...newFeatures[existingFeatureIndex], isEnabled: !currentValue };
                    } else {
                        newFeatures.push({ id: 'temp', featureKey, isEnabled: !currentValue });
                    }
                    return { ...acc, features: newFeatures };
                }));
                if (currentAccount && currentAccount.id === accountId) {
                    await refreshAccounts();
                }
            } else {
                const data = await res.json().catch(() => null);
                setFeatureError(data?.error || 'Unable to update account feature. Please retry.');
            }
        } catch (e) {
            Logger.error('An error occurred', { error: e });
            setFeatureError('Unable to update account feature. Please retry.');
        } finally {
            setPendingFeature(null);
        }
    };

    const handleDeleteAccount = async () => {
        if (!deleteTarget || confirmName !== deleteTarget.name) return;

        setDeleting(true);
        try {
            const res = await fetch(`/api/admin/accounts/${encodeURIComponent(deleteTarget.id)}`, {
                method: 'DELETE',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ confirmAccountName: confirmName })
            });

            if (res.ok) {
                setAccounts(prev => prev.filter(acc => acc.id !== deleteTarget.id));
                setDeleteTarget(null);
                setConfirmName('');
            } else {
                const data = await res.json().catch(() => null);
                const requestId = res.headers.get('x-request-id') || data?.requestId;
                const message = data?.error || 'Refresh the account list to check whether deletion completed.';
                alert(`Delete failed (HTTP ${res.status}): ${message}${requestId ? `\nRequest ID: ${requestId}` : ''}`);
            }
        } catch (e) {
            Logger.error('An error occurred', { error: e });
            alert('Could not confirm deletion. Refresh the account list before trying again.');
        } finally {
            setDeleting(false);
        }
    };

    if (loading) return <div>Loading accounts...</div>;

    return (
        <div className="space-y-6">
            <h1 className="text-2xl font-bold text-slate-800">Manage Accounts</h1>
            {featureError && <p role="alert" className="text-red-600">{featureError}</p>}

            <div className="bg-white rounded-xl shadow-xs border border-slate-200 overflow-hidden">
                <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-100 uppercase text-xs text-slate-500 font-medium">
                        <tr>
                            <th className="p-4">Account Name</th>
                            <th className="p-4">Domain</th>
                            <th className="p-4">Users</th>
                            <th className="p-4">Features</th>
                            <th className="p-4 text-right">Actions</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {accounts.map(account => (
                            <tr key={account.id} className="hover:bg-slate-50/50">
                                <td className="p-4 font-medium text-slate-900">{account.name}</td>
                                <td className="p-4 text-slate-500">{account.domain || '-'}</td>
                                <td className="p-4 text-slate-500">{account._count.users}</td>
                                <td className="p-4">
                                    <div className="flex gap-1 flex-wrap">
                                        {KNOWN_FEATURES.map(key => {
                                            const isEnabled = account.features.find(f => f.featureKey === key)?.isEnabled ?? (key === 'DELIVERY_ESTIMATES');
                                            return (
                                                <button
                                                    key={key}
                                                    aria-pressed={!!isEnabled}
                                                    disabled={pendingFeature !== null}
                                                    onClick={() => toggleFeature(account.id, key, !!isEnabled)}
                                                    className={cn(
                                                        "px-2 py-1 rounded-sm text-xs transition-colors border",
                                                        isEnabled
                                                            ? "bg-green-50 text-green-700 border-green-200 hover:bg-green-100"
                                                            : "bg-slate-50 text-slate-400 border-slate-200 hover:bg-slate-100 hover:text-slate-600"
                                                    )}
                                                    title={`Toggle ${FEATURE_LABELS[key] || key}`}
                                                >
                                                    {FEATURE_LABELS[key] || key}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </td>
                                <td className="p-4 text-right">
                                    <div className="flex items-center justify-end gap-2">
                                        <button
                                            onClick={() => handleImpersonate(account.id)}
                                                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-[var(--brand-text)] bg-[var(--brand-subtle)] rounded-lg hover:opacity-90 transition-colors"
                                        >
                                            <LogIn size={14} />
                                            Impersonate
                                        </button>
                                        <button
                                            onClick={() => { setDeleteTarget(account); setConfirmName(''); }}
                                            className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 rounded-lg hover:bg-red-100 transition-colors"
                                        >
                                            <Trash2 size={14} />
                                            Delete
                                        </button>
                                    </div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* Delete Confirmation Modal */}
            {deleteTarget && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
                    <div className="bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 p-6 w-full max-w-md mx-4">
                        <h2 className="text-lg font-bold text-slate-900 mb-2">Delete Account</h2>
                        <p className="text-sm text-slate-600 mb-4">
                            This action is <span className="font-semibold text-red-600">irreversible</span>. All data associated with this account will be permanently deleted.
                        </p>
                        <p className="text-sm text-slate-700 mb-4">
                            To confirm, type the account name: <span className="font-mono font-bold text-slate-900">{deleteTarget.name}</span>
                        </p>
                        <input
                            type="text"
                            value={confirmName}
                            onChange={(e) => setConfirmName(e.target.value)}
                            placeholder="Type account name to confirm"
                            className="w-full px-4 py-2 border border-slate-300 rounded-lg text-sm focus:outline-hidden focus:ring-2 focus:ring-red-500 focus:border-transparent mb-4"
                            autoFocus
                        />
                        <div className="flex justify-end gap-3">
                            <button
                                onClick={() => { setDeleteTarget(null); setConfirmName(''); }}
                                className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleDeleteAccount}
                                disabled={confirmName !== deleteTarget.name || deleting}
                                className={cn(
                                    "px-4 py-2 text-sm font-medium rounded-lg transition-colors",
                                    confirmName === deleteTarget.name && !deleting
                                        ? "bg-red-600 text-white hover:bg-red-700"
                                        : "bg-slate-200 text-slate-400 cursor-not-allowed"
                                )}
                            >
                                {deleting ? 'Deleting...' : 'Confirm Delete'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
