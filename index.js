var express = require('express');
var bodyParser = require('body-parser');
var busboy = require('connect-busboy');
var compression = require('compression');
var multer = require('multer');
var {Readable} = require('stream');

var app = express();

// A cloud handler that forgets a .catch() must not take the whole server down.
process.on('unhandledRejection', e=>console.error('Unhandled rejection:', e && (e.stack || e.message) || e));

let Config = {};
if(process.env.config){
	try{
		Config = JSON.parse(process.env.config);
	}catch(e){
		console.error('Invalid process.env.config JSON', e);
	}
}

let setupMode = !Config?.firebase?.projectId;

app.set('port', (process.env.PORT || 5000));
app.set('views', __dirname + '/views');
app.set('view engine', 'ejs');

app.disable('x-powered-by');
app.use(require('./cloud/headers.js').create(process.env));
app.use(compression());
// Vendor libraries change only with a core deploy: reuse for an hour, then refresh in the background for a day.
// Code routes (/component, /project, /cloud) are left alone: ETag revalidation on every load shows a publish right away.
app.use('/vendor', express.static(__dirname + '/public/vendor', {setHeaders: res=>res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')}));
app.use(express.static(__dirname + '/public'));

// Request bodies are parsed only on the routes that take them (cloud handlers).
// Large uploads (data: URIs, files) stay possible there; every other route gets a
// small body. Override with env bodyLimit (e.g. 25mb) and uploadLimitMb.
const CLOUD_BODY_LIMIT = process.env.bodyLimit || '50mb';
const UPLOAD_LIMIT_MB = Number(process.env.uploadLimitMb) || 50;
const cloudBody = [
	// rawBody: exact request bytes, kept so a cloud handler can verify a signed webhook (finance cloud.billing / cloud.market, Stripe-Signature).
	bodyParser.json({limit: CLOUD_BODY_LIMIT, verify: (req, res, buf)=>{ req.rawBody = buf; }}),
	bodyParser.urlencoded({extended: true, limit: CLOUD_BODY_LIMIT, parameterLimit: 5000}),
	multer({limits: {fileSize: UPLOAD_LIMIT_MB * 1024 * 1024, files: 20, fields: 1000, parts: 1100}}).any(),
	busboy({limits: {fileSize: UPLOAD_LIMIT_MB * 1024 * 1024, files: 20, fields: 1000}})
];
const smallBody = [
	bodyParser.json({limit: '100kb'}),
	bodyParser.urlencoded({extended: true, limit: '100kb'})
];

if(setupMode){
	app.use(function(req, res){
		res.render('pages/setup');
	});
}else{
	var {getApps} = require('firebase-admin/app');
	var {getFirestore} = require('firebase-admin/firestore');
	var {getAuth} = require('firebase-admin/auth');
	var fire = require("./cloud/fire.js");
	var auto = require("./cloud/auto.js");
	var shell = require("./cloud/shell.js");
	var webApp = require("./cloud/webApp.js");

	var siteSettings = require("./cloud/settings.js").shared;
	var studioSettings = require("./cloud/settings.js").studio;
	var sites = require("./cloud/sites.js").shared;
	var siteConfig = require("./cloud/siteConfig.js").shared;
	siteConfig.setProjectGetter(auto.getProject);

	let $settings = {subSite: {}};

	// admin/settings is watched once (cloud/settings.js); subSite and the typed values come from it.
	siteSettings.onChange(raw=>{
		$settings = Object.assign({}, raw, {subSite: (raw && raw.subSite) || {}});
	});
	if(getApps().length){
		siteSettings.watch(getFirestore());
		studioSettings.watch(getFirestore());
		sites.watch(getFirestore());
	}

	auto.startup();
	auto.cache();

	app.use(auto.FireMiddleware);

	// Firebase Auth helper pages (/__/auth/*) served from this domain, so sign-in redirects stay same-origin.
	app.get('/__/auth/*path', (req, res) => {
		const url = `https://${Config.firebase.projectId}.firebaseapp.com${req.originalUrl}`;
		fetch(url, {redirect: 'manual'}).then(r=>{
			res.status(r.status);
			['content-type', 'cache-control', 'location', 'content-security-policy', 'x-frame-options'].forEach(h=>{
				let v = r.headers.get(h);
				if(v) res.setHeader(h, v);
			});
			if(!r.body) return res.end();
			Readable.fromWeb(r.body).on('error', ()=>res.end()).pipe(res);
		}).catch(e=>{
			console.log('Auth helper fetch failed', e && e.message);
			if(!res.headersSent) res.status(502).send('Auth helper unavailable');
		});
	});
	
	// environment 'beta' adds the BETA bars (views/partials/env.ejs). A broken value is logged by
	// cloud/settings.js and shows in /__core/health and the admin page; the page still renders.
	function environment(){
		try{
			return siteSettings.get('environment');
		}catch(e){
			console.warn(`${e.code || 'SETTING_INVALID'} environment (page rendered without an environment bar)`);
			return null;
		}
	}
	let warned = {};
	function warnOnce(code, name){
		if(warned[code + name]) return;
		warned[code + name] = true;
		console.warn(code + ' ' + name);
	}
	function renderApp(request, response){
		if(request.query.rootSetup){
			response.render('pages/setup');
		}else siteSettings.ready(3000).then(()=>{
			// One config per host (cloud/siteConfig.js): env mode as before; settings mode merges
			// defaults, admin/settings values, the sub-site's overrides and the page title.
			let siteProject = shell.project(auto.getProject, 'site');
			let site = shell.read(siteProject);
			let project = auto.getProject(request.params.view, request.query.v);
			let env = environment();
			let host = String(request.headers.host || '').toLowerCase();
			let config = siteConfig.page(host, project, env);
			// Head install tags (theme-color, home-screen icon and label) match /manifest.json for this host.
			let web = webApp.build(siteConfig.page(host, null), siteProject);
			web.errors.forEach(e=>warnOnce(e.code, e.name));
			
			app.render('pages/index', {config, web: web.app, shell: shell.locals(siteProject, site), env: {name: env, beta: env == 'beta'}}, (e, html)=>{
				if(e)
					return response.status(500).send(e.message || e);
				response.send(html);
			});
		});
	}
	app.options('/cloud/:path', auto.options);
	app.post('/cloud/:path', cloudBody, auto.cloud);
	app.get('/cloud/:path', smallBody, auto.cloud);

	app.options('/cloud/:path/:id', auto.options);
	app.post('/cloud/:path/:id', cloudBody, auto.cloud);
	app.get('/cloud/:path/:id', smallBody, auto.cloud);

	app.get('/component/:path', auto.component);

	app.get('/project/:projId', auto.project);
	app.get('/project/:projId/component/:component', auto.project);
	app.get('/project/component/:component', auto.project);

	app.options('/project/:projId/cloud/:cloud', auto.options);
	app.options('/project/:projId/cloud/:cloud/:id', auto.options);
	app.options('/project/cloud/:cloud', auto.options);

	app.get('/project/:projId/cloud/:cloud', smallBody, auto.project);
	app.post('/project/:projId/cloud/:cloud', cloudBody, auto.project);
	app.get('/project/:projId/cloud/:cloud/:id', smallBody, auto.project);
	app.post('/project/:projId/cloud/:cloud/:id', cloudBody, auto.project);
	app.get('/project/cloud/:cloud', smallBody, auto.project);
	app.post('/project/cloud/:cloud', cloudBody, auto.project);
	
	// Phase 0: root/admin-only health check and dry-run install plan (names only, read-only).
	var health = require('./cloud/health.js').create({Fire: auto.Fire, auth: ()=>getAuth(), env: process.env, settings: siteSettings, studio: studioSettings, sites, siteConfig,
		webApp: ()=>webApp.build(siteConfig.page('', null), shell.project(auto.getProject, 'site')).errors});
	app.get('/__core/health', health.route('health'));
	app.get('/__core/install/plan', health.route('plan'));

	// Settings for the admin page: ?scope=site (admin/settings; root, admin.all or admin.settings),
	// studio (admin/studio; admin.studio) or sites (admin/settings/sites/{host}; admin.settings).
	var settingsRoute = require('./cloud/settingsRoute.js').create({
		settings: siteSettings,
		studio: studioSettings,
		sites,
		auth: ()=>getAuth(),
		getRoles: uid=>getFirestore().collection('roles').doc(uid).get().then(s=>s.exists ? s.data() : null),
		db: ()=>getFirestore()
	});
	app.get('/__core/settings', settingsRoute.read);
	app.post('/__core/settings', smallBody, settingsRoute.save);

	// Web app manifest per host (cloud/webApp.js): name, short name, icons from the logo, colors from the theme sheet.
	app.get('/manifest.json', webApp.route({
		ready: ()=>siteSettings.ready(3000),
		page: host=>siteConfig.page(host, null),
		project: ()=>shell.project(auto.getProject, 'site')
	}));

	app.get('/', renderApp);
	app.get('/:view', renderApp);
	app.get('/:view/:id', renderApp);
}

app.listen(app.get('port'), function(){
	console.log('Node app is running on port', app.get('port'));
	console.log(setupMode ? 'Setup mode enabled' : 'App mode enabled');
});