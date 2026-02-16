import { isGameProcess } from './GameDetection';

export interface ActiveWindowMetadata {
  processName?: string;
  windowTitle?: string;
  isLikelyGameProcess?: boolean;
}

type ActiveWindowOwnerInfo = {
  name?: string;
};

type ActiveWindowInfo = {
  title?: string;
  owner?: ActiveWindowOwnerInfo;
};

type GetWindowsModule = {
  activeWindow: () => Promise<ActiveWindowInfo | undefined>;
};

const dynamicImport = new Function('modulePath', 'return import(modulePath)') as (
  modulePath: string
) => Promise<GetWindowsModule>;

let getWindowsLoader: Promise<GetWindowsModule | null> | null = null;

async function loadGetWindowsModule(): Promise<GetWindowsModule | null> {
  if (getWindowsLoader) {
    return getWindowsLoader;
  }

  getWindowsLoader = (async () => {
    try {
      const imported = await dynamicImport('get-windows');
      if (typeof imported?.activeWindow === 'function') {
        return imported;
      }
      console.debug('[ActiveWindowService] get-windows loaded but activeWindow() was unavailable.');
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.debug(`[ActiveWindowService] Failed to load get-windows: ${message}`);
      return null;
    }
  })();

  return getWindowsLoader;
}

export class ActiveWindowService {
  async getActiveWindowMetadata(): Promise<ActiveWindowMetadata> {
    console.debug('[ActiveWindowService] getActiveWindowMetadata invoked.');

    if (process.platform !== 'win32') {
      console.debug('[ActiveWindowService] Non-Windows platform detected; returning empty metadata.');
      return {};
    }

    try {
      const getWindows = await loadGetWindowsModule();
      if (!getWindows) {
        console.debug('[ActiveWindowService] get-windows unavailable; returning empty metadata.');
        return {};
      }

      const windowInfo = await getWindows.activeWindow();
      const processName = windowInfo?.owner?.name?.trim() || undefined;
      const windowTitle = windowInfo?.title?.trim() || undefined;
      const isLikelyGameProcess = isGameProcess(processName);

      console.debug(
        `[ActiveWindowService] Metadata resolved. processName=${processName || 'undefined'}, windowTitle=${windowTitle || 'undefined'}, isLikelyGameProcess=${isLikelyGameProcess}`
      );

      return {
        processName,
        windowTitle,
        isLikelyGameProcess
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.debug(`[ActiveWindowService] Failed to read active window metadata: ${message}`);
      return {};
    }
  }
}
