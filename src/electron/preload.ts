import { contextBridge, ipcRenderer } from 'electron';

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
}

const nativeApi: NativeApi = {
  getRuntimeConfig: () => ipcRenderer.invoke('get-runtime-config'),
  getAppInfo: () => ipcRenderer.invoke('get-app-info'),
};

contextBridge.exposeInMainWorld('posNative', nativeApi);
