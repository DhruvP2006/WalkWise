import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'in.walkwise.app',
  appName: 'WalkWise',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
