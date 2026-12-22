// Natural numeric order for AngularJS 1.8's orderBy filter.
// The core page shell loads this after AngularJS and before the site client
// creates and bootstraps the app module. Registering on the built-in ng module
// means every hosted page gets the same comparator, including pages whose
// client bootstraps as soon as app.js runs.
(function() {
	if (typeof angular === 'undefined' || typeof angular.module !== 'function')
		return;

	angular.module('ng').config(['$provide', function($provide) {
		const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
		const naturalCmp = (a, b) => {
			if (a.type === 'string' && b.type === 'string') return collator.compare(a.value, b.value);
			if (a.type !== b.type) {
				return (a.type === 'undefined') ? 1 :
					(b.type === 'undefined') ? -1 :
					(a.type === 'null') ? 1 :
					(b.type === 'null') ? -1 :
					(a.type < b.type) ? -1 : 1;
			}
			if (a.type === 'object') {
				if (a.value !== null && typeof a.value === 'object') a = { value: a.index, type: a.type };
				if (b.value !== null && typeof b.value === 'object') b = { value: b.index, type: b.type };
			}
			return a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
		};
		$provide.decorator('orderByFilter', ['$delegate', function($delegate) {
			return (array, expr, reverse, cmp) => $delegate(array, expr, reverse, cmp || naturalCmp);
		}]);
	}]);
})();
