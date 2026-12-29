# Guía Operativa — Despliegue Bajo Demanda con Cloudflare Tunnel (`cloudflared`)

Esta guía explica cómo exponer **Dominó WLOPERA v2** desde tu laptop (puerto único `:3001` sirviendo API REST, Socket.IO y `frontend/dist`) por HTTPS para pruebas e invitados VIP desde celulares 4G/5G.

---

## 1. Requisitos Previos (Windows)

1. **Node.js 22+** instalado (`node -v`).
2. **Cloudflared** instalado:
   ```powershell
   winget install --id Cloudflare.cloudflared
   ```
   Verifica con:
   ```powershell
   cloudflared --version
   ```

---

## 2. Configurar `backend/.env`

Asegúrate de tener configuradas las variables v2 en `backend/.env`:

```env
PORT=3001
SUPER_ADMIN_USER=superadmin
SUPER_ADMIN_KEY=CambiaEstaClaveFuerte2026!
JWT_SECRET=genera_un_secreto_largo_aleatorio_minimo_32_chars
GEMINI_API_KEY=tu_api_key_de_gemini
GEMINI_MODEL=gemini-2.5-flash

# Opcional: si usas un dominio fijo de Cloudflare Tunnel (Named Tunnel)
# TUNNEL_ORIGIN=https://domino.tudominio.com

# Opcional: alertas en tiempo real por Telegram (429 / bloqueos IP / flood)
# TELEGRAM_BOT_TOKEN=123456:ABC...
# TELEGRAM_CHAT_ID=987654321
```

> **Nota sobre CORS y Quick Tunnels:** El servidor permite automáticamente `https://<subdominio>.trycloudflare.com` además de `http://localhost:3001` y cualquier origen definido en `TUNNEL_ORIGIN` o `ALLOWED_ORIGINS`.

---

## 3. Compilar el Frontend y Arrancar el Servidor Unificado (`:3001`)

1. Compila `frontend/dist` (una sola vez tras cambios de UI):
   ```powershell
   cd frontend
   npm run build
   cd ..
   ```
2. Inicia el servidor unificado en `:3001`:
   ```powershell
   cd backend
   npm start
   ```
3. Verifica localmente en `http://localhost:3001`:
   - Sin sesión ni `?invite=TOKEN` debe mostrar **Acceso Restringido** (Capa 1 Zero Trust, sin Socket.IO).
   - Inicia sesión como `SUPER_ADMIN` y abre **🛡️ Panel Super Admin**.

---

## 4. Abrir el Túnel HTTPS con `cloudflared`

En una segunda terminal PowerShell:

### Opción A — Quick Tunnel (sin cuenta ni dominio, ideal para sesiones bajo demanda)
```powershell
cloudflared tunnel --url http://localhost:3001
```
Cloudflare imprimirá una URL pública HTTPS del estilo:
```text
https://ejemplo-aleatorio.trycloudflare.com
```

### Opción B — Named Tunnel (dominio propio)
Si configuraste un túnel con dominio fijo en Cloudflare Zero Trust:
```powershell
cloudflared tunnel run <nombre-de-tu-tunel>
```
Asegúrate de incluir `TUNNEL_ORIGIN=https://tu-subdominio.tudominio.com` en `backend/.env`.

---

## 5. Flujo de Prueba Real desde Celular (4G/5G)

1. Abre la URL HTTPS del túnel en tu PC, inicia sesión como `SUPER_ADMIN` y entra al **🛡️ Panel Super Admin**.
2. En la pestaña **Invitaciones VIP**, crea un enlace nuevo (por defecto `5` partidas y `4` horas) y pulsa **Copiar**.
3. Envía ese enlace (`https://<dominio-tunel>/?invite=<token_48_hex>`) por WhatsApp a un celular con datos móviles (4G/5G).
4. Verifica en el celular:
   - Raíz sin `?invite=...` muestra **Acceso Restringido**.
   - Con `?invite=...` muestra el saldo `5/5`, el tiempo restante y el campo de apodo.
   - Al pulsar **Iniciar Nueva Partida**, entra directo a **1 humano vs 3 bots N4** con vista móvil limpia, interacción en **2 clics estrictos** y vuelo animado de ficha.
   - Recargar (`F5`) o cambiar a WhatsApp por `< 5 min` reconecta sin descontar un segundo uso.
5. Verifica en el **Panel Super Admin**:
   - En **Invitaciones VIP → Intentos**, aparece la IP real del celular (extraída vía `trust proxy` + `CF-Connecting-IP`), apodo, marcador y uso de Gemini/Local.
   - En **Seguridad & IA**, puedes activar/desactivar **GeminiGuard**, revisar `blocked_ips` / `security_events` o accionar el **Kill Switch**:
     - **Nivel A (Bloqueo Público):** expulsa invitados y devuelve `503` manteniendo tu sesión `SUPER_ADMIN` activa.
     - **Nivel B (Apagado Total Limpio):** cierra Express, Socket.IO, SQLite WAL y detiene Node.js.

---

## 6. Cierre Seguro al Terminar la Sesión

1. Cierra el túnel con `Ctrl + C` en la terminal de `cloudflared`.
2. Detén Node.js con `Ctrl + C` (o desde **Kill Switch Nivel B** en el Panel Super Admin) para cerrar SQLite WAL limpiamente.
