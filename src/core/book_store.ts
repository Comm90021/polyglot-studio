import type { ParsedBook } from './book_parser';

export interface StoredBookMeta {
  id: string;
  title: string;
  author: string;
  format: 'epub' | 'txt';
  totalChars: number;
  chapterCount: number;
  addedAt: string;
}

export interface BookProgress {
  bookId: string;
  chapterIdx: number;
  paraIdx: number;
  updatedAt: string;
}

const DB_NAME = 'polyglot_books_db';
const DB_VERSION = 1;
const STORE_BOOKS = 'books';
const PROGRESS_LS_KEY = 'pg_book_progress';

function openBooksDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed opening books DB'));
  });
}

function lsProgressMap(): Record<string, BookProgress> {
  try {
    const raw = localStorage.getItem(PROGRESS_LS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, BookProgress>) : {};
  } catch {
    return {};
  }
}

export const bookStore = {
  async saveBook(book: ParsedBook): Promise<void> {
    const db = await openBooksDb();
    const record = { ...book, addedAt: new Date().toISOString() };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BOOKS, 'readwrite');
      tx.objectStore(STORE_BOOKS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed saving book'));
    });
    db.close();
  },

  async listBooks(): Promise<StoredBookMeta[]> {
    try {
      const db = await openBooksDb();
      const rows = await new Promise<Array<ParsedBook & { addedAt?: string }>>((resolve, reject) => {
        const tx = db.transaction(STORE_BOOKS, 'readonly');
        const req = tx.objectStore(STORE_BOOKS).getAll();
        req.onsuccess = () => resolve((req.result as Array<ParsedBook & { addedAt?: string }>) || []);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return rows
        .map((b) => ({
          id: b.id,
          title: b.title,
          author: b.author,
          format: b.format,
          totalChars: b.totalChars,
          chapterCount: b.chapters.length,
          addedAt: b.addedAt || '',
        }))
        .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    } catch {
      return [];
    }
  },

  async getBook(id: string): Promise<ParsedBook | null> {
    try {
      const db = await openBooksDb();
      const res = await new Promise<ParsedBook | null>((resolve, reject) => {
        const tx = db.transaction(STORE_BOOKS, 'readonly');
        const req = tx.objectStore(STORE_BOOKS).get(id);
        req.onsuccess = () => resolve((req.result as ParsedBook | undefined) || null);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return res;
    } catch {
      return null;
    }
  },

  async deleteBook(id: string): Promise<void> {
    const db = await openBooksDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BOOKS, 'readwrite');
      tx.objectStore(STORE_BOOKS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    const map = lsProgressMap();
    delete map[id];
    localStorage.setItem(PROGRESS_LS_KEY, JSON.stringify(map));
  },

  getProgress(bookId: string): BookProgress | null {
    return lsProgressMap()[bookId] || null;
  },

  saveProgress(bookId: string, chapterIdx: number, paraIdx = 0): void {
    const map = lsProgressMap();
    map[bookId] = {
      bookId,
      chapterIdx,
      paraIdx,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(PROGRESS_LS_KEY, JSON.stringify(map));
  },
};
