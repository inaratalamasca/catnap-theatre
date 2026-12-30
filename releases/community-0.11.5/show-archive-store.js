/* Catnap Host 0.10.33. Keep archive registration and receipts in extension-origin storage. */
(() => {
  'use strict';
  const SCRIPT_VERSION = '0.10.33';
  let database;

  function open() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open('catnap-show-archive', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('publishing');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => {
      database = undefined;
      throw error;
    });
    return database;
  }

  async function transaction(mode, operation) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const txn = db.transaction('publishing', mode);
      const result = operation(txn.objectStore('publishing'));
      txn.oncomplete = () => resolve(result.result);
      txn.onabort = () => reject(txn.error || Error('Could not save Catnap archive settings.'));
    });
  }

  globalThis.CatnapArchiveStore = {
    version: SCRIPT_VERSION,
    get: name => transaction('readonly', records => records.get(name)),
    set: (name, value) => transaction('readwrite', records => records.put(value, name))
  };
})();
