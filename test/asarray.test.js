import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { ExtendedIterable } from '../index.js';

const indexUrl = new URL('../index.js', import.meta.url).href;

const ok = (value) => () => ({ value, done: false });
const okAsync = (value) => () => Promise.resolve({ value, done: false });
const end = () => ({ value: undefined, done: true });
const endAsync = () => Promise.resolve(end());
const rejectWith = (reason) => () => Promise.reject(reason);
const throwSync = (reason) => () => {
	throw reason;
};

function scripted(...attempts) {
	const iterable = new ExtendedIterable();
	iterable.iterations = 0;
	iterable.iterate = () => {
		const attempt = Math.min(iterable.iterations++, attempts.length - 1);
		const steps = attempts[attempt];
		let step = 0;
		return { next: () => steps[step++]() };
	};
	return iterable;
}

const PENDING = Symbol('pending');
// Fail fast instead of waiting for the runner timeout.
async function settle(promise, ms = 100) {
	let timer;
	const pending = new Promise((resolve) => {
		timer = setTimeout(resolve, ms, PENDING);
	});
	try {
		return await Promise.race([
			Promise.resolve(promise).then(
				(resolved) => ({ resolved }),
				(rejected) => ({ rejected }),
			),
			pending,
		]);
	} finally {
		clearTimeout(timer);
	}
}

test('asArray returns the array synchronously for a synchronous source', () => {
	const iterable = new ExtendedIterable([1, 2, 3]);
	const array = iterable.asArray;
	assert.deepEqual(array, [1, 2, 3]);
	assert.equal(array.iterable, iterable);
	assert.equal(iterable.asArray, array);
	assert.deepEqual(new ExtendedIterable([]).asArray, []);
});

test('asArray resolves an async source and caches the array', async () => {
	const iterable = scripted([okAsync(1), ok(2), okAsync(3), endAsync]);
	const promise = iterable.asArray;
	assert.equal(promise.iterable, iterable);
	assert.equal(iterable.asArray, promise);
	const array = await promise;
	assert.deepEqual(array, [1, 2, 3]);
	assert.equal(array.iterable, iterable);
	assert.equal(iterable.asArray, array);
	assert.equal(iterable.iterations, 1);
});

test('asArray rejects with the error when next() rejects', async () => {
	const denied = new Error('denied');
	const iterable = scripted([okAsync(1), rejectWith(denied)]);
	assert.deepEqual(await settle(iterable.asArray), { rejected: denied });
});

test('asArray rejects when next() throws after an async step', async () => {
	const boom = new Error('boom');
	const iterable = scripted([okAsync(1), throwSync(boom)]);
	assert.deepEqual(await settle(iterable.asArray), { rejected: boom });
});

test('asArray rejects when the first next() throws, and caches the rejection', async () => {
	const boom = new Error('boom');
	const iterable = scripted([throwSync(boom)], [ok(1), end]);
	const first = iterable.asArray;
	assert.deepEqual(await settle(first), { rejected: boom });
	assert.equal(iterable.asArray, first);
	assert.equal(iterable.iterations, 1);
});

test('asArray rejects when iterate() throws, and caches the rejection', async () => {
	const boom = new Error('boom');
	const iterable = new ExtendedIterable();
	let iterations = 0;
	iterable.iterate = () => {
		if (iterations++ === 0) throw boom;
		const steps = [ok(1), end];
		let step = 0;
		return { next: () => steps[step++]() };
	};
	const first = iterable.asArray;
	assert.deepEqual(await settle(first), { rejected: boom });
	assert.equal(iterable.asArray, first);
	assert.equal(iterations, 1);
});

test('a falsy rejection reason is still a cached failure', async () => {
	const sources = [undefined, null, 0, ''].map((reason) => [
		reason,
		scripted([okAsync(1), rejectWith(reason)], [ok(2), end]),
	]);
	sources.push([undefined, scripted([throwSync(undefined)], [ok(2), end])]);
	for (const [reason, iterable] of sources) {
		const first = iterable.asArray;
		assert.deepEqual(await settle(first), { rejected: reason });
		assert.equal(iterable.asArray, first);
		assert.equal(iterable.iterations, 1);
	}
});

test('concurrent and later asArray reads share one iteration and its rejection', async () => {
	const denied = new Error('denied');
	const iterable = scripted(
		[okAsync(1), rejectWith(denied)],
		[okAsync(2), okAsync(3), endAsync],
	);
	const first = iterable.asArray;
	assert.equal(iterable.asArray, first);
	assert.deepEqual(await settle(first), { rejected: denied });
	assert.equal(iterable.asArray, first);
	assert.equal(iterable.iterations, 1);
});

test('a failed generator source keeps its rejection instead of collecting an empty array', async () => {
	const boom = new Error('boom');
	function* generate() {
		yield 1;
		throw boom;
	}
	for (const iterable of [
		new ExtendedIterable(generate()),
		new ExtendedIterable(generate()).map((value) => value * 2),
	]) {
		const first = iterable.asArray;
		assert.deepEqual(await settle(first), { rejected: boom });
		assert.equal(iterable.asArray, first);
	}
});

test('toJSON over a failing source iterates once and exposes the rejection', async () => {
	const boom = new Error('boom');
	const iterable = scripted([throwSync(boom)]);
	const thrown = [];
	for (let i = 0; i < 2; i++) {
		try {
			iterable.toJSON();
		} catch (error) {
			thrown.push(error);
		}
	}
	assert.match(thrown[0].message, /asArray/);
	assert.equal(thrown[1].resolution, thrown[0].resolution);
	assert.equal(iterable.iterations, 1);
	assert.deepEqual(await settle(thrown[0].resolution), { rejected: boom });
});

test('handled asArray failures and caught toJSON errors do not terminate a strict-unhandled-rejections process', () => {
	const script = `
		import { ExtendedIterable } from ${JSON.stringify(indexUrl)};
		const scripted = (...steps) => {
			const iterable = new ExtendedIterable();
			iterable.iterate = () => {
				let step = 0;
				return { next: () => steps[step++]() };
			};
			return iterable;
		};
		const okAsync = (value) => () => Promise.resolve({ value, done: false });
		const failing = () => [
			scripted(okAsync(1), () => Promise.reject(new Error('rejected next'))),
			scripted(okAsync(1), () => { throw new Error('thrown next'); }),
			scripted(() => { throw new Error('thrown first next'); }),
		];
		for (const iterable of failing()) {
			await iterable.asArray.then(
				() => { throw new Error('expected a rejection'); },
				() => {},
			);
		}
		for (const iterable of failing()) {
			try {
				JSON.stringify(iterable);
			} catch {}
		}
		await new Promise((resolve) => setImmediate(resolve));
	`;
	execFileSync(
		process.execPath,
		['--unhandled-rejections=strict', '--input-type=module', '--eval', script],
		{ timeout: 10000, stdio: 'pipe' },
	);
});

test('repeated caught toJSON calls on a pending collection attach one handler', async () => {
	let finish;
	const iterable = scripted([() => new Promise((resolve) => (finish = resolve)), end]);
	const promise = iterable.asArray;
	let reactions = 0;
	const then = promise.then;
	promise.then = function (...args) {
		reactions++;
		return then.apply(this, args);
	};
	for (let i = 0; i < 3; i++) {
		assert.throws(() => iterable.toJSON(), /asArray/);
	}
	assert.equal(reactions, 1);
	finish({ value: 1, done: false });
	assert.deepEqual(await promise, [1]);
});
