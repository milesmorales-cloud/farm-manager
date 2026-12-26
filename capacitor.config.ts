import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.farmmanager.app',
  appName: 'Farm Manager',
  webDir: 'dist',
  server: {
    androidScheme: 'https'
  },
  plugins: {
    CapacitorUpdater: {
      autoUpdate: false
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_farm',
      iconColor: '#10B981'
    }
  }
};

export default config;
