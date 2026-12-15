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
})
