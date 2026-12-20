import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const specPath = path.resolve(__dirname, '../spec');

function resolveExtensionVersion(): string {
  const raw = (process.env.ATOLL_VERSION ?? '').trim().replace(/^v/i, '');
  if (/^\d+\.\d+\.\d+$/.test(raw)) {
    return raw;
  }
  return '0.1.0';
}

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  alias: {
    '@spec': specPath,
  },
  vite: () => ({
    plugins: [tailwindcss()],
    resolve: {
      alias: {
        '@spec': specPath,
      },
    },
  }),
  manifest: ({ browser }) => ({
    name: 'Atoll',
    version: resolveExtensionVersion(),
    description: 'Gerenciador universal de Ilhas de Abas e Favoritos',
    permissions:
      browser === 'firefox'
        ? ['storage', 'tabs']
        : ['storage', 'tabs', 'sidePanel', 'tabGroups', 'favicon'],
    ...(browser === 'firefox'
      ? {
          optional_permissions: ['tabGroups'],
        }
      : {}),
    action: {
      default_title: 'Abrir Atoll',
    },
  }),
});
