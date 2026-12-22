import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import fs from 'fs'
import { createRequire } from 'module'
import { visualizer } from 'rollup-plugin-visualizer'

// Force restart

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), '')
    const builtAt = new Date().toISOString()
    const buildId = (env.VITE_BUILD_ID || builtAt)
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 40)
    const release = {
        version: builtAt.split('T')[0].replace(/-/g, '.'),
        buildId,
        builtAt,
    }
    return {
        plugins: [
            react(),
            tailwindcss(),
            // Release checks must describe the served frontend, not the API's clock.
            {
                name: 'app-release',
                generateBundle() {
                    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(release) });
                },
                configureServer(server) {
                    server.middlewares.use('/health/version', (_req, res) => {
                        res.setHeader('Content-Type', 'application/json');
                        res.setHeader('Cache-Control', 'no-store');
                        res.end(JSON.stringify(release));
                    });
                },
            } satisfies Plugin,
            // Auto-version the service worker on each build to bust caches
            // Uses writeBundle hook since public/ files are copied, not transformed
            {
                name: 'sw-version',
                writeBundle: {
                    sequential: true,
                    handler() {
                        const swPath = path.join(__dirname, 'dist', 'push-sw.js');
                        if (fs.existsSync(swPath)) {
                            let content = fs.readFileSync(swPath, 'utf-8');
                            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
                            content = content.replaceAll('__BUILD_TIMESTAMP__', timestamp);
                            fs.writeFileSync(swPath, content);
                            console.log(`[sw-version] Service worker versioned: ${timestamp}`);
                        }
                    }
                }
            },
            // Bundle analyzer - run with: ANALYZE=true npm run build
            env.ANALYZE === 'true' && visualizer({
                open: true,
                filename: 'bundle-analysis.html',
                gzipSize: true,
                brotliSize: true,
            }),
        ].filter(Boolean),
        // Auto-generate app version at build time for PWA update detection
        define: {
            __APP_VERSION__: JSON.stringify(release.version),
            __APP_BUILD_ID__: JSON.stringify(buildId),
            __APP_BUILT_AT__: JSON.stringify(builtAt),
        },
        resolve: {
            dedupe: [
                'react',
                'react-dom',
                'react-router',
                'react-router-dom',
                'lexical',
                '@lexical/react',
                '@lexical/html',
                '@lexical/link',
                '@lexical/list',
                '@lexical/rich-text',
                '@lexical/selection',
                '@lexical/utils'
            ],
            alias: {
                // Force single React instance - critical for react-email-editor compatibility with React 19.
                // Use package.json resolution (not directory path) to properly handle subpath exports.
                'react': path.dirname(createRequire(import.meta.url).resolve('react/package.json')),
                'react-dom': path.dirname(createRequire(import.meta.url).resolve('react-dom/package.json')),
            }
        },
        server: {
            allowedHosts: [
                'localhost',
                ...(env.ALLOWED_HOSTS ? env.ALLOWED_HOSTS.split(',').map(h => h.trim()) : [])
            ],
            hmr: {
                protocol: env.HMR_PROTOCOL || 'wss',
                clientPort: parseInt(env.HMR_PORT) || 443,
                host: env.HMR_HOST || undefined  // undefined = use window.location.host
            },
            host: env.HOST === 'true' ? true : (env.HOST || true), // Default to true for Docker, or allow override
            port: parseInt(env.PORT) || 5173,
            watch: {
                usePolling: env.CHOKIDAR_USEPOLLING === 'true'
            },
            // Disable caching for critical files to prevent stale asset issues
            headers: {
                'Cache-Control': 'no-store, no-cache, must-revalidate',
                'Pragma': 'no-cache',
                'Expires': '0'
            },
            proxy: {
                '/uploads': {
                    target: env.VITE_API_URL || 'http://localhost:3000',
                    changeOrigin: true
                },
                '/api': {
                    target: env.VITE_API_URL || 'http://localhost:3000',
                    changeOrigin: true,
                    // rewrite: (path) => path.replace(/^\/api/, '') // Don't strip /api, server expects it
                },
                '/admin/queues': {
                    target: env.VITE_API_URL || 'http://localhost:3000',
                    changeOrigin: true
                },
                '/socket.io': {
                    target: env.VITE_API_URL || 'http://localhost:3000',
                    ws: true,
                    changeOrigin: true
                }
            }
        },
        optimizeDeps: {
            // Don't include react/react-dom - React 19 is ESM-native and doesn't need pre-bundling
            include: ['react-grid-layout', 'cookie', 'react-router', 'react-router-dom'],
        },
        build: {
            // Namespace every release so a transient 502 cached by an outer proxy
            // cannot poison unchanged content-hashed chunks in later deployments.
            assetsDir: `assets/${buildId}`,
            commonjsOptions: {
                include: [/react-grid-layout/, /cookie/, /node_modules/],
                transformMixedEsModules: true
            },
            rolldownOptions: {
                // Capacitor is optional (only used in native builds) - don't fail Docker builds
                external: ['@capacitor/haptics'],
                output: {
                    codeSplitting: {
                        // Capturing shared dependencies (especially React) in a
                        // lazy feature chunk makes every route preload it.
                        includeDependenciesRecursively: false,
                        groups: [
                            { name: 'zrender', test: /node_modules\/zrender\// },
                            { name: 'echarts', test: /node_modules\/echarts(?:-for-react)?\// },
                            { name: 'pdf', test: /node_modules\/jspdf(?:-autotable)?\// },
                            { name: 'grid', test: /node_modules\/react-(?:grid-layout|resizable)\// },
                            { name: 'flow', test: /node_modules\/@xyflow\// },
                            { name: 'editor', test: /node_modules\/@?lexical\// },
                            { name: 'markdown', test: /node_modules\/(?:react-markdown|remark-gfm)\// },
                            { name: 'icons', test: /node_modules\/lucide-react\// },
                        ],
                    }
                }
            }
        }
    }
})
