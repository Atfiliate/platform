// Run: node --test test/orderBy.test.js
// AngularJS 1.8 orderBy natural numeric sorting from public/orderByNatural.js.
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {JSDOM} = require('jsdom');

const angularSrc = fs.readFileSync(path.join(__dirname, 'angular-1.8.0.min.js'), 'utf8');
const decoratorSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'orderByNatural.js'), 'utf8');

function boot({decorate = true} = {}) {
	const dom = new JSDOM('<!doctype html><html><body></body></html>', {runScripts: 'dangerously', url: 'http://localhost/'});
	dom.window.eval(angularSrc);
	if (decorate)
		dom.window.eval(decoratorSrc);
	dom.window.eval("angular.module('app', []);");
	const injector = dom.window.angular.bootstrap(dom.window.document.documentElement, ['app']);
	return injector.get('orderByFilter');
}

function sorted(orderBy, list, expr, reverse, cmp) {
	// jsdom arrays belong to another realm, so copy into a Node array before asserting.
	return Array.from(orderBy(list.slice(), expr, reverse, cmp), v => (v && typeof v === 'object') ? Object.assign({}, v) : v);
}

test('without the decorator, numbered strings sort lexicographically', () => {
	const orderBy = boot({decorate: false});
	assert.deepStrictEqual(sorted(orderBy, ['1', '2', '10', '100', '101']), ['1', '10', '100', '101', '2']);
	assert.deepStrictEqual(sorted(orderBy, ['Lesson 1', 'Lesson 2', 'Lesson 10']), ['Lesson 1', 'Lesson 10', 'Lesson 2']);
});

test('numbered strings sort in natural numeric order', () => {
	const orderBy = boot();
	assert.deepStrictEqual(sorted(orderBy, ['1', '2', '10', '100', '101']), ['1', '2', '10', '100', '101']);
	assert.deepStrictEqual(
		sorted(orderBy, ['1 - Intro', '2 - Setup', '10 - Review', '100 - Appendix']),
		['1 - Intro', '2 - Setup', '10 - Review', '100 - Appendix']
	);
});

test('Lesson labels sort by the embedded number', () => {
	const orderBy = boot();
	assert.deepStrictEqual(sorted(orderBy, ['Lesson 1', 'Lesson 2', 'Lesson 10']), ['Lesson 1', 'Lesson 2', 'Lesson 10']);
	assert.deepStrictEqual(
		sorted(orderBy, [{name: 'Lesson 10'}, {name: 'Lesson 2'}, {name: 'Lesson 1'}], 'name').map(x => x.name),
		['Lesson 1', 'Lesson 2', 'Lesson 10']
	);
});

test('reverse order keeps natural numeric order', () => {
	const orderBy = boot();
	assert.deepStrictEqual(sorted(orderBy, ['1', '2', '10', '100', '101'], undefined, true), ['101', '100', '10', '2', '1']);
	assert.deepStrictEqual(sorted(orderBy, ['Lesson 1', 'Lesson 2', 'Lesson 10'], undefined, true), ['Lesson 10', 'Lesson 2', 'Lesson 1']);
});

test('string comparison is case-insensitive', () => {
	const orderBy = boot();
	assert.deepStrictEqual(sorted(orderBy, ['b', 'A', 'a']), ['A', 'a', 'b']);
	assert.deepStrictEqual(sorted(orderBy, ['Lesson 10', 'lesson 2', 'LESSON 1']), ['LESSON 1', 'lesson 2', 'Lesson 10']);
});

test('mixed types keep AngularJS 1.8 default placement of null and undefined', () => {
	const decorated = boot();
	const plain = boot({decorate: false});
	const mixed = [undefined, null, 'b', 2, 'a', 10, true, false];
	assert.deepStrictEqual(sorted(decorated, mixed), sorted(plain, mixed));
	assert.deepStrictEqual(sorted(decorated, mixed), [false, true, 2, 10, 'a', 'b', null, undefined]);
});

test('plain objects keep their original array order', () => {
	const decorated = boot();
	const plain = boot({decorate: false});
	const objs = [{n: 2}, {n: 1}, {n: 3}];
	assert.deepStrictEqual(sorted(decorated, objs), objs);
	assert.deepStrictEqual(sorted(decorated, objs), sorted(plain, objs));
});

test('an explicit custom comparator is left unchanged', () => {
	const orderBy = boot();
	const reverseLex = (a, b) => a.value < b.value ? 1 : a.value > b.value ? -1 : 0;
	assert.deepStrictEqual(sorted(orderBy, ['1', '2', '10'], undefined, false, reverseLex), ['2', '10', '1']);
});

test('the decorator script is a no-op when AngularJS is not loaded', () => {
	const dom = new JSDOM('<!doctype html><html><body></body></html>', {runScripts: 'dangerously', url: 'http://localhost/'});
	assert.strictEqual(dom.window.angular, undefined);
	dom.window.eval(decoratorSrc);
	assert.strictEqual(dom.window.angular, undefined);
});

test('the core shell loads the decorator after AngularJS and before the client', () => {
	const scripts = fs.readFileSync(path.join(__dirname, '..', 'views', 'partials', 'scripts.ejs'), 'utf8');
	const setup = fs.readFileSync(path.join(__dirname, '..', 'views', 'pages', 'setup.ejs'), 'utf8');
	const angularAt = scripts.indexOf('angularjs/1.8.0/angular.min.js');
	const decoratorAt = scripts.indexOf('orderByNatural.js');
	const appAt = scripts.indexOf("%>app.js");
	assert.ok(angularAt >= 0 && decoratorAt > angularAt && appAt > decoratorAt);
	assert.ok(!setup.includes('orderByNatural.js'));
	assert.ok(!setup.includes('angular'));
	assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', 'orderByNatural.js')));
	assert.ok(angularSrc.includes('AngularJS v1.8.0'));
});
