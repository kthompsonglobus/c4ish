<script lang="ts">
	import type { SequenceDiagram } from '../render/sequence.js';
	import type { CompiledPlayback } from './sequence-player.js';
	import {
		buildSequenceTimeline,
		computeAccordionLayout,
		type AccordionColumn,
		type AccordionGroupLayout,
		type TimelineMessageRow
	} from './sequence-timeline.js';
	import { TOUR } from '../render/tour.js';

	let {
		diagram,
		compiled,
		frameIndex,
		progress = 1,
		branchChoices = {},
		crossHighlightElementId,
		onselectmessage,
		onselectparticipant,
		onhoverparticipant,
		onbranch
	}: {
		diagram: SequenceDiagram;
		compiled: CompiledPlayback;
		frameIndex: number;
		progress?: number;
		branchChoices?: Record<string, number>;
		crossHighlightElementId?: string;
		onselectmessage: (msgKey: string) => void;
		onselectparticipant: (elId: string) => void;
		onhoverparticipant?: (elId: string | undefined) => void;
		onbranch?: (blockKey: string, branchIndex: number) => void;
	} = $props();

	let rootEl: HTMLDivElement | undefined = $state();
	let scrollEl: HTMLDivElement | undefined = $state();
	let containerW = $state(460);
	let hoveredParticipant: string | undefined = $state();

	const reducedMotion = $derived(
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
	);

	// Observe pane width so accordion columns always fit the docked/floating width cleanly
	$effect(() => {
		const el = rootEl;
		if (!el || typeof ResizeObserver === 'undefined') return;
		containerW = Math.max(280, Math.round(el.clientWidth));
		const ro = new ResizeObserver((entries) => {
			for (const entry of entries) {
				const w = Math.round(entry.contentRect.width);
				if (w > 0) containerW = Math.max(280, w);
			}
		});
		ro.observe(el);
		return () => ro.disconnect();
	});

	const timeline = $derived(buildSequenceTimeline(diagram, compiled, frameIndex, branchChoices));

	// Resolve cross-highlighted C4 element (or container) to a participant if unique
	const crossParticipantIds = $derived.by(() => {
		const out = new Set<string>();
		if (!crossHighlightElementId) return out;
		for (const p of timeline.participants) {
			if (p.id === crossHighlightElementId) {
				out.add(p.id);
				continue;
			}
			let cur = p.parentId;
			const seen = new Set<string>();
			while (cur && !seen.has(cur)) {
				if (cur === crossHighlightElementId) {
					out.add(p.id);
					break;
				}
				seen.add(cur);
				cur = diagram.elementsById.get(cur)?.parent;
			}
		}
		return out;
	});

	const stackSet = $derived(new Set(timeline.callStack));

	const targetLayout = $derived(
		computeAccordionLayout(
			timeline.participants,
			timeline.groups,
			timeline.activeParticipantIds,
			stackSet,
			hoveredParticipant,
			containerW
		)
	);

	// Smoothly tween accordion column x/width/cx at 60fps so headers, lifelines, and SVG arrows stay locked together
	let displayCols: AccordionColumn[] = $state([]);
	let displayGroups: AccordionGroupLayout[] = $state([]);
	let displayWidth = $state(460);
	let tweenRaf = 0;

	$effect(() => {
		const target = targetLayout;
		if (tweenRaf) cancelAnimationFrame(tweenRaf);
		tweenRaf = 0;

		const sameShape =
			displayCols.length === target.columns.length &&
			displayCols.every((c, i) => c.id === target.columns[i].id) &&
			displayGroups.length === target.groups.length;

		if (!sameShape || reducedMotion) {
			displayCols = target.columns;
			displayGroups = target.groups;
			displayWidth = target.totalWidth;
			return;
		}

		const fromCols = displayCols.map((c) => ({ ...c }));
		const fromGroups = displayGroups.map((g) => ({ ...g }));
		const fromW = displayWidth;
		const t0 = performance.now();
		const dur = 240;

		const tick = (now: number) => {
			const raw = Math.min(1, (now - t0) / dur);
			const ease = 1 - Math.pow(1 - raw, 3);
			displayCols = target.columns.map((tc, i) => {
				const fc = fromCols[i];
				const x = fc.x + (tc.x - fc.x) * ease;
				const width = fc.width + (tc.width - fc.width) * ease;
				return { ...tc, x, width, cx: x + width / 2 };
			});
			displayGroups = target.groups.map((tg, i) => {
				const fg = fromGroups[i];
				return {
					...tg,
					x: fg.x + (tg.x - fg.x) * ease,
					width: fg.width + (tg.width - fg.width) * ease
				};
			});
			displayWidth = fromW + (target.totalWidth - fromW) * ease;
			tweenRaf = raw < 1 ? requestAnimationFrame(tick) : 0;
		};
		tweenRaf = requestAnimationFrame(tick);
		return () => {
			if (tweenRaf) cancelAnimationFrame(tweenRaf);
		};
	});

	// Teleprompter auto-scroll: glide active row cleanly into the upper reading band (~30% from top)
	$effect(() => {
		const key = timeline.activeRowKey;
		const scroller = scrollEl;
		if (!key || !scroller) return;
		requestAnimationFrame(() => {
			const rowEl = scroller.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`);
			if (!rowEl) return;
			const targetTop = Math.max(0, rowEl.offsetTop - Math.round(scroller.clientHeight * 0.3));
			scroller.scrollTo({ top: targetTop, behavior: reducedMotion ? 'auto' : 'smooth' });
		});
	});

	const colAt = (idx: number): AccordionColumn | undefined => displayCols[idx] ?? targetLayout.columns[idx];
	const participantById = $derived(new Map(timeline.participants.map((p) => [p.id, p])));

	/** Keep centered label box within horizontal bounds so narrow panes never clip text. */
	function labelLeftPct(m: TimelineMessageRow): { left: number; maxW: number } {
		const fc = colAt(m.fromIndex);
		const tc = colAt(m.toIndex);
		if (!fc || !tc) return { left: 16, maxW: Math.max(160, displayWidth - 32) };
		if (m.isSelf) {
			const maxW = Math.min(240, Math.max(130, displayWidth - 32));
			const left = Math.max(12, Math.min(displayWidth - maxW - 12, fc.cx - maxW / 2));
			return { left, maxW };
		}
		const mid = (fc.cx + tc.cx) / 2;
		const span = Math.abs(tc.cx - fc.cx);
		const maxW = Math.min(280, Math.max(150, span + 44, displayWidth * 0.56));
		const left = Math.max(12, Math.min(displayWidth - maxW - 12, mid - maxW / 2));
		return { left, maxW };
	}

	const prog = $derived(reducedMotion ? 1 : Math.max(0, Math.min(1, progress)));
</script>

<div class="focus-view" bind:this={rootEl}>
	<!-- Pinned sticky participant & container header strip -->
	<div class="pinned-header" style:width="{displayWidth}px">
		{#if displayGroups.length}
			<div class="group-strip">
				{#each displayGroups as gr (gr.parentId + ':' + Math.round(gr.x))}
					<div
						class="group-pill"
						style:left="{gr.x}px"
						style:width="{Math.max(16, gr.width)}px"
						title={gr.label}
					>
						{#if gr.width >= 54}
							<span>{gr.label}</span>
						{:else}
							<span class="dot" aria-hidden="true"></span>
						{/if}
					</div>
				{/each}
			</div>
		{/if}

		<div class="col-strip">
			{#each displayCols as col (col.id)}
				{@const p = participantById.get(col.id)}
				{#if p}
					{@const isActive = col.role === 'active'}
					{@const isStack = col.role === 'stack'}
					{@const isCross = crossParticipantIds.has(col.id)}
					<button
						class="p-card"
						class:active={isActive}
						class:stack={isStack}
						class:idle={col.role === 'idle'}
						class:cross={isCross}
						style:left="{col.x}px"
						style:width="{col.width}px"
						style:--accent={p.colour ?? '#64748b'}
						title="{p.label}{p.patternLabel ? ` · ${p.patternLabel}` : ''}{p.parentLabel ? ` (${p.parentLabel})` : ''}"
						onpointerenter={() => {
							hoveredParticipant = p.id;
							onhoverparticipant?.(p.id);
						}}
						onpointerleave={() => {
							hoveredParticipant = undefined;
							onhoverparticipant?.(undefined);
						}}
						onclick={() => onselectparticipant(p.id)}
					>
						<span class="stripe" aria-hidden="true"></span>
						{#if col.width >= 82}
							<span class="p-body">
								{#if p.patternLabel}<span class="p-pat">{p.patternLabel}</span>{/if}
								<span class="p-name">{p.label}</span>
							</span>
						{:else}
							<span class="p-short">{p.shortLabel}</span>
						{/if}
					</button>
				{/if}
			{/each}
		</div>
	</div>

	<!-- Teleprompter scrolling lane body -->
	<div class="scroll-body" bind:this={scrollEl}>
		<div class="stage" style:width="{displayWidth}px">
			<!-- Background container lanes & vertical lifelines aligned to accordion columns -->
			<div class="lanes-bg" aria-hidden="true">
				{#each displayGroups as gr, gi (gr.parentId + ':bg:' + gi)}
					<div
						class="group-lane"
						class:alt={gi % 2 === 1}
						style:left="{gr.x}px"
						style:width="{gr.width}px"
					></div>
				{/each}
				{#each displayCols as col (col.id)}
					{@const p = participantById.get(col.id)}
					<div
						class="lifeline"
						class:active={col.role === 'active'}
						class:stack={col.role === 'stack'}
						class:cross={crossParticipantIds.has(col.id)}
						style:left="{col.cx}px"
						style:--accent={p?.colour ?? '#94a3b8'}
					></div>
				{/each}
			</div>

			<!-- Reading-order rows -->
			<div class="rows">
				{#each timeline.rows as row (row.key)}
					{#if row.kind === 'block-header'}
						<div class="block-row" class:inactive={row.inactive} style:padding-left="{12 + row.depth * 10}px">
							<span class="block-tag">{row.blockType.toUpperCase()}</span>
							{#if row.altBranches && onbranch}
								<div class="alt-pills" role="group" aria-label="Switch branch">
									{#each row.altBranches as br (br.index)}
										<button
											class="alt-pill"
											class:on={br.active}
											onclick={() => onbranch(row.blockKey, br.index)}
										>
											{br.label}
										</button>
									{/each}
								</div>
							{:else if row.label}
								<span class="block-lbl">[{row.label}]</span>
							{/if}
						</div>
					{:else if row.kind === 'block-divider'}
						<div class="div-row" class:inactive={row.inactive || !row.active} style:padding-left="{12 + row.depth * 10}px">
							<span class="div-line"></span>
							{#if row.blockType === 'alt' && onbranch}
								<button
									class="div-btn"
									class:on={row.active}
									onclick={() => onbranch(row.blockKey, row.branchIndex)}
									title="Switch to [{row.label}]"
								>
									[{row.label}]
								</button>
							{:else}
								<span class="div-lbl">[{row.label}]</span>
							{/if}
							<span class="div-line"></span>
						</div>
					{:else if row.kind === 'note'}
						<div
							class="note-row state-{row.state}"
							class:risk={row.noteKind === 'risk'}
							data-row-key={row.key}
						>
							<span class="note-tag">{row.noteKind.toUpperCase()}</span>
							<span class="note-text">{row.text}</span>
						</div>
					{:else if row.kind === 'message'}
						{@const fc = colAt(row.fromIndex)}
						{@const tc = colAt(row.toIndex)}
						{@const pos = labelLeftPct(row)}
						{@const stroke = row.state === 'active' ? TOUR : row.style === 'return' ? '#64748b' : (row.enforcementColour ?? '#334155')}
						<button
							class="msg-row state-{row.state}"
							data-row-key={row.key}
							onclick={() => onselectmessage(row.key)}
							title="Jump to step {row.stepIndex}: {row.label}"
						>
							{#if row.state === 'active'}
								<span class="active-bar" aria-hidden="true"></span>
							{/if}

							<!-- Label, badges, payload and return pairing -->
							<div class="msg-meta" style:left="{pos.left}px" style:width="{pos.maxW}px">
								<div class="meta-top">
									<span class="step-num" class:active={row.state === 'active'}>{row.stepIndex}</span>
									<span class="msg-lbl">{row.label}</span>
									{#if row.contractTag}<span class="c-tag">{row.contractTag}</span>{/if}
									{#if row.enforcementLabel && row.state === 'active'}
										<span class="enf-dot" style:background={row.enforcementColour ?? '#64748b'} title={row.enforcementLabel}></span>
									{/if}
								</div>
								{#if row.data}
									<code class="payload" class:active={row.state === 'active'}>{row.data}</code>
								{/if}
								{#if row.replyTo && row.state === 'active'}
									<span class="reply-hint">↩ reply to #{row.replyTo.stepIndex} {row.replyTo.label}</span>
								{/if}
							</div>

							<!-- Exact-aligned SVG arrow track -->
							{#if fc && tc}
								<svg
									class="arrow-svg"
									width={displayWidth}
									height={row.isSelf ? 30 : 20}
									viewBox="0 0 {displayWidth} {row.isSelf ? 30 : 20}"
									aria-hidden="true"
								>
									{#if row.isSelf}
										{@const loopW = Math.min(46, Math.max(28, displayWidth - fc.cx - 18))}
										{@const d = `M ${fc.cx} 5 H ${fc.cx + loopW} V 23 H ${fc.cx + 5}`}
										<path
											d={d}
											fill="none"
											stroke={stroke}
											stroke-width={row.state === 'active' ? 2.4 : 1.5}
											stroke-dasharray={row.style === 'return' ? '5 3' : undefined}
											stroke-linejoin="round"
										/>
										<path d="M {fc.cx + 9} 19 L {fc.cx + 2} 23 L {fc.cx + 9} 27" fill="none" stroke={stroke} stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
										{#if row.state === 'active'}
											<circle cx={fc.cx + loopW} cy={5 + 18 * prog} r="4" fill={TOUR} stroke="#fff" stroke-width="1.5" />
										{/if}
									{:else}
										{@const dir = tc.cx > fc.cx ? 1 : -1}
										{@const x1 = fc.cx + dir * 2}
										{@const x2 = tc.cx - dir * 5}
										{@const curX = x1 + (x2 - x1) * prog}
										<!-- Base line -->
										<line
											x1={x1}
											y1="10"
											x2={x2}
											y2="10"
											stroke={stroke}
											stroke-opacity={row.state === 'active' ? 0.28 : 1}
											stroke-width={row.state === 'active' ? 2.2 : 1.5}
											stroke-dasharray={row.style === 'return' ? '5 4' : undefined}
										/>
										<!-- Origin dot -->
										<circle cx={fc.cx} cy="10" r={row.state === 'active' ? 3.5 : 2.3} fill={stroke} />
										<!-- Live animated draw + moving chevron synced to C4 flowProgress -->
										{#if row.state === 'active'}
											<line
												x1={x1}
												y1="10"
												x2={curX}
												y2="10"
												stroke={TOUR}
												stroke-width="3"
												stroke-dasharray={row.style === 'return' ? '5 3' : undefined}
												stroke-linecap="round"
											/>
											<g transform="translate({curX} 10) rotate({dir > 0 ? 0 : 180})">
												<circle r="7.5" fill={TOUR} fill-opacity="0.2" />
												<path d="M-4.5,-4 L6,0 L-4.5,4 L-2,0 Z" fill={TOUR} stroke="#fff" stroke-width="1.2" stroke-linejoin="round" />
											</g>
										{:else}
											<!-- Static arrowhead -->
											{#if row.style === 'return' || row.style === 'async'}
												<path
													d="M {x2 - dir * 6} 6 L {x2} 10 L {x2 - dir * 6} 14"
													fill="none"
													stroke={stroke}
													stroke-width="1.6"
													stroke-linecap="round"
													stroke-linejoin="round"
												/>
											{:else}
												<path d="M {x2 - dir * 7} 6.2 L {x2 + dir * 1} 10 L {x2 - dir * 7} 13.8 Z" fill={stroke} />
											{/if}
										{/if}
									{/if}
								</svg>
							{/if}
						</button>
					{/if}
				{/each}
			</div>
		</div>
	</div>
</div>

<style>
	.focus-view {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		background: #fff;
		overflow: hidden;
		font-size: 12px;
	}
	.pinned-header {
		flex: 0 0 auto;
		position: relative;
		z-index: 4;
		background: rgba(255, 255, 255, 0.98);
		border-bottom: 1px solid #cbd5e1;
		box-shadow: 0 2px 8px rgba(15, 23, 42, 0.06);
		padding: 6px 0 8px;
	}
	.group-strip {
		position: relative;
		height: 20px;
		margin-bottom: 5px;
	}
	.group-pill {
		position: absolute;
		top: 0;
		height: 18px;
		display: flex;
		align-items: center;
		justify-content: center;
		background: #f1f5f9;
		border: 1px solid #e2e8f0;
		border-radius: 3px;
		padding: 0 4px;
		font-size: 9px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #475569;
		overflow: hidden;
		white-space: nowrap;
		box-sizing: border-box;
	}
	.group-pill span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.group-pill .dot {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: #94a3b8;
	}
	.col-strip {
		position: relative;
		height: 44px;
	}
	.p-card {
		position: absolute;
		top: 0;
		height: 44px;
		display: flex;
		align-items: stretch;
		padding: 0;
		border: 1px solid #cbd5e1;
		border-radius: 5px;
		background: #fff;
		color: #0f172a;
		cursor: pointer;
		overflow: hidden;
		text-align: left;
		box-sizing: border-box;
		transition: opacity 160ms ease, border-color 160ms ease, box-shadow 160ms ease;
	}
	.p-card .stripe {
		width: 5px;
		flex: 0 0 5px;
		background: var(--accent);
	}
	.p-card.active {
		border-color: #2563eb;
		box-shadow: 0 2px 8px rgba(37, 99, 235, 0.16);
		z-index: 2;
	}
	.p-card.stack {
		border-color: #93c5fd;
		background: #f8fbff;
		opacity: 0.85;
	}
	.p-card.idle {
		opacity: 0.45;
		background: #f8fafc;
	}
	.p-card.idle:hover,
	.p-card.stack:hover {
		opacity: 1;
		border-color: #2563eb;
	}
	.p-card.cross {
		opacity: 1;
		border-color: #2563eb;
		box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.25);
	}
	.p-body {
		flex: 1;
		min-width: 0;
		padding: 4px 7px;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 1px;
	}
	.p-pat {
		font-size: 8.5px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #64748b;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.p-name {
		font-size: 11.5px;
		font-weight: 600;
		line-height: 1.15;
		color: #0f172a;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.p-short {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 9.5px;
		font-weight: 700;
		color: #475569;
		letter-spacing: 0.02em;
	}

	.scroll-body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overflow-x: auto;
		position: relative;
	}
	.stage {
		position: relative;
		min-height: 100%;
		padding: 12px 0 140px;
		box-sizing: border-box;
	}
	.lanes-bg {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}
	.group-lane {
		position: absolute;
		top: 0;
		bottom: 0;
		background: rgba(248, 250, 252, 0.55);
		border-left: 1px solid rgba(226, 232, 240, 0.7);
		border-right: 1px solid rgba(226, 232, 240, 0.7);
	}
	.group-lane.alt {
		background: rgba(241, 245, 249, 0.45);
	}
	.lifeline {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 0;
		border-left: 1.5px dashed #e2e8f0;
		transform: translateX(-0.75px);
		transition: border-color 180ms ease;
	}
	.lifeline.stack {
		border-left-color: #93c5fd;
	}
	.lifeline.active,
	.lifeline.cross {
		border-left: 2px dashed #60a5fa;
	}

	.rows {
		position: relative;
		z-index: 2;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.block-row {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		padding: 5px 12px;
		margin: 4px 8px 0;
		background: rgba(248, 250, 252, 0.92);
		border: 1px solid #e2e8f0;
		border-radius: 5px;
	}
	.block-row.inactive {
		opacity: 0.35;
	}
	.block-tag {
		font-size: 9px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: #fff;
		background: #334155;
		padding: 1px 6px;
		border-radius: 3px;
	}
	.block-lbl {
		font-size: 11px;
		font-weight: 600;
		color: #334155;
	}
	.alt-pills {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-wrap: wrap;
	}
	.alt-pill {
		font: inherit;
		font-size: 10.5px;
		font-weight: 500;
		padding: 2px 7px;
		border-radius: 999px;
		border: 1px solid #cbd5e1;
		background: #fff;
		color: #475569;
		cursor: pointer;
	}
	.alt-pill.on {
		background: #2563eb;
		border-color: #2563eb;
		color: #fff;
		font-weight: 600;
	}
	.div-row {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 2px 12px;
		margin: 2px 8px;
	}
	.div-row.inactive {
		opacity: 0.55;
	}
	.div-line {
		flex: 1;
		height: 0;
		border-top: 1px dashed #cbd5e1;
	}
	.div-lbl {
		font-size: 10.5px;
		font-weight: 600;
		color: #64748b;
	}
	.div-btn {
		font: inherit;
		font-size: 10.5px;
		font-weight: 600;
		padding: 1px 7px;
		border-radius: 999px;
		border: 1px solid #cbd5e1;
		background: #fff;
		color: #475569;
		cursor: pointer;
	}
	.div-btn.on {
		border-color: #2563eb;
		color: #1d4ed8;
		background: #eff6ff;
	}

	.msg-row {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: stretch;
		width: 100%;
		border: 0;
		background: transparent;
		padding: 7px 0 5px;
		margin: 0;
		text-align: left;
		cursor: pointer;
		transition: opacity 160ms ease, background-color 160ms ease;
	}
	.msg-row:hover {
		background: rgba(241, 245, 249, 0.72);
	}
	.msg-row.state-active {
		background: rgba(239, 246, 255, 0.92);
		box-shadow: inset 0 1px 0 #bfdbfe, inset 0 -1px 0 #bfdbfe;
		opacity: 1;
		padding: 10px 0 8px;
	}
	.msg-row.state-past {
		opacity: 0.74;
	}
	.msg-row.state-future {
		opacity: 0.44;
	}
	.msg-row.state-inactive-branch {
		opacity: 0.22;
	}
	.msg-row.state-past:hover,
	.msg-row.state-future:hover,
	.msg-row.state-inactive-branch:hover {
		opacity: 0.95;
	}
	.active-bar {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		width: 4px;
		background: #2563eb;
	}
	.msg-meta {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 3px;
		margin-bottom: 2px;
		box-sizing: border-box;
	}
	.meta-top {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-wrap: wrap;
		gap: 5px;
		max-width: 100%;
		background: rgba(255, 255, 255, 0.9);
		padding: 1px 6px;
		border-radius: 4px;
	}
	.step-num {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 17px;
		height: 17px;
		padding: 0 4px;
		border-radius: 999px;
		font-size: 9.5px;
		font-weight: 700;
		background: #f1f5f9;
		border: 1px solid #cbd5e1;
		color: #475569;
		font-variant-numeric: tabular-nums;
	}
	.step-num.active {
		background: #2563eb;
		border-color: #2563eb;
		color: #fff;
	}
	.msg-lbl {
		font-size: 12px;
		font-weight: 600;
		color: #0f172a;
		line-height: 1.25;
	}
	.c-tag {
		font-size: 9px;
		font-weight: 700;
		padding: 0 4px;
		border-radius: 3px;
		background: #f1f5f9;
		border: 1px solid #cbd5e1;
		color: #475569;
	}
	.enf-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		flex: none;
	}
	.payload {
		font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
		font-size: 10px;
		background: #f1f5f9;
		border: 1px solid #cbd5e1;
		color: #334155;
		padding: 1px 6px;
		border-radius: 3px;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.payload.active {
		background: #fff;
		border-color: #93c5fd;
		color: #0f172a;
		white-space: normal;
		word-break: break-word;
		text-align: center;
	}
	.reply-hint {
		font-size: 10px;
		color: #475569;
		font-style: italic;
	}
	.arrow-svg {
		display: block;
		overflow: visible;
	}

	.note-row {
		margin: 4px 12px;
		padding: 6px 10px;
		border-radius: 5px;
		border: 1px solid #cbd5e1;
		border-left: 3px solid #64748b;
		background: #f8fafc;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.note-row.risk {
		border-color: #f59e0b;
		border-left-color: #b45309;
		background: #fffbeb;
	}
	.note-row.state-active {
		box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.35);
	}
	.note-row.state-future {
		opacity: 0.45;
	}
	.note-row.state-inactive-branch {
		opacity: 0.22;
	}
	.note-tag {
		font-size: 9px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: #64748b;
	}
	.note-row.risk .note-tag {
		color: #b45309;
	}
	.note-text {
		font-size: 11.5px;
		color: #1e293b;
		line-height: 1.35;
	}
</style>
