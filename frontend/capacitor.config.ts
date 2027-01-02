interface CapacitorConfigShape {
  appId: string;
  appName: string;
  webDir: string;
  server?: { androidScheme?: string };
  ios?: { contentInset?: string };
}

const config: CapacitorConfigShape = {
  appId: "app.myworkshop.swatch",
  appName: "Лапка",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
  ios: {
    contentInset: "automatic",
  },
};

export default config;
