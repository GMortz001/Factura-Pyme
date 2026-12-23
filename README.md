# FACTURA-PYME · POS & KDS (Buona Pizza)

Sistema POS + KDS (Mesero, Pizzería, Cocina, Caja y Gerencia/Administración) con React + Vite + TypeScript + Tailwind CSS en `client/` y Node.js + Express + TypeScript en `server/`.

Soporta **persistencia dual**:
- **Nube (Producción):** **Supabase (PostgreSQL)** al configurar `DATABASE_URL`.
- **Local (Desarrollo / Fallback):** **SQLite (`better-sqlite3`)** si `DATABASE_URL` no está definida.

---

## Variables de entorno requeridas en Render (`server/`)

Configura estas variables en **Render -> Service -> Environment** (referencia completa en `server/.env.example`):

| Variable | Obligatoria | Descripción |
| :--- | :---: | :--- |
| `DATABASE_URL` | Sí (nube) | Cadena PostgreSQL de Supabase (recomendado: Transaction Pooler `:6543`). |
| `PIN_ENCRYPTION_KEY` | Sí | Llave secreta fija (32+ caracteres) para cifrado AES-256-GCM de `section_pins`. |
| `INITIAL_ADMIN_EMAIL` | Recomendada | Correo del administrador inicial (si no existe aún en `admin_users`). |
| `INITIAL_ADMIN_PASSWORD` | Recomendada | Contraseña inicial del administrador (mínimo 8 caracteres). |
| `PORT` | Automática | Render asigna el puerto (`10000`); el servidor escucha en `0.0.0.0:$PORT`. |
| `GOOGLE_DRIVE_FOLDER_ID` | Opcional | ID de la carpeta de Google Drive compartida con la Service Account. |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Opcional | Correo de la Google Service Account con permiso de Editor en la carpeta. |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Opcional | Clave privada PEM de la Service Account (con `\n` escapados). |
| `CORS_ALLOWED_ORIGINS` | Opcional | Orígenes extra separados por coma (además de `https://*.onrender.com`, `capacitor://localhost` y `ionic://localhost`). |

---

## Despliegue en Supabase + Render

### 1. Crear proyecto y esquema en Supabase
1. Crea un nuevo proyecto en [Supabase](https://supabase.com) y guarda la contraseña de PostgreSQL.
2. En **SQL Editor**, ejecuta el contenido completo de `server/supabase/schema.sql` (es 100% idempotente, crea las 22 tablas, índices FK, índices únicos parciales y activa RLS bloqueando acceso directo vía PostgREST `anon`/`authenticated`).
3. Copia la cadena de conexión **Transaction Pooler (puerto `6543`)** desde **Connect -> Connection String** para usarla como `DATABASE_URL`.

### 2. Inicializar o migrar datos desde SQLite local (`factura-pyme.db`)
Desde `server/`, con `DATABASE_URL` configurada en `.env` o en la terminal:

```bash
# Opción A: Base limpia (aplica esquema + catálogo oficial + admin/PINs iniciales)
npm run db:init:supabase

# Opción B: Migrar datos históricos desde server/data/factura-pyme.db hacia Supabase
npm run db:migrate:supabase
```

> El script `db:migrate:supabase` es idempotente (`ON CONFLICT DO UPDATE / DO NOTHING`), respeta el orden de claves foráneas y sincroniza todas las secuencias `IDENTITY` (`setval`) automáticamente.

### 3. Subir `server/` a Render
1. Conecta el repositorio en [Render](https://render.com) (puedes usar el archivo `render.yaml` o crear un **Web Service** manual con **Root Directory:** `server`).
2. Comandos del servicio:
   - **Build Command:** `npm ci && npm run build`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
3. Configura las variables de entorno de la tabla anterior y haz **Deploy**.

### 4. Probar `/api/health` y mantener el servicio activo en turno (`cron-job.org`)
1. Verifica en el navegador o con `curl`:
   ```bash
   curl https://<tu-servicio>.onrender.com/api/health
   ```
   Debe responder HTTP `200` con `"status": "ok"` y `"database": { "dialect": "postgres", "connected": true }`.
2. Para evitar que el plan gratuito de Render entre en suspensión durante el horario de atención, crea un cron en [cron-job.org](https://cron-job.org) apuntando a `GET https://<tu-servicio>.onrender.com/api/health` cada 10–14 minutos en el horario operativo del restaurante.

### 5. Conectar el cliente Web / APK Capacitor
- Configura `VITE_API_URL=https://<tu-servicio>.onrender.com/api` al compilar `client/`.
- CORS ya permite automáticamente `https://*.onrender.com`, `capacitor://localhost`, `ionic://localhost` y expone `Content-Disposition` para descarga de reportes Excel.
- En modo PostgreSQL/nube el servidor **no escribe backups ni archivos temporales en disco efímero**; el respaldo de datos lo gestiona Supabase y los reportes Excel se generan en memoria para descarga o subida directa a Google Drive.

---

## Desarrollo local

```bash
# Backend (puerto 3001, SQLite local si no hay DATABASE_URL)
cd server && npm install && npm run dev

# Frontend (puerto 5173)
cd client && npm install && npm run dev
```
