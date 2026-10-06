import { contextBridge, ipcRenderer } from 'electron';

export interface SecureStorageDiagnosticsDto {
  backend: string;
  isNativeEncryptionAvailable: boolean;
  platform: string;
  fallbackReason: string | null;
  storageDir: string;
  vaultPath: string;
  keyPath: string;
}

export interface NativeApi {
  getRuntimeConfig: () => Promise<{
    port: number;
    bindAddress: string;
    loopbackSecret: string;
    version: string;
  }>;
  getAppInfo: () => Promise<{
    version: string;
    platform: string;
    isPackaged: boolean;
  }>;
  secureStorage: {
    getDiagnostics: () => Promise<SecureStorageDiagnosticsDto>;
    getSecret: (key: string) => Promise<string | null>;
    setSecret: (key: string, value: string) => Promise<void>;
    deleteSecret: (key: string) => Promise<boolean>;
    hasSecret: (key: string) => Promise<boolean>;
  };
}

const nativeApi: NativeApi = {
  getRuntimeConfig: () => ipcRenderer.invoke('get-runtime-config'),
  getAppInfo: () => ipcRenderer.invoke('get-app-info'),
  secureStorage: {
    getDiagnostics: () => ipcRenderer.invoke('secure-storage:diagnostics'),
    getSecret: (key: string) => ipcRenderer.invoke('secure-storage:get', key),
    setSecret: (key: string, value: string) => ipcRenderer.invoke('secure-storage:set', key, value),
    deleteSecret: (key: string) => ipcRenderer.invoke('secure-storage:delete', key),
    hasSecret: (key: string) => ipcRenderer.invoke('secure-storage:has', key),
  }
};

contextBridge.exposeInMainWorld('posNative', nativeApi);
