import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    build: {
      // Copy public/ via OS CopyFileW in closeBundle so large .GLB assets never OOM Rolldown
      copyPublicDir: false,
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'copy-public-streaming',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          const pubDir = path.resolve(__dirname, 'public');
          const copyRecursive = (src: string, dst: string) => {
            if (!fs.existsSync(src)) return;
            fs.mkdirSync(dst, {recursive: true});
            for (const entry of fs.readdirSync(src, {withFileTypes: true})) {
              const s = path.join(src, entry.name);
              const d = path.join(dst, entry.name);
              if (entry.isDirectory()) copyRecursive(s, d);
              else fs.copyFileSync(s, d);
            }
          };
          copyRecursive(pubDir, distDir);
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Ignore large binary .GLB models/tracks so Vite dev watcher stays ultra-lightweight in RAM
      watch:
        process.env.DISABLE_HMR === 'true'
          ? null
          : {
              ignored: ['**/public/tracks/**', '**/public/models/**', '**/dist/**'],
            },
    },
  };
});
