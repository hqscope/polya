/** A `useSyncExternalStore` subscribe for a localStorage value: `storage` reports
 * changes from other tabs, `eventName` is dispatched for changes in this one. */
export function storageSubscriber(eventName: string) {
  return (notify: () => void) => {
    window.addEventListener("storage", notify);
    window.addEventListener(eventName, notify);
    return () => {
      window.removeEventListener("storage", notify);
      window.removeEventListener(eventName, notify);
    };
  };
}
