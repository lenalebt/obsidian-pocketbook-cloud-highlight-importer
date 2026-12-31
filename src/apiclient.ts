import { Notice, requestUrl } from 'obsidian';
import type { RequestUrlParam, RequestUrlResponse } from 'obsidian';
import PocketbookCloudHighlightsImporterPlugin from './main';

export interface PocketbookCloudBookCover {
  width: number;
  height: number;
  path: string;
}
export interface PocketbookCloudBookMetadata {
  title: string;
  authors: string;
  year: string;
  isbn: string;
  cover: PocketbookCloudBookCover[];
}
export interface PocketbookCloudBook {
  id: string;
  title: string;
  fast_hash: string;
  path: string;
  link: string;
  created_at: Date;
  read_status: string;
  collections: string | string[] | null;
  metadata: PocketbookCloudBookMetadata;
}
export interface PocketbookCloudNoteInfo {
  type: string; //TODO: guess this can be an enum or so?
  uuid: string; // UUID type? should exist I guess
  updated: Date;
}
export interface PocketbookCloudColorType {
  value: string;
  updated: Date;
}
export interface PocketbookCloudNoteType {
  value: string;
  updated: Date;
}
export interface PocketbookCloudNoteContent {
  text: string;
  updated: Date;
}
export interface PocketbookCloudMarkType {
  anchor: string;
  created: Date;
  updated: Date;
}
export interface PocketbookCloudQuotationType {
  begin: string;
  end: string;
  text: string;
  updated: Date;
}
export interface PocketbookCloudNote {
  color: PocketbookCloudColorType;
  type: PocketbookCloudNoteType;
  note: PocketbookCloudNoteContent;
  mark: PocketbookCloudMarkType;
  quotation: PocketbookCloudQuotationType;
  uuid: string; //TODO: uuid type?
}

interface PocketbookCloudShopInfo {
  alias: string;
  name: string;
  shop_id: string;
}

const DEFAULT_MAX_RETRIES = 6;
const DEFAULT_INITIAL_RETRY_DELAY_MS = 1000;
const MAX_RETRY_DELAY_MS = 30000;
const MIN_REQUEST_INTERVAL_MS = 300;

export type SleepFunction = (ms: number) => Promise<void>;
export type RetryListener = (status: number, delayMs: number, attempt: number) => void;

const defaultSleep: SleepFunction = ms => new Promise(resolve => setTimeout(resolve, ms));

export interface RetryOptions {
  maxRetries?: number;
  initialDelayMs?: number;
  sleep?: SleepFunction;
  onRetry?: RetryListener;
}

function getErrorStatus(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
}

export async function requestWithRetry(request: () => Promise<RequestUrlResponse>, options: RetryOptions = {}): Promise<RequestUrlResponse> {
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const initialDelayMs = options.initialDelayMs ?? DEFAULT_INITIAL_RETRY_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;

  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      const status = getErrorStatus(error);
      const retryable = status === 429 || (status !== undefined && status >= 500);
      if (status === undefined || !retryable || attempt >= maxRetries) {
        throw error;
      }
      const delay = Math.min(initialDelayMs * 2 ** attempt, MAX_RETRY_DELAY_MS);
      options.onRetry?.(status, delay, attempt + 1);
      await sleep(delay);
    }
  }
}

/**
 * Main things to know about the API:
 *
 * - fast_hash is a hash of the book file, it is used to identify the book
 */
export class PocketbookCloudApiClient {
  onRetry?: RetryListener;
  private last_request_at = 0;

  constructor(private login_client: PocketbookCloudLoginClient) {}

  private async request(params: RequestUrlParam): Promise<RequestUrlResponse> {
    const elapsed = Date.now() - this.last_request_at;
    if (this.last_request_at > 0 && elapsed < MIN_REQUEST_INTERVAL_MS) {
      await defaultSleep(MIN_REQUEST_INTERVAL_MS - elapsed);
    }
    this.last_request_at = Date.now();
    return requestWithRetry(() => requestUrl(params), { onRetry: this.onRetry });
  }

  async getBooks(): Promise<PocketbookCloudBook[]> {
    const access_token = await this.login_client.getAccessToken();
    const books = await this.request({
      url: 'https://cloud.pocketbook.digital/api/v1.0/books?limit=500', //TODO: pagination!
      method: 'GET',
      headers: {
        Authorization: `Bearer ${access_token}`,
        'Cache-Control': 'no-cache',
      },
    }).then(response => response.json.items);

    return books;
  }

  async getHighlightIdsForBook(fast_hash: string): Promise<PocketbookCloudNoteInfo[]> {
    const access_token = await this.login_client.getAccessToken();

    // Make API request with comprehensive error handling
    const response = await this.request({
      url: `https://cloud.pocketbook.digital/api/v1.0/notes?` + new URLSearchParams({ fast_hash }), //TODO: pagination!? unsure, never had that many notes.
      method: 'GET',
      headers: {
        Authorization: `Bearer ${access_token}`,
        'Cache-Control': 'no-cache',
      },
    });

    // Check response status
    if (!response.status || response.status < 200 || response.status >= 300) {
      switch (response.status) {
        case 401:
          throw new Error('Unauthorized: Invalid or expired access token');
        case 403:
          throw new Error('Forbidden: Access denied to the requested resource');
        case 404:
          throw new Error('Not found: Book or highlights not found');
        case 429:
          throw new Error('Rate limit exceeded: Too many requests');
        case 500:
          throw new Error('Server error: Internal server error occurred');
        case 503:
          throw new Error('Service unavailable: Server is temporarily unavailable');
        default:
          throw new Error(`HTTP error ${response.status}: Request failed`);
      }
    }

    // Parse JSON response with error handling
    let highlights: PocketbookCloudNoteInfo[];
    try {
      highlights = response.json;

      // Validate response structure
      if (!Array.isArray(highlights)) {
        throw new Error('Invalid response format: Expected an array of highlights');
      }
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new Error('Invalid JSON response from server');
      }
      throw error;
    }

    return highlights;
  }

  async getHighlight(uuid: string, fast_hash: string): Promise<PocketbookCloudNote> {
    const access_token = await this.login_client.getAccessToken();
    const highlight = await this.request({
      url: `https://cloud.pocketbook.digital/api/v1.0/notes/${uuid}?` + new URLSearchParams({ fast_hash }),
      method: 'GET',
      headers: {
        Authorization: `Bearer ${access_token}`,
        'Cache-Control': 'no-cache',
      },
    }).then(response => response.json);

    return highlight;
  }

  //for some reason, the access tokens in the provided link seem to be invalid
  async getBookCover(book: PocketbookCloudBook): Promise<ArrayBuffer> {
    const access_token = await this.login_client.getAccessToken();
    const cover = await this.request({
      url: book.metadata.cover[0].path,
      method: 'GET',
      headers: {
        Authorization: `Bearer ${access_token}`,
        'Cache-Control': 'no-cache',
      },
    }).then(response => response.arrayBuffer);

    return cover;
  }
}

export class PocketbookCloudLoginClient {
  // these values are taken from a login session of the official pocketbook cloud app
  // apparently they're not using PKCE; I take this as public knowledge and simply check it in.
  private client_id: string = 'qNAx1RDb';
  private client_secret: string = 'K3YYSjCgDJNoWKdGVOyO1mrROp3MMZqqRNXNXTmh';

  constructor(
    private plugin: PocketbookCloudHighlightsImporterPlugin,
    private username: string,
    private password: string | null,
    private shop_name: string,
    private access_token: string | null,
    private refresh_token: string | null,
    private access_token_valid_until: Date
  ) {}

  async login() {
    // Validate required parameters
    if (!this.username || this.username.trim() === '') {
      new Notice('❌ Error: Username is required and cannot be empty');
    }

    if (!this.client_id || this.client_id.trim() === '') {
      new Notice('❌ Error: Client ID is required and cannot be empty');
    }

    if (!this.client_secret || this.client_secret.trim() === '') {
      new Notice('❌ Error: Client secret is required and cannot be empty');
    }

    const shops: PocketbookCloudShopInfo[] = await requestUrl({
      url:
        'https://cloud.pocketbook.digital/api/v1.0/auth/login?' +
        new URLSearchParams({
          username: this.username,
          client_id: this.client_id,
          client_secret: this.client_secret,
        }),
      method: 'GET',
      headers: {
        'Cache-Control': 'no-cache',
      },
    })
      .then(response => response.json)
      .then(data => {
        if (!data.providers) {
          throw new Error('Could not fetch login providers from Pocketbook Cloud: ' + (data.error_msg ?? 'unknown error'));
        }
        return data.providers.filter((item: PocketbookCloudShopInfo) => item.name.includes(this.shop_name));
      });

    const login_responses = await Promise.all(
      shops.map(async shop => {
        let result;
        try {
          if (this.refresh_token) {
            result = await requestUrl({
              url: 'https://cloud.pocketbook.digital/api/v1.0/auth/renew-token',
              method: 'POST',
              contentType: 'application/x-www-form-urlencoded',
              headers: {
                Authorization: `Bearer ${this.access_token}`,
              },
              body: new URLSearchParams({
                grant_type: 'refresh_token',
                refresh_token: this.refresh_token,
              }).toString(),
            }).then(response => response.json);
          } else if (this.password) {
            result = await requestUrl({
              url: `https://cloud.pocketbook.digital/api/v1.0/auth/login/${shop.alias}`,
              method: 'POST',
              contentType: 'application/x-www-form-urlencoded',
              body: new URLSearchParams({
                shop_id: shop.shop_id,
                username: this.username,
                password: this.password,
                client_id: this.client_id,
                client_secret: this.client_secret,
                grant_type: 'password',
                language: 'en',
              }).toString(),
            }).then(response => response.json);
          }
        } catch (error) {
          result = null;
        }
        return { shop, result };
      })
    );

    // use first defined response, if any
    const login_response = login_responses.filter(response => response.result).first();
    if (!login_response) {
      throw new Error('Could not log in to Pocketbook Cloud - check if username / password are correct.');
    }

    this.access_token = login_response.result.access_token;
    this.refresh_token = login_response.result.refresh_token;

    // sets the access token to expire 5 minutes before it actually does
    this.access_token_valid_until = new Date(Date.now() + login_response.result.expires_in * 1000 - 5 * 60 * 1000);

    this.plugin.settings.access_token = this.access_token!!;
    this.plugin.settings.refresh_token = this.refresh_token!!;
    this.plugin.settings.access_token_valid_until = this.access_token_valid_until;
    this.plugin.settings.shop_name = login_response.shop.name;
    await this.plugin.saveSettings();
  }

  async getAccessToken(): Promise<string> {
    // check if access token is still valid, use refresh token to get a new one, ...
    if (!this.access_token || this.access_token_valid_until < new Date()) {
      await this.login();
    }

    return this.access_token!!;
  }

  async getRefreshToken(): Promise<string> {
    if (!this.refresh_token) {
      await this.login();
    }

    return this.refresh_token!!;
  }

  getAccessTokenValidUntil(): Date {
    return this.access_token_valid_until;
  }
}
