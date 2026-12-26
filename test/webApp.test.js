// Run: node --test test/webApp.test.js
// Web app manifest and head install tags per host (cloud/webApp.js), plus the per-host config they read. No network.
const test = require('node:test');
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const ejs = require('ejs');
const webApp = require('../cloud/webApp.js');
const S = require('../cloud/settings.js');
const Sites = require('../cloud/sites.js');
const SC = require('../cloud/siteConfig.js');
const shell = require('../cloud/shell.js');

const quiet = {warn: ()=>{}, error: ()=>{}};
const LOGO = 'https://res.cloudinary.com/demo/image/upload/v123/brand/mark.png';
const SUB_LOGO = 'https://res.cloudinary.com/other/image/upload/v9/sub.png';
const sheet = (color, bg)=>'/* theme */\n.ui-app{\n\t--ui-bg: ' + bg + ';\n\t--ui-theme-color: ' + color + ';\n\t--ui-nav-bg: #ffffff;\n}\n.ui-app .x{ --ui-bg: #000000; }\n';
const project = {component: {
	'theme-main.css': {code: sheet('#fbf8f2', '#faf6ee')},
	'theme-sub.css': {code: sheet('#123', '#f6f7ef')},
	'theme-bare.css': {code: '.ui-app{ --ui-bg: rgba(0,0,0,.5); }'},
	'app.js': {code: '//'}
}};
const schema = {uiTheme: {type: 'string', client: 'uiTheme', override: true, group: 'Branding'}};

function sc(values, sites){
	let settings = S.create({log: quiet});
	settings.load({values: Object.assign({configSource: 'settings'}, values), schema, subSite: {}});
	let st = Sites.create({settings, log: quiet});
	st.load((sites || []).map(d=>({id: d.host, data: d})));
	return SC.create({env: {config: JSON.stringify({firebase: {projectId: 'p'}}), origin: 'https://main.example'}, settings, sites: st, shell, getProject: ()=>project, log: quiet});
}
const main = {title: 'Main Site', shortName: 'Main', logo: LOGO, uiTheme: 'main', appStartUrl: '/me'};
const subDoc = {host: 'sub.example', domain: 'https://sub.example', enabled: true, overrides: {title: 'Sub Site', shortName: 'Sub', logo: SUB_LOGO, uiTheme: 'sub'}};

test('manifest per host: main values, then the sub-site overrides; colors from the theme sheet', ()=>{
	let c = sc(main, [subDoc]);
	let m = webApp.build(c.page('main.example', null), project);
	assert.deepStrictEqual(m.errors, []);
	assert.strictEqual(m.app.manifest.name, 'Main Site');
	assert.strictEqual(m.app.manifest.short_name, 'Main');
	assert.strictEqual(m.app.manifest.start_url, '/me');
	assert.strictEqual(m.app.manifest.id, '/me');
	assert.strictEqual(m.app.manifest.scope, '/');
	assert.strictEqual(m.app.manifest.display, 'standalone');
	assert.deepStrictEqual(m.app.manifest.share_target, {
		action: '/project/app/cloud/share',
		method: 'POST',
		enctype: 'multipart/form-data',
		params: {title: 'title', text: 'text', url: 'url', files: [{name: 'file', accept: ['*/*']}]}
	});
	assert.strictEqual(m.app.manifest.theme_color, '#fbf8f2');
	assert.strictEqual(m.app.manifest.background_color, '#faf6ee');
	assert.deepStrictEqual(m.app.manifest.icons.map(i=>[i.sizes, i.purpose]), [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]);
	assert.strictEqual(m.app.manifest.icons[0].src, 'https://res.cloudinary.com/demo/image/upload/f_png,w_192,h_192,c_pad,b_transparent/v123/brand/mark.png');
	assert.strictEqual(m.app.manifest.icons[2].src, 'https://res.cloudinary.com/demo/image/upload/w_410,h_410,c_pad,b_transparent/w_512,h_512,c_pad,b_rgb:faf6ee,f_png/v123/brand/mark.png');
	assert.strictEqual(m.app.touchIcon, 'https://res.cloudinary.com/demo/image/upload/w_150,h_150,c_pad,b_transparent/w_180,h_180,c_pad,b_rgb:faf6ee,f_png/v123/brand/mark.png');

	let s = webApp.build(c.page('sub.example', null), project);
	assert.deepStrictEqual(s.errors, []);
	assert.strictEqual(s.app.manifest.name, 'Sub Site');
	assert.strictEqual(s.app.manifest.short_name, 'Sub');
	assert.strictEqual(s.app.manifest.start_url, '/me');
	assert.strictEqual(s.app.manifest.id, '/me');
	assert.deepStrictEqual(s.app.manifest.share_target, m.app.manifest.share_target);
	assert.strictEqual(s.app.manifest.theme_color, '#123');
	assert.strictEqual(s.app.manifest.background_color, '#f6f7ef');
	assert.ok(s.app.manifest.icons[2].src.startsWith('https://res.cloudinary.com/other/image/upload/w_410,h_410,c_pad,b_transparent/w_512,h_512,c_pad,b_rgb:f6f7ef,f_png/v9/sub.png'));
});

test('missing or invalid pieces are named errors, no defaults', ()=>{
	let r = webApp.build({}, project);
	assert.strictEqual(r.app, null);
	assert.deepStrictEqual(r.errors.map(e=>e.code + ' ' + e.name), ['SETTING_MISSING title', 'SETTING_MISSING shortName', 'SETTING_MISSING appStartUrl', 'SETTING_MISSING logo', 'SETTING_MISSING uiTheme']);
	let base = {title: 'T', shortName: 'S', appStartUrl: '/', icon: LOGO};
	assert.deepStrictEqual(webApp.build(Object.assign({}, base, {uiTheme: 'gone'}), project).errors.map(e=>e.code + ' ' + e.name), ['THEME_MISSING theme-gone.css']);
	assert.deepStrictEqual(webApp.build(Object.assign({}, base, {uiTheme: 'bare'}), project).errors.map(e=>e.code + ' ' + e.name),
		['THEME_TOKEN_MISSING theme-bare.css --ui-theme-color', 'THEME_TOKEN_MISSING theme-bare.css --ui-bg']);
	for(let icon of ['https://res.cloudinary.com/demo/image/upload/w_128,h_128,c_fill/v1/x.png', 'https://res.cloudinary.com/demo/image/upload//v1/x.png', 'https://example.com/x.png', 'x'])
		assert.deepStrictEqual(webApp.build(Object.assign({}, base, {uiTheme: 'main', icon}), project).errors.map(e=>e.code + ' ' + e.name), ['SETTING_INVALID logo'], icon);
	assert.deepStrictEqual(webApp.build(Object.assign({}, base, {uiTheme: 'main', appStartUrl: 'me'}), project).errors.map(e=>e.code + ' ' + e.name), ['SETTING_INVALID appStartUrl']);
});

test('settings: logo pattern refuses baked transforms; shortName is a sub-site override; icons setting is gone', ()=>{
	let defs = require('../install/settings.schema.json').settings;
	assert.ok(!defs.icons);
	assert.strictEqual(defs.shortName.override, true);
	assert.strictEqual(defs.shortName.maxLength, 12);
	let re = new RegExp(defs.logo.pattern);
	assert.ok(re.test(LOGO));
	assert.ok(!re.test('https://res.cloudinary.com/demo/image/upload/w_250,h_250,c_fill/v1/x.png'));
	assert.ok(!re.test('https://res.cloudinary.com/demo/image/upload//v1/x.png'));
	assert.ok(new RegExp(defs.appStartUrl.pattern).test('/mobile'));
});

test('route: 200 manifest with no-cache and Vary Host; 500 with the names when something is missing', async ()=>{
	let c = sc(main, [subDoc]);
	let call = host=>new Promise(resolve=>{
		let res = {headers: {}, statusCode: 200, headersSent: false,
			setHeader(k, v){ this.headers[k.toLowerCase()] = v; }, status(n){ this.statusCode = n; return this; },
			send(b){ resolve({res: this, body: b}); }, json(b){ resolve({res: this, body: JSON.stringify(b)}); }};
		webApp.route({page: h=>c.page(h, null), project: ()=>project})({headers: {host}}, res);
	});
	let ok = await call('sub.example');
	assert.strictEqual(ok.res.statusCode, 200);
	assert.strictEqual(ok.res.headers['cache-control'], 'no-cache');
	assert.strictEqual(ok.res.headers['vary'], 'Host');
	assert.ok(ok.res.headers['content-type'].startsWith('application/manifest+json'));
	assert.strictEqual(JSON.parse(ok.body).name, 'Sub Site');
	assert.strictEqual(JSON.parse(ok.body).id, '/me');
	assert.strictEqual(JSON.parse(ok.body).start_url, '/me');
	assert.strictEqual(JSON.parse(ok.body).share_target.action, '/project/app/cloud/share');
	let bad = sc({title: 'Only title'});
	let r = await new Promise(resolve=>{
		let res = {headers: {}, statusCode: 200, setHeader(k, v){ this.headers[k.toLowerCase()] = v; }, status(n){ this.statusCode = n; return this; }, json(b){ resolve({res: this, body: b}); }, send(){}};
		webApp.route({page: h=>bad.page(h, null), project: ()=>project})({headers: {host: 'x.example'}}, res);
	});
	assert.strictEqual(r.res.statusCode, 500);
	assert.strictEqual(r.res.headers['x-core-error'], 'SETTING_MISSING');
	assert.ok(r.body.errors.some(e=>e.name == 'logo'));
});

test('head: manifest link, theme-color, iOS label and 180 px icon, tile color; no tags without install data', ()=>{
	let views = path.join(__dirname, '..', 'views');
	let f = path.join(views, 'partials/head.ejs');
	let render = locals=>ejs.render(fs.readFileSync(f, 'utf8'), Object.assign({config: {title: 'Main Site'}}, locals), {filename: f});
	let web = webApp.build(sc(main).page('main.example', null), project).app;
	let h = render({web});
	assert.ok(h.includes('<link rel="manifest" href="/manifest.json">'));
	assert.ok(h.includes('<meta name="theme-color" content="#fbf8f2">'));
	assert.ok(h.includes('<meta name="apple-mobile-web-app-title" content="Main">'));
	assert.ok(h.includes('<meta name="apple-mobile-web-app-status-bar-style" content="default">'));
	assert.ok(h.includes('<link rel="apple-touch-icon" sizes="180x180" href="' + web.touchIcon + '">'));
	assert.ok(h.includes('<meta name="msapplication-TileColor" content="#fbf8f2">'));
	assert.ok(!h.includes('2F3BA2'));
	let none = render({web: null});
	assert.ok(none.includes('<link rel="manifest" href="/manifest.json">'));
	assert.ok(!none.includes('theme-color') && !none.includes('apple-touch-icon'));
});
