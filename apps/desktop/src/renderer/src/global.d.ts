/// <reference types="vite/client" />
interface Window {
  cashier?: {
    apiBase: string;
    deviceName: string;
    accessKey: string;
    localSetupToken: string;
  };
}
