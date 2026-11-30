<script lang="ts">
	import type { SequenceDiagram } from '../render/sequence.js';
	import SequenceCanvas from './SequenceCanvas.svelte';

	export type SequenceWindowMode = 'floating' | 'docked' | 'minimized';

	let {
		diagram,
		mode = 'floating',
		compact = false,
		activeKeys = [],
		branchChoices,
		selected,
		crossHighlightElementId,
		stepLabel = '',
		onselectmessage,
		onselectparticipant,
		onhoverparticipant,
		onbranch,
		onmode,
		onexpandtab,
		onclose
	}: {
		diagram: SequenceDiagram;
		mode?: SequenceWindowMode;
		compact?: boolean;
		activeKeys?: string[];
		branchChoices?: Record<string, number>;
		selected?: string;
		crossHighlightElementId?: string;
		stepLabel?: string;
		onselectmessage: (msgKey: string) => void;
		onselectparticipant: (elId: string) => void;
		onhoverparticipant?: (elId: string | undefined) => void;
		onbranch?: (blockKey: string, branchIndex: number) => void;
		onmode: (next: SequenceWindowMode) => void;
		onexpandtab: () => void;
		onclose: () => void;
	} = $props();

	let winEl: HTMLElement | undefined = $state();
	let seqCanvas: SequenceCanvas | undefined = $state();
	let zoom = $state(1);

	// Floating geometry (relative to parent canvas container)
	const MIN_W = 320;
	const MIN_H = 220;
	let initialized = $state(false);
	let box = $state({ x: 16, y: 14, width: 480, height: 360 });
	let dockedWidth = $state(460);

	function hostSize(): { width: number; height: number } {
		const p = winEl?.parentElement;
		return {
			width: p?.clientWidth ?? 960,
			height: p?.clientHeight ?? 680
		};
	}

	function clampBox(next: { x: number; y: number; width: number; height: number }) {
		const host = hostSize();
		const maxW = Math.max(MIN_W, host.width - 20);
		const maxH = Math.max(MIN_H, host.height - 20);
		const width = Math.max(MIN_W, Math.min(maxW, next.width));
		const height = Math.max(MIN_H, Math.min(maxH, next.height));
		const x = Math.max(8, Math.min(host.width - width - 8, next.x));
		const y = Math.max(8, Math.min(host.height - height - 8, next.y));
		return { x, y, width, height };
	}

	// Place floating window neatly in the top-right corner on first open
	$effect(() => {
		if (mode !== 'floating' || compact || !winEl || initialized) return;
		const host = hostSize();
		const width = Math.min(500, Math.max(MIN_W, Math.round(host.width * 0.44)));
		const height = Math.min(390, Math.max(MIN_H, Math.round(host.height * 0.54)));
		box = clampBox({ x: host.width - width - 14, y: 14, width, height });
		initialized = true;
	});

	// Fit diagram cleanly when switching sequence, mode, or first opening
	let lastFitSig = '';
	$effect(() => {
		const sig = `${diagram.sequence.id}|${mode}|${compact}`;
		if (mode === 'minimized' || !seqCanvas || sig === lastFitSig) return;
		lastFitSig = sig;
		requestAnimationFrame(() => {
			seqCanvas?.fit();
			if (activeKeys[0]) seqCanvas?.ensureMessageVisible(activeKeys[0], false);
		});
	});

	// Follow active playhead message smoothly inside the sequence window
	$effect(() => {
		const first = activeKeys[0];
		if (mode === 'minimized' || !first || !seqCanvas) return;
		requestAnimationFrame(() => seqCanvas?.ensureMessageVisible(first, true));
	});

	// Keep floating window inside host if browser resizes
	$effect(() => {
		if (mode !== 'floating' || compact) return;
		const onResize = () => {
			if (initialized) box = clampBox(box);
		};
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	});

	// Dragging (floating header)
	function startDrag(e: PointerEvent) {
		if (mode !== 'floating' || compact || e.button !== 0) return;
		if ((e.target as HTMLElement).closest('button')) return;
		e.preventDefault();
		const target = e.currentTarget as HTMLElement;
		target.setPointerCapture(e.pointerId);
		const startX = e.clientX;
		const startY = e.clientY;
		const orig = { ...box };
		const onMove = (ev: PointerEvent) => {
			box = clampBox({ ...orig, x: orig.x + (ev.clientX - startX), y: orig.y + (ev.clientY - startY) });
		};
		const onUp = () => {
			if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
			target.removeEventListener('pointermove', onMove);
			target.removeEventListener('pointerup', onUp);
			target.removeEventListener('pointercancel', onUp);
		};
		target.addEventListener('pointermove', onMove);
		target.addEventListener('pointerup', onUp);
		target.addEventListener('pointercancel', onUp);
	}

	// Resizing (floating edges/corners)
	type ResizeDir = 'se' | 'sw' | 'e' | 'w' | 's';
	function startResize(dir: ResizeDir, e: PointerEvent) {
		if (mode !== 'floating' || compact || e.button !== 0) return;
		e.preventDefault();
		e.stopPropagation();
		const target = e.currentTarget as HTMLElement;
		target.setPointerCapture(e.pointerId);
		const startX = e.clientX;
		const startY = e.clientY;
		const orig = { ...box };
		const onMove = (ev: PointerEvent) => {
			const dx = ev.clientX - startX;
			const dy = ev.clientY - startY;
			const next = { ...orig };
			if (dir === 'e' || dir === 'se') next.width = orig.width + dx;
			if (dir === 'w' || dir === 'sw') {
				const maxLeftShift = orig.width - MIN_W;
				const shift = Math.min(maxLeftShift, dx);
				next.x = orig.x + shift;
				next.width = orig.width - shift;
			}
			if (dir === 's' || dir === 'se' || dir === 'sw') next.height = orig.height + dy;
			box = clampBox(next);
		};
		const onUp = () => {
			if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
			target.removeEventListener('pointermove', onMove);
			target.removeEventListener('pointerup', onUp);
			target.removeEventListener('pointercancel', onUp);
		};
		target.addEventListener('pointermove', onMove);
		target.addEventListener('pointerup', onUp);
		target.addEventListener('pointercancel', onUp);
	}

	// Resizing (docked split divider)
	function startDockResize(e: PointerEvent) {
		if (mode !== 'docked' || compact || e.button !== 0) return;
		e.preventDefault();
		const target = e.currentTarget as HTMLElement;
		target.setPointerCapture(e.pointerId);
		const startX = e.clientX;
		const origW = dockedWidth;
		const onMove = (ev: PointerEvent) => {
			const dx = startX - ev.clientX;
			const maxW = Math.max(MIN_W, Math.round(window.innerWidth * 0.62));
			dockedWidth = Math.max(MIN_W, Math.min(maxW, origW + dx));
		};
		const onUp = () => {
			if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
			target.removeEventListener('pointermove', onMove);
			target.removeEventListener('pointerup', onUp);
			target.removeEventListener('pointercancel', onUp);
		};
		target.addEventListener('pointermove', onMove);
		target.addEventListener('pointerup', onUp);
		target.addEventListener('pointercancel', onUp);
	}

	function handleSelect(id: string | undefined) {
		if (!id) return;
		if (diagram.messages.some((m) => m.key === id)) {
			onselectmessage(id);
			return;
		}
		if (diagram.participants.some((p) => p.id === id)) {
			onselectparticipant(id);
		}
	}
</script>

{#if mode === 'minimized'}
	<div class="mini-pill" role="region" aria-label="Minimized sequence window">
		<button class="restore" onclick={() => onmode('floating')} title="Show sequence diagram window">
			<span class="glyph" aria-hidden="true">⇅</span>
			<span class="name">{diagram.sequence.title}</span>
			{#if stepLabel}<span class="step">{stepLabel}</span>{/if}
		</button>
		<button class="icon-btn" onclick={onclose} aria-label="Close sequence window" title="Close">×</button>
	</div>
{:else}
	<section
		bind:this={winEl}
		class="seq-win"
		class:floating={mode === 'floating' && !compact}
		class:docked={mode === 'docked' && !compact}
		class:compact-sheet={compact}
		style={mode === 'floating' && !compact
			? `left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px`
			: mode === 'docked' && !compact
				? `width:${dockedWidth}px`
				: undefined}
		aria-label="Sequence diagram: {diagram.sequence.title}"
	>
		{#if mode === 'docked' && !compact}
			<div
				class="dock-splitter"
				role="separator"
				aria-orientation="vertical"
				aria-label="Resize sequence split pane"
				onpointerdown={startDockResize}
			></div>
		{/if}

		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<header
			class="hdr"
			class:draggable={mode === 'floating' && !compact}
			onpointerdown={startDrag}
			ondblclick={() => seqCanvas?.fit()}
		>
			<div class="title-wrap">
				<span class="glyph" aria-hidden="true">⇅</span>
				<strong class="title" title={diagram.sequence.title}>{diagram.sequence.title}</strong>
				{#if stepLabel}<span class="step">{stepLabel}</span>{/if}
			</div>
			<div class="actions">
				<button class="icon-btn" onclick={() => seqCanvas?.zoomBy(1 / 1.25)} aria-label="Zoom out sequence" title="Zoom out">−</button>
				<button class="icon-btn" onclick={() => seqCanvas?.zoomBy(1.25)} aria-label="Zoom in sequence" title="Zoom in">+</button>
				<button class="txt-btn" onclick={() => seqCanvas?.fit()} title="Fit sequence width">Fit</button>
				{#if !compact}
					{#if mode === 'floating'}
						<button class="txt-btn" onclick={() => onmode('docked')} title="Dock beside C4 diagram (split view)">Dock</button>
					{:else}
						<button class="txt-btn" onclick={() => onmode('floating')} title="Float over C4 diagram">Float</button>
					{/if}
					<button class="icon-btn" onclick={() => onmode('minimized')} aria-label="Minimize sequence window" title="Minimize">—</button>
				{/if}
				<button class="icon-btn" onclick={onexpandtab} aria-label="Open full sequence tab" title="Open full sequence tab">↗</button>
				<button class="icon-btn close" onclick={onclose} aria-label="Close sequence window" title="Close">×</button>
			</div>
		</header>

		<div class="canvas-body">
			<SequenceCanvas
				bind:this={seqCanvas}
				bind:zoom
				{diagram}
				{activeKeys}
				{branchChoices}
				{selected}
				{crossHighlightElementId}
				fitMode="width"
				onselect={handleSelect}
				{onhoverparticipant}
				{onbranch}
			/>
			<div class="hint">Click any step to jump · drag header to move</div>
		</div>

		{#if mode === 'floating' && !compact}
			<div class="resize-e" onpointerdown={(e) => startResize('e', e)} aria-hidden="true"></div>
			<div class="resize-w" onpointerdown={(e) => startResize('w', e)} aria-hidden="true"></div>
			<div class="resize-s" onpointerdown={(e) => startResize('s', e)} aria-hidden="true"></div>
			<div class="resize-sw" onpointerdown={(e) => startResize('sw', e)} aria-hidden="true"></div>
			<div class="resize-se" onpointerdown={(e) => startResize('se', e)} aria-hidden="true" title="Drag to resize"></div>
		{/if}
	</section>
{/if}

<style>
	.mini-pill {
		position: absolute;
		top: 12px;
		right: 12px;
		z-index: 9;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 4px 6px 4px 10px;
		background: rgba(255, 255, 255, 0.96);
		border: 1px solid #bfdbfe;
		border-left: 3px solid #2563eb;
		border-radius: 999px;
		box-shadow: 0 4px 14px rgba(15, 23, 42, 0.12);
		font-size: 12px;
	}
	.mini-pill .restore {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border: 0;
		background: transparent;
		color: #0f172a;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
		padding: 2px 4px;
	}
	.seq-win {
		display: flex;
		flex-direction: column;
		background: #fff;
		border: 1px solid #cbd5e1;
		overflow: hidden;
		font-size: 12px;
		color: #0f172a;
	}
	.seq-win.floating {
		position: absolute;
		z-index: 9;
		border-radius: 8px;
		box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18), 0 0 0 1px rgba(37, 99, 235, 0.12);
	}
	.seq-win.docked {
		position: relative;
		flex: 0 0 auto;
		height: 100%;
		border: 0;
		border-left: 1px solid #cbd5e1;
		z-index: 4;
	}
	.seq-win.compact-sheet {
		position: absolute;
		left: 8px;
		right: 8px;
		top: 8px;
		bottom: 138px;
		z-index: 9;
		border-radius: 8px;
		box-shadow: 0 10px 28px rgba(15, 23, 42, 0.18);
	}
	.dock-splitter {
		position: absolute;
		left: -4px;
		top: 0;
		bottom: 0;
		width: 8px;
		cursor: ew-resize;
		z-index: 5;
	}
	.dock-splitter:hover {
		background: rgba(37, 99, 235, 0.18);
	}
	.hdr {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 8px 6px 10px;
		background: #f8fafc;
		border-bottom: 1px solid #e2e8f0;
		user-select: none;
	}
	.hdr.draggable {
		cursor: grab;
	}
	.hdr.draggable:active {
		cursor: grabbing;
	}
	.title-wrap {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	.glyph {
		color: #2563eb;
		font-weight: 700;
		font-size: 12px;
	}
	.title {
		font-size: 12.5px;
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.step {
		flex: 0 0 auto;
		font-size: 10.5px;
		font-weight: 600;
		color: #2563eb;
		background: #eff6ff;
		border: 1px solid #bfdbfe;
		border-radius: 999px;
		padding: 0 6px;
		font-variant-numeric: tabular-nums;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 3px;
		flex-shrink: 0;
	}
	.icon-btn,
	.txt-btn {
		font: inherit;
		font-size: 11px;
		padding: 2px 6px;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		background: #fff;
		color: #334155;
		cursor: pointer;
		line-height: 1.3;
	}
	.icon-btn {
		min-width: 22px;
		padding: 2px 4px;
		text-align: center;
	}
	.icon-btn:hover,
	.txt-btn:hover {
		background: #f1f5f9;
		color: #0f172a;
	}
	.icon-btn.close {
		color: #64748b;
	}
	.canvas-body {
		position: relative;
		flex: 1;
		min-height: 0;
		background: #fff;
	}
	.hint {
		position: absolute;
		left: 8px;
		bottom: 6px;
		pointer-events: none;
		font-size: 10px;
		color: #64748b;
		background: rgba(255, 255, 255, 0.88);
		padding: 2px 6px;
		border-radius: 3px;
		border: 1px solid #e2e8f0;
	}
	.resize-e {
		position: absolute;
		top: 34px;
		right: 0;
		bottom: 12px;
		width: 6px;
		cursor: ew-resize;
	}
	.resize-w {
		position: absolute;
		top: 34px;
		left: 0;
		bottom: 12px;
		width: 6px;
		cursor: ew-resize;
	}
	.resize-s {
		position: absolute;
		left: 12px;
		right: 12px;
		bottom: 0;
		height: 6px;
		cursor: ns-resize;
	}
	.resize-sw {
		position: absolute;
		left: 0;
		bottom: 0;
		width: 14px;
		height: 14px;
		cursor: nesw-resize;
	}
	.resize-se {
		position: absolute;
		right: 0;
		bottom: 0;
		width: 16px;
		height: 16px;
		cursor: nwse-resize;
		background: linear-gradient(135deg, transparent 50%, #94a3b8 50%, #94a3b8 62%, transparent 62%, transparent 74%, #94a3b8 74%, #94a3b8 86%, transparent 86%);
		opacity: 0.7;
	}
	.resize-se:hover {
		opacity: 1;
	}
</style>
