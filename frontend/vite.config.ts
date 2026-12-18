import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173 },
  // Relative asset paths so the built app works from any folder or static host.
  base: './',
  build: { chunkSizeWarningLimit: 1100 },
})
