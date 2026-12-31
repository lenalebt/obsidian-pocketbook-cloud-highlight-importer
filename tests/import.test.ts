import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { book_frontmatter, dataViewStructure, sanitizeBookTitle } from '../src/import';
import type { PocketbookCloudBook } from '../src/apiclient';

function makeBook(overrides: Partial<PocketbookCloudBook> = {}): PocketbookCloudBook {
  return {
    id: 'book-1',
    title: 'My Book',
    fast_hash: 'hash123',
    path: '/books/my-book.epub',
    link: 'https://example.test/my-book',
    created_at: new Date('2024-01-01T00:00:00Z'),
    read_status: 'reading',
    collections: ['Favorites', 'Sci-Fi'],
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

describe('sanitizeBookTitle', () => {
  it('strips characters that are unsafe in file names', () => {
    assert.equal(sanitizeBookTitle('A/B: C? D* E'), 'AB C D E');
  });
  it('keeps ordinary titles unchanged', () => {
    assert.equal(sanitizeBookTitle('Ordinary Title 123'), 'Ordinary Title 123');
  });
});

describe('book_frontmatter', () => {
  const book = makeBook();
  const content = book_frontmatter(book);

  it('wraps frontmatter in --- fences', () => {
    assert.ok(content.startsWith('---\n'));
    assert.ok(content.includes('\n---\n'));
  });
  it('includes book metadata in frontmatter', () => {
    assert.ok(content.includes('title: My Book'));
    assert.ok(content.includes('authors: Jane Doe'));
    assert.ok(content.includes('id: book-1'));
    assert.ok(content.includes('fast_hash: hash123'));
    assert.ok(content.includes('read_status: reading'));
  });
  it('lists collections as a yaml array', () => {
    assert.ok(content.includes('- Favorites'));
    assert.ok(content.includes('- Sci-Fi'));
  });
  it('handles string collections and missing collections', () => {
    const fromString = book_frontmatter(makeBook({ collections: 'A,B' }));
    assert.ok(fromString.includes('- A'));
    assert.ok(fromString.includes('- B'));
    const fromNull = book_frontmatter(makeBook({ collections: null }));
    assert.ok(fromNull.includes('collections: []'));
  });
});

describe('dataViewStructure', () => {
  const content = dataViewStructure('Books/My Book', makeBook());

  it('embeds a dataviewjs block querying the book highlights folder', () => {
    assert.ok(content.includes('```dataviewjs'));
    assert.ok(content.includes('FROM "Books/My Book/highlights"'));
    assert.ok(content.includes('WHERE book_id="book-1"'));
  });
});
