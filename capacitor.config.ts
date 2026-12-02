import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'org.aurapph.field',
  appName: 'AuraPPH',
  webDir: 'dist',
  backgroundColor: '#F4F2EC',
  android: {
    allowMixedContent: false,
  },
  plugins: {
    Camera: {
      permissions: ['camera', 'photos'],
    },
  },
};

export default config;
