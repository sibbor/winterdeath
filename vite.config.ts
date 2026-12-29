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
function fullOfflineSwPlugin(basePath: string) {
  const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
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
        const rel = path.relative(root, full).replace(/\\/g, '/');
        if (rel === 'sw.js' || rel.endsWith('.map')) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (CACHEABLE_EXT.has(ext)) {
          out.push(`${normalizedBase}${rel}`);
        }
      }
    }
  };

  return {
    name: 'vinterdod-full-offline-sw',
    apply: 'build' as const,
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');

      // Rewrite dist/manifest.json paths so PWA install works cleanly under both '/' and '/winterdeath/'
      const manifestPath = path.join(distDir, 'manifest.json');
      if (fs.existsSync(manifestPath)) {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
        manifest.id = `${normalizedBase}?source=pwa`;
        manifest.start_url = normalizedBase;
        manifest.scope = normalizedBase;
        if (Array.isArray(manifest.icons)) {
          manifest.icons = manifest.icons.map((ic: any) => ({
            ...ic,
            src: `${normalizedBase}${String(ic.src || '').replace(/^\/+/, '')}`
          }));
        }
        fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 4), 'utf-8');
      }

      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const urls = [normalizedBase];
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
        /const BASE_PATH = '[^']*';/,
        `const BASE_PATH = '${normalizedBase}';`
      );
      sw = sw.replace(
        /const PRECACHE_ASSETS = \[[\s\S]*?\]; \/\/ __VINTERDOD_PRECACHE_END__/,
        `const PRECACHE_ASSETS = ${JSON.stringify(urls, null, 4)}; // __VINTERDOD_PRECACHE_END__`
      );
      fs.writeFileSync(swPath, sw, 'utf-8');
      console.log(`[vinterdod-full-offline-sw] Injected ${urls.length} offline assets into dist/sw.js (${cacheName}, base=${normalizedBase})`);
    }
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const useHttps = mode === 'https' || env.HTTPS === 'true';
  const base = process.env.VITE_BASE_PATH || env.VITE_BASE_PATH || '/';

  const plugins: any[] = [react(), fullOfflineSwPlugin(base)];
  if (useHttps) {
    plugins.push(basicSsl());
  }

  return {
    base,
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
