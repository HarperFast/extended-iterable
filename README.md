[![license](https://img.shields.io/npm/l/@harperfast/extended-iterable)](https://github.com/HarperFast/extended-iterable/blob/main/LICENSE)
[![npm version](https://img.shields.io/npm/v/@harperfast/extended-iterable)](https://www.npmjs.com/package/@harperfast/extended-iterable)
[![npm downloads](https://img.shields.io/npm/dw/@harperfast/extended-iterable)](https://www.npmjs.com/package/@harperfast/extended-iterable)

The extended-iterable package provides a class that implements the Iterable/Iterator protocol and provides array-like methods
with lazy evaluation, similar to [iterators helpers](https://github.com/tc39/proposal-iterator-helpers). However,
extended-iterable provides additional methods, the ability to handle both sync and async iteration, automatic handling of
asynchronous callbacks, and return/throw forwarding which can be critical for proper cleanup when used with
database transactions.

The package exports a single `ExtendedIterable` class, which can be constructed with a basic iterable or can be constructed
with no arguments and assigned (or overridden with) an `iterate` method that returns an iterator.

For example, we can create an `ExtendedIterable`:
```javascript
import { ExtendedIterable } from '@harperfast/extended-iterable';

function performQuery() {
	let results = new ExtendedIterable();
	results.iterate = function() {
		let txn = startTxn(); // we can start a transaction in some database, and be notified of when the iterable is completed below
		let cursor = txn.doQuery();
		return {
			// implement an iterator
			next() {
				// iterate through a query or table
				let entry = cursor.getNext();
				if (entry)
					return { value: entry };
				else
					return { done: true };
            },
			return () { // called when the iterator is done
				txn.commit();
            },
			throw () {
				txn.abort();
            }
        }
    };
	return results;
}
```


The returned `ExtendedIterable` is fully iterable: 

```js
let extendedIterable = performQuery();
for (let value of extendedIterable) {
	// for each value
}
```

Or we can use the provided iterative methods on the returned results:

```js
extendedIterable
	.filter((value) => test(value))
	.forEach((value) => {
		// for each value that matched the filter
	})
```

Note that `map` and `filter` are also lazy, they will only be executed once their returned iterable is iterated or `forEach` is called on it. The `map` and `filter` functions also support async/promise-based functions, and you can create an async iterable if the callback functions execute asynchronously (return a promise).

We can also query with offset to skip a certain number of entries, and limit the number of entries to iterate through:

```js
let sliced = extendedIterable.slice(10, 20); // skip first 10 and get next 10
```

If you want to get a true array from the results, the `asArray` property will return the results as an array.
When the source iterates asynchronously, `asArray` returns a promise for the array instead. If iteration fails,
synchronously or not, `asArray` returns a promise that rejects with the error. `asArray` iterates only once: reading it
again returns the same promise while it is pending, the array once it resolves, and the same rejected promise after a
failure. A derived iterable (`map`, `filter`, `flatMap`, `concat`, `slice`, `mapError`) over an async source cannot be
collected with `asArray` yet, and async callbacks are not awaited
([#18](https://github.com/HarperFast/extended-iterable/issues/18)).

### Catching Errors in iteration
With an array, `map` and `filter` callbacks are immediately executed, but wit iterators, they are executed during iteration, so if an error occurs during iteration, the error will be thrown when the iteration is attempted. It is also critical that when an iteration is finished, the cursor is closed, so by default, if an error occurs during iteration, the cursor will immediately be closed. However, if you want to catch errors that occur in `map` (and `flatMap`) callbacks during iteration, you can use the `mapError` method to catch errors that occur during iteration, and allow iteration to continue (without closing the cursor). For example:

```js 
let mapped = extendedIterable.map(({ key, value }) => {
	return thisMightThrowError(value);
}).mapError((error) => {
    // rather than letting the error terminate the iteration, we can catch it here and return a value to continue iterating:
    return 'error occurred';
})
for (let entry of mapped) {
...
}
```
A `mapError` callback can return a value to continue iterating, or throw an error to terminate the iteration.

## Development

This repo uses Node.js 24 and pnpm. Install pnpm 12 or newer (`npm install -g pnpm`), and it switches itself to the version in `package.json`. Then run `pnpm install`, `pnpm run build` and `pnpm test`. pnpm installs only dependency versions that have been on npm for at least 3 days (`minimumReleaseAge` in `pnpm-workspace.yaml`), so a compromised release is usually caught before it reaches this repo. That includes versions already in the lockfile, so the release build fails rather than install a younger one. A registry mirror that leaves out publish times fails the install too.

## Releasing

To release, set the new `version` in `package.json` through a PR, without `+build` metadata, which npm drops, then publish a GitHub release tagged `v` plus that version, such as `v1.0.6`. The [publish workflow](.github/workflows/publish.yaml) then builds, tests and publishes that version to npm through npm trusted publishing. Mark the release as a pre-release exactly when the version has a `-` suffix, such as `2.0.0-next.0`: pre-releases go to the `next` dist-tag and other releases to `latest`. npm refuses a stable release older than the newest stable version it already has.

## License

This library is licensed under the terms of the MIT license.

## Related Projects
