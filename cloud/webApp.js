// Install metadata for a host: the web app manifest (GET /manifest.json) and the matching head tags.
//   name: title; short_name and the home-screen label: shortName; start_url and id: appStartUrl.
//   icons: the logo setting (a Cloudinary upload URL) resized by Cloudinary: 192 and 512 px on a clear
//   background, a 512 px maskable icon (logo inside the 80% safe zone on the background color) and the
//   180 px opaque home-screen icon for iOS.
//   theme_color / background_color: --ui-theme-color and --ui-bg from the site project's theme sheet
//   theme-{uiTheme}.css, so the colors live only in the theme.
// The config is the per-host page config (cloud/siteConfig.js), so a sub-site's overrides win.
// A missing piece is a named error; there is no default name, icon or color.
const {named} = require('./settings.js');

const LOGO = /^https:\/\/res\.cloudinary\.com\/([a-z0-9_-]+)\/image\/upload\/(v\d+\/[^/?#][^?#]*)$/i;
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const START = /^\/[^\s]*$/;

// First value of a custom property in a sheet (comments ignored).
function cssVar(css, name){
	let src = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
	let m = src.match(new RegExp('(?:^|[\\s;{])' + name.replace(/-/g, '\\-') + '\\s*:\\s*([^;}]+)'));
	return m ? m[1].trim() : null;
}

function hex6(color){
	let c = color.slice(1).toLowerCase();
	return c.length == 3 ? c.split('').map(x=>x + x).join('') : c;
}

// config: siteConfig.page(host, ...); project: the site project (shell.project(getProject, 'site')).
// Returns {errors, app}; app is null when anything is missing.
function build(config, project){
	config = config || {};
	let errors = [];
	let need = (value, name, message)=>{
		if(value === undefined || value === null || value === '') errors.push(named('SETTING_MISSING', name, message));
		return value;
	};
	let name = need(config.title, 'title', 'The app name comes from the title setting.');
	let shortName = need(config.shortName, 'shortName', 'The home-screen label comes from the shortName setting.');
	let start = need(config.appStartUrl, 'appStartUrl', 'The installed app opens at the appStartUrl setting.');
	if(start && !START.test(start)) errors.push(named('SETTING_INVALID', 'appStartUrl', 'appStartUrl is a path on this site, for example /me.'));
	let logo = need(config.icon, 'logo', 'The app icons come from the logo setting.');
	let cloud = logo ? String(logo).match(LOGO) : null;
	if(logo && !cloud) errors.push(named('SETTING_INVALID', 'logo', 'The logo is a Cloudinary upload URL without transformations: https://res.cloudinary.com/<cloud>/image/upload/v<version>/<id>.'));
	let theme = need(config.uiTheme, 'uiTheme', 'The app colors come from the theme sheet named by the uiTheme setting.');
	let themeColor, backgroundColor;
	if(theme){
		let file = 'theme-' + theme + '.css';
		let sheet = project && project.component && project.component[file];
		if(!sheet || typeof sheet.code != 'string'){
			errors.push(named('THEME_MISSING', file, 'The site project has no theme sheet for the uiTheme setting.'));
		}else{
			themeColor = cssVar(sheet.code, '--ui-theme-color');
			backgroundColor = cssVar(sheet.code, '--ui-bg');
			if(!HEX.test(themeColor || '')) errors.push(named('THEME_TOKEN_MISSING', file + ' --ui-theme-color', 'Set --ui-theme-color to a hex color.'));
			if(!HEX.test(backgroundColor || '')) errors.push(named('THEME_TOKEN_MISSING', file + ' --ui-bg', 'Set --ui-bg to a hex color.'));
		}
	}
	if(errors.length) return {errors, app: null};

	let bg = hex6(backgroundColor);
	let image = t=>'https://res.cloudinary.com/' + cloud[1] + '/image/upload/' + t + '/' + cloud[2];
	let clear = size=>image('f_png,w_' + size + ',h_' + size + ',c_pad,b_transparent');
	let solid = (size, inner)=>image('w_' + inner + ',h_' + inner + ',c_pad,b_transparent/w_' + size + ',h_' + size + ',c_pad,b_rgb:' + bg + ',f_png');
	let manifest = {
		id: start,
		name,
		short_name: shortName,
		start_url: start,
		scope: '/',
		display: 'standalone',
		theme_color: themeColor,
		background_color: backgroundColor,
		icons: [
			{src: clear(192), sizes: '192x192', type: 'image/png', purpose: 'any'},
			{src: clear(512), sizes: '512x512', type: 'image/png', purpose: 'any'},
			{src: solid(512, 410), sizes: '512x512', type: 'image/png', purpose: 'maskable'}
		],
		share_target: {
			action: '/project/app/cloud/share',
			method: 'POST',
			enctype: 'multipart/form-data',
			params: {
				title: 'title',
				text: 'text',
				url: 'url',
				files: [{name: 'file', accept: ['*/*']}]
			}
		}
	};
	if(config.description) manifest.description = String(config.description);
	return {errors, app: {
		name, shortName, themeColor, backgroundColor,
		touchIcon: solid(180, 150),
		tileIcon: solid(144, 120),
		manifest
	}};
}

// GET /manifest.json. page(host) gives the host's config; project() the site project.
function route({page, project, ready}){
	return (request, response)=>{
		Promise.resolve(ready ? ready() : null).then(()=>{
			let host = String(request.headers.host || '').toLowerCase();
			let {errors, app} = build(page(host), project());
			response.setHeader('Cache-Control', 'no-cache');
			response.setHeader('Vary', 'Host');
			if(errors.length){
				response.setHeader('X-Core-Error', errors[0].code);
				return response.status(500).json({status: 'error', errors});
			}
			response.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
			response.send(JSON.stringify(app.manifest));
		}).catch(e=>{
			if(!response.headersSent) response.status(500).json({status: 'error', errors: [named('MANIFEST_FAILED', 'manifest.json', (e && e.message) || 'Manifest failed.')]});
		});
	};
}

module.exports = {build, route, cssVar};
