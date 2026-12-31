import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Notice, TFile } from 'obsidian';
import type { App } from 'obsidian';
import { PocketbookCloudHighlightsImporter } from '../src/import';
import type { PocketbookCloudApiClient, PocketbookCloudBook, PocketbookCloudNote, PocketbookCloudNoteInfo, RetryListener } from '../src/apiclient';
import type PocketbookCloudHighlightsImporterPlugin from '../src/main';
import type { PocketbookCloudHighlightsImporterPluginSettings } from '../src/settings';

const noticeMessages = (Notice as unknown as { messages: string[] }).messages;
type NoticeState = { message: string; duration?: number; hidden: boolean };
const noticeInstances = (Notice as unknown as { instances: NoticeState[] }).instances;

function makeBook(overrides: Partial<PocketbookCloudBook> = {}): PocketbookCloudBook {
	return {
		id: 'book-1',
		title: 'My Book',
		fast_hash: 'hash123',
		path: '/books/my-book.epub',
		link: 'https://example.test/my-book',
		created_at: new Date('2024-01-01T00:00:00Z'),
		read_status: 'reading',
		collections: [],
		metadata: {
			title: 'My Book',
			authors: 'Jane Doe',
			year: '2020',
			isbn: '978-3-16-148410-0',
			cover: [],
		},
		...overrides,
	};
}

function makeNoteInfo(uuid: string): PocketbookCloudNoteInfo {
	return { type: 'highlight', uuid, updated: new Date('2024-01-01T00:00:00Z') };
}

function makeNote(uuid: string): PocketbookCloudNote {
	return {
		color: { value: 'yellow', updated: new Date('2024-01-01T00:00:00Z') },
		type: { value: 'highlight', updated: new Date('2024-01-01T00:00:00Z') },
		note: { text: '', updated: new Date('2024-01-01T00:00:00Z') },
		mark: { anchor: '', created: new Date('2024-01-01T00:00:00Z'), updated: new Date('2024-01-01T00:00:00Z') },
		quotation: { begin: '', end: '', text: `Quote ${uuid}`, updated: new Date('2024-01-01T00:00:00Z') },
		uuid,
	};
}

function makeApp() {
	const files = new Map<string, string>();
	const folders = new Set<string>();
	const vault = {
		getAbstractFileByPath: (path: string) => {
			if (files.has(path)) {
				const file = Object.create(TFile.prototype);
				file.path = path;
				return file;
			}
			if (folders.has(path)) return { path };
			return null;
		},
		createFolder: async (path: string) => void folders.add(path),
		create: async (path: string, content: string) => void files.set(path, content),
		modify: async (file: { path: string }, content: string) => void files.set(file.path, content),
		read: async (file: { path: string }) => files.get(file.path) ?? '',
	};
	return { app: { vault } as unknown as App, files, folders };
}

function makeImporter(apiClient: Partial<PocketbookCloudApiClient>) {
	const { app, files, folders } = makeApp();
	const settings: PocketbookCloudHighlightsImporterPluginSettings = {
		username: '',
		shop_name: '',
		access_token: '',
		access_token_valid_until: new Date(),
		refresh_token: '',
		import_folder: 'Books',
		flat_structure: true,
	};
	const plugin = { settings } as unknown as PocketbookCloudHighlightsImporterPlugin;
	const importer = new PocketbookCloudHighlightsImporter(app, plugin, settings);
	importer.api_client = apiClient as unknown as PocketbookCloudApiClient;
	return { importer, files, folders };
}

describe('PocketbookCloudHighlightsImporter.importHighlights', () => {
	beforeEach(() => {
		noticeMessages.length = 0;
		noticeInstances.length = 0;
	});

	it('continues importing the remaining books when one book fails', async () => {
		const books = [
			makeBook({ id: '1', title: 'Book One', fast_hash: 'hash1' }),
			makeBook({ id: '2', title: 'Book Two', fast_hash: 'hash2' }),
			makeBook({ id: '3', title: 'Book Three', fast_hash: 'hash3' }),
		];
		const requested: string[] = [];
		const { importer } = makeImporter({
			getBooks: async () => books,
			getHighlightIdsForBook: async (fast_hash: string) => {
				requested.push(fast_hash);
				if (fast_hash === 'hash2') throw new Error('Rate limit exceeded: Too many requests');
				return [];
			},
		});

		await importer.importHighlights();

		assert.deepEqual(requested, ['hash1', 'hash2', 'hash3']);
		const finalNotice = noticeMessages[noticeMessages.length - 1];
		assert.match(finalNotice, /1 book\(s\) failed to import/);
		assert.match(finalNotice, /Book Two/);
	});

	it('reports success when all books import', async () => {
		const { importer } = makeImporter({
			getBooks: async () => [makeBook()],
			getHighlightIdsForBook: async () => [],
		});

		await importer.importHighlights();

		assert.equal(noticeMessages[noticeMessages.length - 1], 'Import finished.');
	});

	it('shows the book-list fetch immediately and keeps the final notice visible', async () => {
		let resolveBooks: (books: PocketbookCloudBook[]) => void = () => {};
		const booksPromise = new Promise<PocketbookCloudBook[]>(resolve => {
			resolveBooks = resolve;
		});
		const { importer } = makeImporter({ getBooks: () => booksPromise });

		const importing = importer.importHighlights();

		assert.equal(noticeInstances.length, 1);
		assert.equal(noticeInstances[0].message, 'Fetching book list...');
		assert.equal(noticeInstances[0].duration, 0);
		resolveBooks([]);
		await importing;
		assert.equal(noticeInstances.length, 1);
		assert.equal(noticeInstances[0].message, 'Import finished.');
		assert.equal(noticeInstances[0].hidden, false);
	});

	it('keeps a book-list failure visible', async () => {
		const { importer } = makeImporter({
			getBooks: async () => {
				throw new Error('offline');
			},
		});

		await assert.rejects(importer.importHighlights(), /offline/);

		assert.equal(noticeInstances.length, 1);
		assert.equal(noticeInstances[0].duration, 0);
		assert.equal(noticeInstances[0].message, 'Import failed: offline');
	});

	it('updates the same persistent notice while waiting after a 429', async () => {
		const apiClient = {
			onRetry: undefined as RetryListener | undefined,
			getBooks: async () => [makeBook()],
			getHighlightIdsForBook: async function () {
				this.onRetry?.(429, 1000, 1);
				return [];
			},
		};
		const { importer } = makeImporter(apiClient);

		await importer.importHighlights();

		assert.equal(noticeInstances.length, 1);
		assert.equal(noticeInstances[0].duration, 0);
		assert.ok(noticeMessages.some(message => message.includes('rate limit (429)') && message.includes('retry 1 in 1s')));
		assert.equal(noticeInstances[0].message, 'Import finished.');
	});

	it('fetches highlight details sequentially instead of in parallel', async () => {
		let active = 0;
		let maxActive = 0;
		const { importer, files } = makeImporter({
			getBooks: async () => [makeBook()],
			getHighlightIdsForBook: async () => [makeNoteInfo('u1'), makeNoteInfo('u2'), makeNoteInfo('u3')],
			getHighlight: async (uuid: string) => {
				active++;
				maxActive = Math.max(maxActive, active);
				await new Promise(resolve => setTimeout(resolve, 10));
				active--;
				return makeNote(uuid);
			},
		});

		await importer.importHighlights();

		assert.equal(maxActive, 1);
		assert.equal(noticeMessages[noticeMessages.length - 1], 'Import finished.');
		const written = files.get('Books/My Book.md');
		assert.ok(written);
		assert.ok(written.includes('Authors: [[Jane Doe]]'));
		assert.ok(written.includes('Quote u1'));
		assert.ok(written.includes('Quote u2'));
		assert.ok(written.includes('Quote u3'));
	});
});
