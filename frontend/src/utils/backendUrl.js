// URL del backend, única para sockets y llamadas HTTP.
//
// Orden de resolución:
//   1. VITE_BACKEND_URL (inyectado por .env / .env.local) -> manda siempre.
//   2. Si se sirve unificado desde el backend (:3001 o túnel HTTPS), usa window.location.origin.
//   3. En desarrollo con Vite (:5173), apunta al mismo host en el puerto :3001.
const origen = typeof window !== 'undefined' && window.location && window.location.hostname
  ? window.location
  : { protocol: 'http:', hostname: 'localhost', port: '3001', origin: 'http://localhost:3001' };

const esDevVite = origen.port === '5173';
const urlResuelta = esDevVite
  ? `${origen.protocol}//${origen.hostname}:3001`
  : (origen.origin || `${origen.protocol}//${origen.hostname}:3001`);

export const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || urlResuelta;

export default BACKEND_URL;