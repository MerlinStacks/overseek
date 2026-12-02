import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useAuth } from './AuthContext';
import { useAccount } from './AccountContext';
/* eslint-disable react-refresh/only-export-components */

interface SocketContextType { socket: Socket | null; isConnected: boolean }
const SocketContext = createContext<SocketContextType>({ socket: null, isConnected: false });
export const useSocket = () => useContext(SocketContext);

export function SocketProvider({ children }: { children: React.ReactNode }) {
    const { token } = useAuth(); const { currentAccount } = useAccount();
    const accountId = currentAccount?.id;
    const isAuthenticated = Boolean(token);
    const scope = JSON.stringify([isAuthenticated, accountId]);
    const tokenRef = useRef(token);
    const [state, setState] = useState<{ scope: string; socket: Socket; isConnected: boolean } | null>(null);

    // Update socket.auth in place on silent token refresh instead of tearing down the connection
    useEffect(() => {
        tokenRef.current = token;
        if (token && state?.socket) {
            state.socket.auth = { token };
        }
    }, [token, state?.socket]);

    useEffect(() => {
        if (!isAuthenticated || !accountId) return;
        let disposed = false;
        const socket = io('/', { path: '/socket.io', auth: { token: tokenRef.current }, query: { accountId } });
        const publish = (connected: boolean) => { if (!disposed) setState({ scope, socket, isConnected: connected }); };
        const connect = () => { if (disposed) return; socket.emit('join:account', accountId); publish(true); };
        const disconnect = () => publish(false);
        socket.on('connect', connect); socket.on('disconnect', disconnect); socket.on('connect_error', disconnect);
        queueMicrotask(() => publish(socket.connected));
        return () => {
            disposed = true;
            socket.off('connect', connect); socket.off('disconnect', disconnect); socket.off('connect_error', disconnect);
            socket.disconnect();
        };
    }, [isAuthenticated, accountId, scope]);

    const value = useMemo<SocketContextType>(
        () => (isAuthenticated && accountId && state?.scope === scope
            ? { socket: state.socket, isConnected: state.isConnected }
            : { socket: null, isConnected: false }),
        [isAuthenticated, accountId, state, scope]
    );
    return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}
