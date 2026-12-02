import { ReactNode, useState, useCallback } from 'react';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { AIChatWidget } from '../ai/AIChatWidget';
import { ChatNotifications } from '../chat/ChatNotifications';

import { CommandPalette } from '../ui/CommandPalette';
import { CommandPaletteProvider } from '../../hooks/useCommandPalette';
import { ThemeInjector } from './ThemeInjector';
import { useMobile } from '../../hooks/useMobile';

interface DashboardLayoutProps {
    children: ReactNode;
}

export function DashboardLayout({ children }: DashboardLayoutProps) {
    const isMobile = useMobile();
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const closeSidebar = useCallback(() => setSidebarOpen(false), []);

    return (
        <CommandPaletteProvider>
            <div className="h-dvh overflow-hidden bg-slate-50 dark:bg-slate-950 flex font-sans text-slate-900 dark:text-slate-100">
                <ThemeInjector />
                <CommandPalette />
                <ChatNotifications />


                {/* Desktop Sidebar - conditionally rendered to prevent hooks running on mobile */}
                {!isMobile && <Sidebar />}

                {/* Mobile Sidebar Drawer - only renders on mobile */}
                {isMobile && (
                    <Sidebar
                        isMobile
                        isOpen={sidebarOpen}
                        onClose={closeSidebar}
                    />
                )}

                <div className="flex-1 flex min-h-0 flex-col min-w-0">
                    <a
                        href="#main-content"
                        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:top-2 focus:left-2 focus:px-4 focus:py-2 focus:bg-blue-600 focus:text-white focus:rounded-md focus:shadow-lg"
                    >
                        Skip to main content
                    </a>
                    <Header
                        onMenuClick={() => setSidebarOpen(true)}
                        showMenuButton={isMobile}
                    />

                    <main id="main-content" className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto bg-slate-50 dark:bg-slate-950 relative">
                        <AIChatWidget />
                        <div className="max-w-[1600px] mx-auto p-4 md:p-6 lg:p-8">
                            {children}
                        </div>
                    </main>
                </div>
            </div>
        </CommandPaletteProvider>
    );
}
