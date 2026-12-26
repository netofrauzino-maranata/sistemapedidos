import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  define: { __VERSAO__: JSON.stringify(new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 16)) },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null, // quem registra e procura versão nova é src/lib/atualizacao.ts
      includeAssets: ['favicon.png', 'apple-touch-icon.png', 'logo.png', 'mascote.png'],
      manifest: {
        name: 'Maranata Pedidos',
        short_name: 'Maranata',
        description: 'Pedidos, clientes e estoque da Maranata Distribuidora',
        lang: 'pt-BR',
        start_url: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F4F6FB',
        theme_color: '#1E5BC6',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            // fotos padronizadas que vêm com o app (public/produtos). Ao trocar as fotos, suba o número do cache (v2, v3...) e ajuste main.tsx
            urlPattern: /\/produtos\/[^/]+\.webp$/,
            handler: 'CacheFirst',
            options: { cacheName: 'fotos-padrao-v3', expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 60 } },
          },
          {
            // fotos dos produtos: guarda no celular para ver offline e no catálogo
            urlPattern: /\/storage\/v1\/object\/public\//,
            handler: 'CacheFirst',
            options: { cacheName: 'fotos-produtos', expiration: { maxEntries: 800, maxAgeSeconds: 60 * 60 * 24 * 60 } },
          },
        ],
      },
    }),
  ],
})
