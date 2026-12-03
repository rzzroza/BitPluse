'use strict';

(function attachCandleStore(root, factory) {
  const store = factory(root);
  if (root) root.BitPulseCandleStore = store;
})(typeof globalThis === 'undefined' ? this : globalThis, function createCandleStore(root) {
  const DATABASE_NAME = 'bitpulse-market-history';
  const DATABASE_VERSION = 2;
  const STORE_NAME = 'candles';
  const COVERAGE_STORE = 'coverage';
  const EMPTY_COVERAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  let databasePromise = null;
  let disabled = false;

  function openDatabase() {
    if (disabled || !root || !root.indexedDB) return Promise.resolve(null);
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve) => {
      let request;
      try {
        request = root.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      } catch {
        disabled = true;
        resolve(null);
        return;
      }
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          const store = database.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('marketTime', ['symbol', 'interval', 'time'], { unique: true });
        }
        if (!database.objectStoreNames.contains(COVERAGE_STORE)) {
          const coverage = database.createObjectStore(COVERAGE_STORE, { keyPath: 'id' });
          coverage.createIndex('marketStart', ['symbol', 'interval', 'startTime'], {
            unique: true,
          });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => {
        disabled = true;
        resolve(null);
      };
      request.onblocked = () => {
        disabled = true;
        resolve(null);
      };
    });
    return databasePromise;
  }

  function readRange(symbol, interval, startTime, endTime) {
    return openDatabase().then(
      (database) =>
        new Promise((resolve) => {
          if (!database) return resolve([]);
          let transaction;
          try {
            transaction = database.transaction(STORE_NAME, 'readonly');
          } catch {
            return resolve([]);
          }
          const records = [];
          let request;
          try {
            const range = root.IDBKeyRange.bound(
              [symbol, interval, startTime],
              [symbol, interval, endTime],
            );
            request = transaction.objectStore(STORE_NAME).index('marketTime').openCursor(range);
          } catch {
            return resolve([]);
          }
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return;
            records.push(cursor.value.candle);
            cursor.continue();
          };
          transaction.oncomplete = () => resolve(records);
          transaction.onerror = transaction.onabort = () => resolve([]);
        }),
    );
  }

  function writeCandles(symbol, interval, candles) {
    if (!Array.isArray(candles) || !candles.length) return Promise.resolve(true);
    return openDatabase().then(
      (database) =>
        new Promise((resolve) => {
          if (!database) return resolve(false);
          let transaction;
          try {
            transaction = database.transaction(STORE_NAME, 'readwrite');
          } catch {
            return resolve(false);
          }
          const objectStore = transaction.objectStore(STORE_NAME);
          try {
            for (const candle of candles) {
              if (!candle || !Number.isSafeInteger(candle.time)) continue;
              const id = `${symbol}:${interval}:${candle.time}`;
              objectStore.put({ id, symbol, interval, time: candle.time, candle });
            }
          } catch {
            return resolve(false);
          }
          transaction.oncomplete = () => resolve(true);
          transaction.onerror = transaction.onabort = () => resolve(false);
        }),
    );
  }

  function markEmptyRange(symbol, interval, startTime, endTime) {
    return openDatabase().then(
      (database) =>
        new Promise((resolve) => {
          if (!database) return resolve(false);
          let transaction;
          try {
            transaction = database.transaction(COVERAGE_STORE, 'readwrite');
          } catch {
            return resolve(false);
          }
          const id = `${symbol}:${interval}:${startTime}:${endTime}`;
          try {
            transaction.objectStore(COVERAGE_STORE).put({
              id,
              symbol,
              interval,
              startTime,
              endTime,
              expiresAt: Date.now() + EMPTY_COVERAGE_TTL_MS,
            });
          } catch {
            return resolve(false);
          }
          transaction.oncomplete = () => resolve(true);
          transaction.onerror = transaction.onabort = () => resolve(false);
        }),
    );
  }

  function findKnownEmptyEnd(symbol, interval, time) {
    return openDatabase().then(
      (database) =>
        new Promise((resolve) => {
          if (!database) return resolve(null);
          let transaction;
          try {
            transaction = database.transaction(COVERAGE_STORE, 'readonly');
          } catch {
            return resolve(null);
          }
          let request;
          try {
            const range = root.IDBKeyRange.bound([symbol, interval, 0], [symbol, interval, time]);
            request = transaction
              .objectStore(COVERAGE_STORE)
              .index('marketStart')
              .openCursor(range, 'prev');
          } catch {
            return resolve(null);
          }
          let endTime = null;
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return;
            const record = cursor.value;
            if (
              record.startTime <= time &&
              record.endTime >= time &&
              record.expiresAt > Date.now()
            ) {
              endTime = record.endTime;
              return;
            }
            cursor.continue();
          };
          transaction.oncomplete = () => resolve(endTime);
          transaction.onerror = transaction.onabort = () => resolve(null);
        }),
    );
  }

  function clear() {
    return openDatabase().then(
      (database) =>
        new Promise((resolve) => {
          if (!database) return resolve(false);
          let transaction;
          try {
            transaction = database.transaction([STORE_NAME, COVERAGE_STORE], 'readwrite');
          } catch {
            return resolve(false);
          }
          transaction.objectStore(STORE_NAME).clear();
          transaction.objectStore(COVERAGE_STORE).clear();
          transaction.oncomplete = () => resolve(true);
          transaction.onerror = transaction.onabort = () => resolve(false);
        }),
    );
  }

  return Object.freeze({
    readRange,
    writeCandles,
    markEmptyRange,
    findKnownEmptyEnd,
    clear,
    isAvailable: () => !disabled && !!root && !!root.indexedDB,
  });
});
