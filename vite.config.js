import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Backend port da env PORT (default 3001), letta anche da server/index.js: così
// backend e proxy restano sincronizzati. Cambi porta una volta: PORT=4000 npm run dev
const API_PORT = process.env.PORT || 3001

export default defineConfig({
  root: '.',
  plugins: [react()],
  build: {
    // I vendor grossi in pezzi propri: cambiano di rado, quindi restano nella cache del browser fra un rilascio e
    // l'altro. React Flow serve solo alla mappa e arriva con lei (web/pigra.jsx). test/apertura.test.js fa la guardia.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', priority: 40, test: /node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|cookie|set-cookie-parser|use-sync-external-store)[\\/]/ },
            { name: 'icone', priority: 30, test: /node_modules[\\/](@ant-design[\\/](icons|icons-svg|colors|fast-color)|@rc-component|rc-util|classnames|@babel[\\/]runtime)[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    // Ascolta su 0.0.0.0/:: (non solo localhost): senza, dentro un dev container / VM il browser
    // dell'host non raggiunge il dev-server → ERR_CONNECTION_REFUSED. In locale su Mac resta invariato.
    host: true,
    port: 5173,
    proxy: {
      '/api': `http://localhost:${API_PORT}`,
    },
  },
})
