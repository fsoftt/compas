export interface StorageUsage {
  usage: number;
  quota: number;
}

/** Space used by this app on the device (undefined when the browser does not say). */
export async function storageUsage(): Promise<StorageUsage | undefined> {
  try {
    const e = await navigator.storage?.estimate?.();
    if (e && typeof e.usage === 'number' && typeof e.quota === 'number')
      return { usage: e.usage, quota: e.quota };
  } catch {
    /* not available */
  }
  return undefined;
}

export async function isPersisted(): Promise<boolean> {
  try {
    return (await navigator.storage?.persisted?.()) ?? false;
  } catch {
    return false;
  }
}

/** Ask the browser not to clear our data under storage pressure. */
export async function requestPersist(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
