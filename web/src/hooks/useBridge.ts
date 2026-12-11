import { useEffect, useSyncExternalStore } from 'react';
import type { BridgeClient, BridgeSnapshot } from '../net/BridgeClient';

/** Starts the client for the lifetime of the component and subscribes to its snapshot. */
export function useBridge(client: BridgeClient): BridgeSnapshot {
  useEffect(() => {
    client.start();
    return () => client.stop();
  }, [client]);
  return useSyncExternalStore(client.subscribe, client.getSnapshot);
}
