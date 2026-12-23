import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'co.facturapyme.pos',
  appName: 'Factura Pyme POS',
  webDir: 'dist',
  server: {
    // Permite conectar el APK por Wi-Fi local (HTTP) al servidor POS del restaurante (ej. http://192.168.1.50:3001)
    androidScheme: 'http',
    cleartext: true,
  },
};

export default config;
