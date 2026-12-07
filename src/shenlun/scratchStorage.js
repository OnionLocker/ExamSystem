let opening;

function openScratchStorage() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('shenlun-scratch', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('papers');
      db.createObjectStore('strokes', { autoIncrement: true }).createIndex('paper', 'paper');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

function readLegacyScratch(key) {
  try {
    const raw = localStorage.getItem(key);
    const strokes = JSON.parse(raw);
    if (Array.isArray(strokes) && strokes.every((stroke) => Array.isArray(stroke?.pts))) {
      return { raw, strokes };
    }
  } catch {
    // An unreadable legacy value must not block new notes.
  }
  return null;
}

async function withScratch(key, action, clearing = false) {
  const db = await openScratchStorage();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['papers', 'strokes'], 'readwrite');
    const papers = transaction.objectStore('papers');
    const store = transaction.objectStore('strokes');
    const ready = papers.get(key);
    let legacy;
    let result;

    ready.onsuccess = () => {
      if (ready.result === undefined) {
        if (!clearing) {
          legacy = readLegacyScratch(key);
          for (const stroke of legacy?.strokes ?? []) store.add({ paper: key, stroke });
        }
        papers.put(true, key);
      }
      result = action(store);
    };
    transaction.onabort = () => reject(transaction.error || new Error('笔迹保存已中止'));
    transaction.oncomplete = () => {
      try {
        if (clearing || (legacy && localStorage.getItem(key) === legacy.raw)) localStorage.removeItem(key);
      } catch {
        // The committed migration marker prevents an old copy from being reimported.
      }
      resolve(result?.());
    };
  });
}

export function loadScratch(key) {
  return withScratch(key, (store) => {
    const request = store.index('paper').getAll(key);
    return () => request.result.map(({ stroke }) => stroke);
  });
}

export function appendScratch(key, strokes) {
  return withScratch(key, (store) => {
    for (const stroke of strokes) store.add({ paper: key, stroke });
  });
}

export function clearScratch(key) {
  return withScratch(key, (store) => {
    const request = store.index('paper').getAllKeys(key);
    request.onsuccess = () => {
      for (const id of request.result) store.delete(id);
    };
  }, true);
}
