import { mount } from 'svelte';
import Viewer from '../lib/viewer/Viewer.svelte';
import { STANDALONE_DATA_ID, type ViewerInitialData } from '../lib/viewer/standalone.js';
import './fonts.css';

const dataEl = document.getElementById(STANDALONE_DATA_ID);
let initial: ViewerInitialData | undefined;
if (dataEl?.textContent?.trim()) {
	try {
		initial = JSON.parse(dataEl.textContent) as ViewerInitialData;
	} catch {
		initial = undefined;
	}
}

const target = document.getElementById('app');
if (target) {
	mount(Viewer, {
		target,
		props: { initial }
	});
}
