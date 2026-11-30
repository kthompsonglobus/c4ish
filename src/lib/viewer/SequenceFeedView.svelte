<script lang="ts">
	import type { SequenceDiagram } from '../render/sequence.js';
	import type { CompiledPlayback } from './sequence-player.js';
	import {
		buildSequenceTimeline,
		type TimelineMessageRow,
		type TimelineNoteRow,
		type TimelineParticipant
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

	let streamEl: HTMLDivElement | undefined = $state();
	const reducedMotion = $derived(
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
	);
	const prog = $derived(reducedMotion ? 1 : Math.max(0, Math.min(1, progress)));

	const timeline = $derived(buildSequenceTimeline(diagram, compiled, frameIndex, branchChoices));
	const participantById = $derived(new Map<string, TimelineParticipant>(timeline.participants.map((p) => [p.id, p])));

	const activeMsg = $derived(
		timeline.rows.find((r): r is TimelineMessageRow => r.kind === 'message' && r.state === 'active')
	);
	const activeNote = $derived(
		!activeMsg
			? timeline.rows.find((r): r is TimelineNoteRow => r.kind === 'note' && r.state === 'active')
			: undefined
	);
	const activeFrame = $derived(compiled.frames[timeline.activeFrameIndex]);

	const matchesCross = (id: string): boolean => {
		if (!crossHighlightElementId) return false;
		if (id === crossHighlightElementId) return true;
		let cur = participantById.get(id)?.parentId;
		const seen = new Set<string>();
		while (cur && !seen.has(cur)) {
			if (cur === crossHighlightElementId) return true;
			seen.add(cur);
			cur = diagram.elementsById.get(cur)?.parent;
		}
		return false;
	};

	// Auto-scroll stream to keep the active step comfortably centered
	$effect(() => {
		const key = timeline.activeRowKey;
		const scroller = streamEl;
		if (!key || !scroller) return;
		requestAnimationFrame(() => {
			const rowEl = scroller.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`);
			if (!rowEl) return;
			const targetTop = Math.max(0, rowEl.offsetTop - Math.round(scroller.clientHeight * 0.35));
			scroller.scrollTo({ top: targetTop, behavior: reducedMotion ? 'auto' : 'smooth' });
		});
	});
</script>

<div class="feed-view">
	<!-- Pinned 2-actor active stage card + live call-stack breadcrumb -->
	<div class="stage-pin">
		{#if activeFrame?.context.length}
			<div class="ctx-bar">
				{#each activeFrame.context as ctx, i (i)}
					<span class="ctx-chip">{ctx.kind.toUpperCase()}: {ctx.label}</span>
				{/each}
			</div>
		{/if}

		{#if activeMsg}
			{@const fromP = participantById.get(activeMsg.fromId)}
			{@const toP = participantById.get(activeMsg.toId)}
			<div class="actor-stage" class:self={activeMsg.isSelf}>
				{#if fromP}
					<button
						class="actor-card"
						style:--accent={fromP.colour ?? '#64748b'}
						onpointerenter={() => onhoverparticipant?.(fromP.id)}
						onpointerleave={() => onhoverparticipant?.(undefined)}
						onclick={() => onselectparticipant(fromP.id)}
					>
						<span class="stripe"></span>
						<span class="a-body">
							<span class="a-role">{activeMsg.isSelf ? 'SELF' : 'FROM'}</span>
							<span class="a-name">{fromP.label}</span>
							{#if fromP.parentLabel}<span class="a-parent">{fromP.parentLabel}</span>{/if}
						</span>
					</button>
				{/if}

				{#if !activeMsg.isSelf}
					<div class="stage-arrow" aria-hidden="true">
						<span class="step-pill">#{activeMsg.stepIndex}</span>
						<svg viewBox="0 0 120 22" width="100%" height="22" preserveAspectRatio="none">
							<line
								x1="4"
								y1="11"
								x2="112"
								y2="11"
								stroke={TOUR}
								stroke-opacity="0.25"
								stroke-width="2.5"
								stroke-dasharray={activeMsg.style === 'return' ? '5 4' : undefined}
							/>
							<line
								x1="4"
								y1="11"
								x2={4 + 108 * prog}
								y2="11"
								stroke={TOUR}
								stroke-width="3"
								stroke-dasharray={activeMsg.style === 'return' ? '5 3' : undefined}
								stroke-linecap="round"
							/>
							<g transform="translate({4 + 108 * prog} 11)">
								<path d="M-5,-4.5 L6,0 L-5,4.5 L-2,0 Z" fill={TOUR} stroke="#fff" stroke-width="1.2" stroke-linejoin="round" />
							</g>
						</svg>
						<span class="arrow-kind">{activeMsg.style}</span>
					</div>

					{#if toP}
						<button
							class="actor-card receiver"
							style:--accent={toP.colour ?? '#64748b'}
							onpointerenter={() => onhoverparticipant?.(toP.id)}
							onpointerleave={() => onhoverparticipant?.(undefined)}
							onclick={() => onselectparticipant(toP.id)}
						>
							<span class="stripe"></span>
							<span class="a-body">
								<span class="a-role">TO</span>
								<span class="a-name">{toP.label}</span>
								{#if toP.parentLabel}<span class="a-parent">{toP.parentLabel}</span>{/if}
							</span>
						</button>
					{/if}
				{/if}
			</div>

			<div class="stage-detail">
				<div class="detail-head">
					<strong>{activeMsg.label}</strong>
					{#if activeMsg.contractTag}<span class="c-tag">{activeMsg.contractTag}</span>{/if}
					{#if activeMsg.enforcementLabel}
						<span class="enf-pill" style:--ec={activeMsg.enforcementColour ?? '#64748b'}>{activeMsg.enforcementLabel}</span>
					{/if}
				</div>
				{#if activeMsg.data}
					<code class="stage-payload">{activeMsg.data}</code>
				{/if}
				{#if activeMsg.replyTo}
					<span class="reply-hint">↩ reply to #{activeMsg.replyTo.stepIndex} {activeMsg.replyTo.label}</span>
				{/if}
			</div>
		{:else if activeNote}
			<div class="stage-note" class:risk={activeNote.noteKind === 'risk'}>
				<span class="note-tag">{activeNote.noteKind.toUpperCase()}</span>
				<span>{activeNote.text}</span>
			</div>
		{/if}

		{#if timeline.callStack.length}
			<div class="stack-bar" aria-label="Call stack">
				<span class="stack-lbl">STACK</span>
				{#each timeline.callStack as pid, i (pid + ':' + i)}
					{@const p = participantById.get(pid)}
					{#if i > 0}<span class="sep" aria-hidden="true">▸</span>{/if}
					<button
						class="stack-chip"
						class:tip={i === timeline.callStack.length - 1}
						style:--accent={p?.colour ?? '#64748b'}
						onpointerenter={() => onhoverparticipant?.(pid)}
						onpointerleave={() => onhoverparticipant?.(undefined)}
						onclick={() => onselectparticipant(pid)}
					>
						{p?.label ?? pid}
					</button>
				{/each}
			</div>
		{/if}
	</div>

	<!-- Indented call-stack execution stream -->
	<div class="stream" bind:this={streamEl}>
		{#each timeline.rows as row (row.key)}
			{#if row.kind === 'block-header'}
				<div class="s-block" class:inactive={row.inactive} style:margin-left="{row.depth * 10}px">
					<span class="block-tag">{row.blockType.toUpperCase()}</span>
					{#if row.altBranches && onbranch}
						<div class="alt-pills">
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
						<span class="block-lbl">{row.label}</span>
					{/if}
				</div>
			{:else if row.kind === 'block-divider'}
				<div class="s-div" class:inactive={row.inactive || !row.active} style:margin-left="{row.depth * 10}px">
					<span class="line"></span>
					{#if row.blockType === 'alt' && onbranch}
						<button class="div-btn" class:on={row.active} onclick={() => onbranch(row.blockKey, row.branchIndex)}>
							{row.label}
						</button>
					{:else}
						<span>{row.label}</span>
					{/if}
					<span class="line"></span>
				</div>
			{:else if row.kind === 'note'}
				<div
					class="s-note state-{row.state}"
					class:risk={row.noteKind === 'risk'}
					data-row-key={row.key}
					style:margin-left="{row.depth * 10}px"
				>
					<span class="note-tag">{row.noteKind.toUpperCase()}</span>
					<span>{row.text}</span>
				</div>
			{:else if row.kind === 'message'}
				{@const fromP = participantById.get(row.fromId)}
				{@const toP = participantById.get(row.toId)}
				{@const isCross = matchesCross(row.fromId) || matchesCross(row.toId)}
				<button
					class="s-row state-{row.state}"
					class:cross={isCross}
					data-row-key={row.key}
					style:padding-left="{10 + Math.min(4, row.callDepth) * 12}px"
					onclick={() => onselectmessage(row.key)}
				>
					<span class="s-num" class:active={row.state === 'active'} class:past={row.state === 'past'}>
						{row.state === 'past' ? '✓' : row.stepIndex}
					</span>
					<div class="s-content">
						<div class="s-route">
							<span class="dot" style:background={fromP?.colour ?? '#64748b'}></span>
							<span class="who">{fromP?.label ?? row.fromId}</span>
							<span class="arr">{row.isSelf ? '↻' : row.style === 'return' ? '⇢' : '→'}</span>
							{#if !row.isSelf}
								<span class="dot" style:background={toP?.colour ?? '#64748b'}></span>
								<span class="who">{toP?.label ?? row.toId}</span>
							{/if}
							{#if row.replyTo}<span class="s-reply">↩ #{row.replyTo.stepIndex}</span>{/if}
						</div>
						<div class="s-main">
							<span class="s-lbl">{row.label}</span>
							{#if row.contractTag}<span class="c-tag">{row.contractTag}</span>{/if}
						</div>
						{#if row.data}
							<code class="s-data">{row.data}</code>
						{/if}
					</div>
				</button>
			{/if}
		{/each}
	</div>
</div>

<style>
	.feed-view {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		background: #fff;
		overflow: hidden;
		font-size: 12px;
	}
	.stage-pin {
		flex: 0 0 auto;
		padding: 10px 10px 8px;
		background: linear-gradient(180deg, #f8fbff 0%, #ffffff 100%);
		border-bottom: 1px solid #cbd5e1;
		box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
		display: flex;
		flex-direction: column;
		gap: 8px;
		z-index: 3;
	}
	.ctx-bar {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
	}
	.ctx-chip {
		font-size: 9.5px;
		font-weight: 700;
		letter-spacing: 0.04em;
		color: #1d4ed8;
		background: #eff6ff;
		border: 1px solid #bfdbfe;
		padding: 1px 6px;
		border-radius: 3px;
	}
	.actor-stage {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(56px, 0.72fr) minmax(0, 1fr);
		align-items: center;
		gap: 6px;
	}
	.actor-stage.self {
		grid-template-columns: minmax(0, 1fr);
	}
	.actor-card {
		display: flex;
		align-items: stretch;
		padding: 0;
		border: 1px solid #cbd5e1;
		border-radius: 6px;
		background: #fff;
		color: #0f172a;
		cursor: pointer;
		overflow: hidden;
		text-align: left;
		min-width: 0;
	}
	.actor-card.receiver {
		border-color: #2563eb;
		box-shadow: 0 2px 8px rgba(37, 99, 235, 0.14);
	}
	.actor-card .stripe {
		width: 5px;
		flex: 0 0 5px;
		background: var(--accent);
	}
	.a-body {
		padding: 5px 7px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.a-role {
		font-size: 8.5px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: #64748b;
	}
	.a-name {
		font-size: 12px;
		font-weight: 600;
		line-height: 1.2;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.a-parent {
		font-size: 9.5px;
		color: #64748b;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.stage-arrow {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1px;
	}
	.step-pill {
		font-size: 9.5px;
		font-weight: 700;
		color: #2563eb;
		font-variant-numeric: tabular-nums;
	}
	.arrow-kind {
		font-size: 9px;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: #64748b;
	}
	.stage-detail {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 6px 8px;
		background: #f8fafc;
		border: 1px solid #e2e8f0;
		border-radius: 5px;
	}
	.detail-head {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		font-size: 12.5px;
	}
	.enf-pill {
		font-size: 10px;
		font-weight: 600;
		color: var(--ec);
		background: #fff;
		border: 1px solid var(--ec);
		padding: 0 5px;
		border-radius: 999px;
	}
	.stage-payload {
		font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
		font-size: 11px;
		background: #fff;
		border: 1px solid #cbd5e1;
		color: #0f172a;
		padding: 3px 7px;
		border-radius: 4px;
		word-break: break-word;
	}
	.reply-hint {
		font-size: 10.5px;
		color: #475569;
		font-style: italic;
	}
	.stage-note {
		padding: 7px 10px;
		border-radius: 5px;
		border: 1px solid #cbd5e1;
		border-left: 3px solid #64748b;
		background: #f8fafc;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.stage-note.risk {
		border-color: #f59e0b;
		border-left-color: #b45309;
		background: #fffbeb;
	}
	.stack-bar {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-wrap: wrap;
		padding-top: 2px;
	}
	.stack-lbl {
		font-size: 9px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: #64748b;
		margin-right: 2px;
	}
	.stack-bar .sep {
		color: #94a3b8;
		font-size: 10px;
	}
	.stack-chip {
		font: inherit;
		font-size: 10.5px;
		padding: 1px 6px;
		border-radius: 4px;
		border: 1px solid #cbd5e1;
		border-left: 3px solid var(--accent);
		background: #fff;
		color: #334155;
		cursor: pointer;
	}
	.stack-chip.tip {
		border-color: #93c5fd;
		border-left-color: #2563eb;
		background: #eff6ff;
		color: #0f172a;
		font-weight: 600;
	}

	.stream {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 8px 8px 80px;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.s-block {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		padding: 5px 8px;
		background: #f8fafc;
		border: 1px solid #e2e8f0;
		border-radius: 5px;
		margin-top: 4px;
	}
	.s-block.inactive {
		opacity: 0.35;
	}
	.block-tag {
		font-size: 9px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: #fff;
		background: #334155;
		padding: 1px 5px;
		border-radius: 3px;
	}
	.block-lbl {
		font-size: 11px;
		font-weight: 600;
		color: #334155;
	}
	.alt-pills {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
	}
	.alt-pill {
		font: inherit;
		font-size: 10.5px;
		padding: 1px 7px;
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
	.s-div {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 10.5px;
		color: #64748b;
		margin: 2px 0;
	}
	.s-div.inactive {
		opacity: 0.55;
	}
	.s-div .line {
		flex: 1;
		border-top: 1px dashed #cbd5e1;
	}
	.div-btn {
		font: inherit;
		font-size: 10.5px;
		padding: 1px 7px;
		border-radius: 999px;
		border: 1px solid #cbd5e1;
		background: #fff;
		color: #475569;
		cursor: pointer;
	}
	.div-btn.on {
		border-color: #2563eb;
		background: #eff6ff;
		color: #1d4ed8;
		font-weight: 600;
	}
	.s-row {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		width: 100%;
		padding: 6px 8px;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		text-align: left;
		cursor: pointer;
		transition: opacity 150ms ease, background-color 150ms ease, border-color 150ms ease;
	}
	.s-row:hover {
		background: #f8fafc;
		opacity: 1;
	}
	.s-row.state-active {
		background: #eff6ff;
		border-color: #93c5fd;
		border-left: 3px solid #2563eb;
		opacity: 1;
	}
	.s-row.state-past {
		opacity: 0.72;
	}
	.s-row.state-future {
		opacity: 0.45;
	}
	.s-row.state-inactive-branch {
		opacity: 0.24;
	}
	.s-row.cross {
		border-color: #93c5fd;
	}
	.s-num {
		flex: 0 0 20px;
		height: 20px;
		border-radius: 999px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 10px;
		font-weight: 700;
		background: #f1f5f9;
		border: 1px solid #cbd5e1;
		color: #475569;
		margin-top: 1px;
	}
	.s-num.past {
		background: #eff6ff;
		border-color: #bfdbfe;
		color: #2563eb;
	}
	.s-num.active {
		background: #2563eb;
		border-color: #2563eb;
		color: #fff;
	}
	.s-content {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.s-route {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-wrap: wrap;
		font-size: 10.5px;
		color: #475569;
	}
	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		flex: none;
	}
	.who {
		font-weight: 500;
	}
	.arr {
		color: #94a3b8;
	}
	.s-reply {
		font-size: 9.5px;
		color: #64748b;
		margin-left: auto;
	}
	.s-main {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
	}
	.s-lbl {
		font-size: 12px;
		font-weight: 600;
		color: #0f172a;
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
	.s-data {
		font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
		font-size: 10px;
		color: #334155;
		background: #f1f5f9;
		padding: 1px 5px;
		border-radius: 3px;
		align-self: flex-start;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.s-note {
		padding: 6px 8px;
		border-radius: 5px;
		border: 1px solid #cbd5e1;
		border-left: 3px solid #64748b;
		background: #f8fafc;
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 11px;
	}
	.s-note.risk {
		border-color: #f59e0b;
		border-left-color: #b45309;
		background: #fffbeb;
	}
	.s-note.state-future {
		opacity: 0.45;
	}
	.s-note.state-inactive-branch {
		opacity: 0.24;
	}
	.note-tag {
		font-size: 9px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: #64748b;
	}
	.s-note.risk .note-tag,
	.stage-note.risk .note-tag {
		color: #b45309;
	}
</style>
