import { networkInterfaces } from 'node:os';
import { defineConfig } from 'vite';

// Spotify only accepts http://127.0.0.1 for local development, but phones need
// the LAN address. So the host opens 127.0.0.1 and the QR code uses this one.
function lanAddress(): string {
  for (const list of Object.values(networkInterfaces()))
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  return '';
}

export default defineConfig(({ command }) => ({
  base: './',
  server: { host: true, port: 5173, strictPort: true },
  define: { __LAN_ADDRESS__: JSON.stringify(command === 'serve' ? lanAddress() : '') },
}));
