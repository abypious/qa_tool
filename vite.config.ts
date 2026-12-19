import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // The browser only talks to this API; the API talks to SFTP.
    proxy: { '/api': `http://127.0.0.1:${process.env.API_PORT ?? 8788}` },
  },
  build: {
    rollupOptions: {
      output: {
        // React in its own file: it changes far less often than the app, so browsers keep it cached across releases.
        manualChunks: (id) => (/node_modules\/(react|react-dom|scheduler)\//.test(id) ? 'react' : undefined),
        // No tiny files of a few icons each: small shared pieces go into the files that use them.
        experimentalMinChunkSize: 8_000,
      },
    },
    // ExcelJS (~940 kB) is only loaded when a sheet is exported or imported, never on first load.
    chunkSizeWarningLimit: 1000,
  },
})
