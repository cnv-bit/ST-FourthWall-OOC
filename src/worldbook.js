import { saveMetadataDebounced } from '../../../../extensions.js';
import { loadWorldInfo, updateWorldInfoList, world_names } from '../../../../world-info.js';
import { getStore } from './storage.js';

function normalizeEntry(bookName, entry) {
    const key = Array.isArray(entry?.key) ? entry.key.filter(Boolean) : [];
    const keysecondary = Array.isArray(entry?.keysecondary) ? entry.keysecondary.filter(Boolean) : [];
    const comment = String(entry?.comment || '').trim();
    const label = comment || key.join(', ') || `Entry ${entry?.uid ?? ''}`;
    return {
        book: bookName,
        uid: entry?.uid,
        key,
        keysecondary,
        comment,
        label,
        content: String(entry?.content || ''),
        enabled: !entry?.disable,
    };
}

export async function getWorldbookData(selectedBook = '') {
    if (!Array.isArray(world_names)) {
        try {
            await updateWorldInfoList();
        } catch {}
    }
    const books = Array.isArray(world_names) ? world_names.slice().sort((a, b) => String(a).localeCompare(String(b))) : [];
    const bookName = selectedBook && books.includes(selectedBook) ? selectedBook : '';
    let entries = [];

    if (bookName) {
        const data = await loadWorldInfo(bookName);
        entries = Object.values(data?.entries || {})
            .map(entry => normalizeEntry(bookName, entry))
            .sort((a, b) => String(a.label).localeCompare(String(b.label)));
    }

    return { books, selectedBook: bookName, entries };
}

export function setSelectedWorldbookEntry(bookName, uid, entries = []) {
    const store = getStore();
    const selected = entries.find(entry => String(entry.uid) === String(uid));

    store.selectedWorldbook = bookName || '';
    store.selectedCharacterEntries = selected ? [selected] : [];
    saveMetadataDebounced?.();

    return store;
}

export function setSelectedMemoryWorldbookEntry(bookName, uid, entries = []) {
    const store = getStore();
    const selected = entries.find(entry => String(entry.uid) === String(uid));

    store.selectedMemoryWorldbook = bookName || '';
    store.selectedMemoryEntries = selected ? [selected] : [];
    saveMetadataDebounced?.();

    return store;
}
