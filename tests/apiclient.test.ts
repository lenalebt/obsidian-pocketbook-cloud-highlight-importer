import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { requestWithRetry } from '../src/apiclient';
import type { RequestUrlResponse } from 'obsidian';

function makeResponse(): RequestUrlResponse {
	return { status: 200, json: {}, headers: {}, arrayBuffer: new ArrayBuffer(0) } as RequestUrlResponse;
}

function httpError(status: number): Error {
	return Object.assign(new Error(`Request failed, status ${status}`), { status });
}

describe('requestWithRetry', () => {
	it('returns the response without sleeping when the request succeeds', async () => {
		const sleeps: number[] = [];
		let calls = 0;
		const response = await requestWithRetry(
			async () => {
				calls++;
				return makeResponse();
			},
			{ sleep: async ms => void sleeps.push(ms) }
		);
		assert.equal(response.status, 200);
		assert.equal(calls, 1);
		assert.deepEqual(sleeps, []);
	});

	it('retries on 429 with exponential backoff and eventually succeeds', async () => {
		const sleeps: number[] = [];
		let calls = 0;
		const response = await requestWithRetry(
			async () => {
				calls++;
				if (calls < 3) throw httpError(429);
				return makeResponse();
			},
			{ initialDelayMs: 10, sleep: async ms => void sleeps.push(ms) }
		);
		assert.equal(response.status, 200);
		assert.equal(calls, 3);
		assert.deepEqual(sleeps, [10, 20]);
	});

	it('reports the retry wait before sleeping', async () => {
		const events: { status: number; delayMs: number; attempt: number }[] = [];
		let calls = 0;
		await requestWithRetry(
			async () => {
				calls++;
				if (calls === 1) throw httpError(429);
				return makeResponse();
			},
			{
				initialDelayMs: 10,
				sleep: async () => {},
				onRetry: (status, delayMs, attempt) => events.push({ status, delayMs, attempt }),
			}
		);
		assert.deepEqual(events, [{ status: 429, delayMs: 10, attempt: 1 }]);
	});

	it('retries on 5xx errors', async () => {
		let calls = 0;
		const response = await requestWithRetry(
			async () => {
				calls++;
				if (calls === 1) throw httpError(503);
				return makeResponse();
			},
			{ initialDelayMs: 1, sleep: async () => {} }
		);
		assert.equal(response.status, 200);
		assert.equal(calls, 2);
	});

	it('throws the last error after maxRetries is exhausted', async () => {
		const sleeps: number[] = [];
		let calls = 0;
		await assert.rejects(
			requestWithRetry(
				async () => {
					calls++;
					throw httpError(429);
				},
				{ maxRetries: 2, initialDelayMs: 10, sleep: async ms => void sleeps.push(ms) }
			),
			(error: Error) => {
				assert.equal((error as { status?: number }).status, 429);
				return true;
			}
		);
		assert.equal(calls, 3);
		assert.deepEqual(sleeps, [10, 20]);
	});

	it('does not retry on non-retryable errors like 401', async () => {
		const sleeps: number[] = [];
		let calls = 0;
		await assert.rejects(
			requestWithRetry(
				async () => {
					calls++;
					throw httpError(401);
				},
				{ sleep: async ms => void sleeps.push(ms) }
			),
			/status 401/
		);
		assert.equal(calls, 1);
		assert.deepEqual(sleeps, []);
	});

	it('does not retry on errors without an HTTP status', async () => {
		let calls = 0;
		await assert.rejects(
			requestWithRetry(
				async () => {
					calls++;
					throw new Error('network down');
				},
				{ sleep: async () => {} }
			),
			/network down/
		);
		assert.equal(calls, 1);
	});
});
