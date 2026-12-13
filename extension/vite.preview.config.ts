import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const specPath = path.resolve(__dirname, '../spec');

function servePreviewHtmlAtRoot(): Plugin {
  return {
    name: 'atoll-serve-preview-html',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url === '/' || req.url === '/index.html') {
          req.url = '/preview.html';
        }
        next();
      });
    },
  };
}

export default defineConfig({
  root: __dirname,
  plugins: [servePreviewHtmlAtRoot(), react(), tailwindcss()],
  resolve: {
    alias: {
      '@spec': specPath,
    },
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    fs: {
      allow: [path.resolve(__dirname, '..')],
    },
  },
  build: {
    outDir: path.resolve(__dirname, '.output/web-preview'),
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(__dirname, 'preview.html'),
    },
  },
});
