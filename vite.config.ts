import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  // manifold-3d loads its own WebAssembly file; don't pre-bundle it.
  optimizeDeps: { exclude: ['manifold-3d'] },
  test: { include: ['test/**/*.test.ts'] },
});
