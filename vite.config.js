import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import inspector from './inspector-plugin.js'

export default defineConfig({
  plugins: [react(), inspector()],
})