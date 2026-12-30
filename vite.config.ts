import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base './' lets the built app be hosted from any sub-folder.
export default defineConfig({ base: './', plugins: [react()] })
