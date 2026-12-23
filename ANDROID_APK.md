# Guía de Compilación Android APK — FACTURA-PYME

Esta guía detalla los pasos exactos para empaquetar el frontend Mobile-First (`client/`) en un archivo instalable `.apk` de Android usando **Capacitor** y conectarlo en tiempo real con el backend (`server/`) en la red Wi-Fi del restaurante o en un servidor en la nube.

---

## 1. Requisitos Previos en la Máquina de Compilación
- **Node.js 20+** y `npm`.
- **JDK 17 o JDK 21** instalado (`JAVA_HOME` configurado).
- **Android Studio** (incluye Android SDK, Platform-Tools y Gradle).

---

## 2. Levantar el Backend (`server/`) en la Red del Restaurante
En el computador principal (ej. PC de Caja conectado a la misma red Wi-Fi del restaurante):

```powershell
cd server
npm install
npm run seed
npm run dev
```

1. Averigua la dirección IP local del PC de Caja ejecutando `ipconfig` en PowerShell (ejemplo: `192.168.1.50`).
2. Verifica que el puerto `3001` esté permitido en el Firewall de Windows para red privada (`http://192.168.1.50:3001/api/health`).
3. **Nota práctica:** No necesitas recompilar el `.apk` si cambia la IP del router: dentro de la app móvil puedes tocar el botón **`IP / Red`** en la barra superior e ingresar `http://192.168.1.50:3001` (o preconfigurar `VITE_API_BASE_URL=http://192.168.1.50:3001` en `client/.env` antes de compilar).

---

## 3. Inicializar y Sincronizar el Proyecto Android con Capacitor
Desde la carpeta `client/`:

```powershell
cd client
npm install

# 1) Compila el bundle optimizado de producción en client/dist
npm run build

# 2) (Solo la primera vez) Genera el proyecto nativo Android
npm run cap:add:android

# 3) Copia client/dist y sincroniza plugins/configuración hacia client/android
npm run cap:sync
```

> **Permiso de Vibración y Tráfico LAN en Android:**
> Tras ejecutar `npm run cap:add:android`, verifica en `client/android/app/src/main/AndroidManifest.xml`:
> - Que exista `<uses-permission android:name="android.permission.VIBRATE" />`.
> - Que la etiqueta `<application ...>` incluya `android:usesCleartextTraffic="true"` (para permitir peticiones HTTP a la IP local `192.168.x.x:3001` sin bloqueo SSL).

---

## 4. Generar el `.apk` Instalable

### Opción A: Desde Android Studio (Recomendado)
1. Abre el proyecto nativo desde `client/`:
   ```powershell
   npm run cap:android
   ```
2. Espera a que Android Studio termine la sincronización de Gradle (*Gradle Sync*).
3. En el menú superior selecciona: **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
4. Al finalizar, haz clic en **locate** o busca el `.apk` generado en:
   `client/android/app/build/outputs/apk/debug/app-debug.apk`

### Opción B: Desde Línea de Comandos (CLI sin abrir el IDE)
```powershell
cd client/android
.\gradlew.bat assembleDebug
```
El archivo instalable quedará listo en:
`client/android/app/build/outputs/apk/debug/app-debug.apk`

---

## 5. Puesta en Marcha en los Teléfonos / Tablets del Restaurante
1. Copia `app-debug.apk` a los teléfonos de **Meseros** y tablets de **Pizzería**, **Cocina** y **Caja** (o instálalo por cable USB con `adb install app-debug.apk`).
2. Abre la app, toca **`IP / Red`** arriba a la izquierda y guarda `http://IP_DEL_SERVIDOR:3001` hasta ver el indicador verde **"Servidor en línea"**.
3. Selecciona el rol fijo de cada dispositivo (`Mesero`, `Pizzería (KDS)`, `Cocina (KDS)` o `Caja`).
4. En las pantallas de **Pizzería** y **Cocina**, toca una vez al iniciar turno el botón **`🔇 Activar Sonido y Vibración`** para desbloquear el audio de alta potencia y verificar la alerta háptica.
