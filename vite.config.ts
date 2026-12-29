import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

/**
 * Generates a 100% complete offline precache manifest inside dist/sw.js at build time.
 * Every JS chunk (including all Sectors, Three.js, React), CSS, texture, icon & portrait
 * is automatically cached on PWA install so the entire game works offline before playing a single sector.
 */
function fullOfflineSwPlugin() {
  const CACHEABLE_EXT = new Set([
    '.html', '.js', '.css', '.json', '.ico',
    '.png', '.jpg', '.jpeg', '.webp', '.svg',
    '.woff', '.woff2', '.mp3', '.ogg', '.wav'
  ]);

  const walkDist = (dir: string, root: string, out: string[]) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkDist(full, root, out);
      } else {
        const rel = '/' + path.relative(root, full).replace(/\\/g, '/');
        if (rel === '/sw.js' || rel.endsWith('.map')) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (CACHEABLE_EXT.has(ext)) {
          out.push(rel);
        }
      }
    }
  };

  return {
    name: 'vinterdod-full-offline-sw',
    apply: 'build' as const,
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const urls = ['/'];
      walkDist(distDir, distDir, urls);
      urls.sort();

      // Deterministic cache version from built asset list so every new build cleanly refreshes the PWA cache
      const hash = crypto.createHash('sha1').update(urls.join('|')).digest('hex').slice(0, 8);
      const cacheName = `vinterdod-${hash}`;

      let sw = fs.readFileSync(swPath, 'utf-8');
      sw = sw.replace(
        /const CACHE_NAME = '[^']*';/,
        `const CACHE_NAME = '${cacheName}';`
      );
      sw = sw.replace(
        /const PRECACHE_ASSETS = \[[\s\S]*?\]; \/\/ __VINTERDOD_PRECACHE_END__/,
        `const PRECACHE_ASSETS = ${JSON.stringify(urls, null, 4)}; // __VINTERDOD_PRECACHE_END__`
      );
      fs.writeFileSync(swPath, sw, 'utf-8');
      console.log(`[vinterdod-full-offline-sw] Injected ${urls.length} offline assets into dist/sw.js (${cacheName})`);
    }
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const useHttps = mode === 'https' || env.HTTPS === 'true';

  const plugins: any[] = [react(), fullOfflineSwPlugin()];
  if (useHttps) {
    plugins.push(basicSsl());
  }

  return {
    server: {
      port: 3000,
      host: '0.0.0.0',
    },
    preview: {
      port: 4173,
      host: '0.0.0.0',
    },
    plugins,
    define: {
      'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY),
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY)
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      }
    },
    css: {
      postcss: './postcss.config.js',
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-three': ['three'],
            'vendor-react': ['react', 'react-dom'],
          }
        }
      }
    }
  };
});
