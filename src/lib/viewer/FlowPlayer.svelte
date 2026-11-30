<script lang="ts">
	import type { Model, Profile, Sequence } from '../model/types.js';
	import type { CompiledPlayback, FlowState } from './sequence-player.js';

	let {
		sequences,
		compiled,
		state,
		model,
		profile,
		compact = false,
		seqWindowOpen = false,
		onselectsequence,
		ontoggleplay,
		onstep,
		ongoto,
		onbranch,
		onspeed,
		ontogglefollow,
		ontoggleseqwindow,
		onopensequence,
		onclose
	}: {
		sequences: Sequence[];
		compiled: CompiledPlayback;
		state: FlowState;
		model: Model;
		profile: Profile;
		compact?: boolean;
		seqWindowOpen?: boolean;
		onselectsequence: (id: string) => void;
		ontoggleplay: () => void;
		onstep: (delta: number) => void;
		ongoto: (index: number) => void;
		onbranch: (blockKey: string, branchIndex: number) => void;
		onspeed: () => void;
		ontogglefollow: () => void;
		ontoggleseqwindow?: () => void;
		onopensequence: (id: string) => void;
		onclose: () => void;
	} = $props();

	const total = $derived(compiled.frames.length);
	const frame = $derived(compiled.frames[state.frameIndex]);
	const primaryHop = $derived(frame?.hops[0]);
	const titleOf = (id: string) => model.elements.find((e) => e.id === id)?.title ?? id;
	const enfOf = (id: string | undefined) => (id ? profile.enforcement[id] : undefined);
</script>

<section class="flow" class:compact aria-label="Sequence flow player" aria-live="polite">
	<div class="row top">
		<div class="left-group">
			<span class="tag">FLOW</span>
			{#if sequences.length > 1}
				<select
					class="seq-select"
					aria-label="Sequence"
					value={state.sequenceId}
					onchange={(e) => onselectsequence(e.currentTarget.value)}
				>
					{#each sequences as seq (seq.id)}
						<option value={seq.id}>{seq.title}</option>
					{/each}
				</select>
			{:else}
				<strong class="seq-title">{compiled.sequence.title}</strong>
			{/if}
			<span class="counter">{total ? state.frameIndex + 1 : 0} / {total}</span>
		</div>

		<div class="controls">
			<button onclick={() => onstep(-1)} disabled={state.frameIndex <= 0} aria-label="Previous step" title="Previous step (←)">◀</button>
			<button class="play" onclick={ontoggleplay} disabled={total === 0} aria-label={state.playing ? 'Pause' : 'Play'} title="Play / Pause (Space)">
				{state.playing ? '⏸ Pause' : '▶ Play'}
			</button>
			<button onclick={() => onstep(1)} disabled={state.frameIndex >= total - 1} aria-label="Next step" title="Next step (→)">▶</button>
			<button class="subtle" onclick={onspeed} title="Playback speed">{state.speed}×</button>
			{#if ontoggleseqwindow}
				<button
					class="subtle"
					class:on={seqWindowOpen}
					onclick={ontoggleseqwindow}
					title={seqWindowOpen ? 'Hide companion sequence window' : 'Show synchronized sequence diagram alongside C4'}
				>
					⇅ Sequence
				</button>
			{/if}
			{#if !compact}
				<button class="subtle" class:on={state.followCamera} onclick={ontogglefollow} title="Follow active step with camera">
					Follow
				</button>
				<button class="subtle" onclick={() => onopensequence(state.sequenceId)} title="Open full sequence tab">
					Full ↗
				</button>
			{/if}
			<button class="close" onclick={onclose} aria-label="Close flow player" title="Close flow (Esc)">×</button>
		</div>
	</div>

	{#if compiled.altGroups.length}
		<div class="row branches">
			{#each compiled.altGroups as grp (grp.key)}
				<div class="branch-group" role="group" aria-label="Branch selection">
					<span class="branch-lbl">ALT</span>
					{#each grp.options as opt, i (i)}
						<button class="branch-btn" class:on={grp.selected === i} onclick={() => onbranch(grp.key, i)}>
							{opt}
						</button>
					{/each}
				</div>
			{/each}
		</div>
	{/if}

	{#if frame}
		<div class="row detail">
			{#if frame.context.length}
				<div class="ctx-tags">
					{#each frame.context as c, i (i)}
						<span class="ctx {c.kind}">{c.kind === 'loop' ? '↻ ' : ''}{c.kind.toUpperCase()}: {c.label}</span>
					{/each}
				</div>
			{/if}

			{#if frame.hops.length > 1}
				<div class="multi">
					{#each frame.hops as h (h.key)}
						<div class="hop-line">
							<span class="route">{titleOf(h.sourceEl)} {h.resolved.style === 'return' ? '⇢' : '→'} {titleOf(h.targetEl)}</span>
							<strong>{h.resolved.label}</strong>
							{#if h.resolved.data}<code class="data">{h.resolved.data}</code>{/if}
						</div>
					{/each}
				</div>
			{:else if primaryHop}
				{@const enf = enfOf(primaryHop.resolved.enforcement)}
				<div class="hop-line">
					<span class="route">
						{titleOf(primaryHop.sourceEl)}
						{primaryHop.resolved.style === 'return' ? '⇢' : '→'}
						{titleOf(primaryHop.targetEl)}
					</span>
					<strong>{primaryHop.resolved.label}</strong>
					{#if primaryHop.resolved.data}
						<code class="data">{primaryHop.resolved.data}</code>
					{/if}
					{#if enf}
						<span class="enf" style:--ec={enf.colour}>{enf.label}</span>
					{/if}
				</div>
			{:else if frame.note}
				<div class="note-line">
					<span class="note-kind">{frame.note.kind.toUpperCase()}</span>
					<span>{frame.note.text}</span>
				</div>
			{/if}
		</div>
	{/if}

	{#if total > 1}
		<div class="scrubber" role="group" aria-label="Sequence timeline">
			{#each compiled.frames as f (f.index)}
				<button
					class="tick"
					class:active={f.index === state.frameIndex}
					class:done={f.index < state.frameIndex}
					onclick={() => ongoto(f.index)}
					aria-label="Step {f.index + 1}"
					title={f.hops[0]?.resolved.label ?? f.note?.text ?? `Step ${f.index + 1}`}
				></button>
			{/each}
		</div>
	{/if}
</section>

<style>
	.flow {
		position: absolute;
		left: 14px;
		right: 14px;
		bottom: 14px;
		max-width: 820px;
		margin: 0 auto;
		background: rgba(255, 255, 255, 0.97);
		border: 1px solid #cbd5e1;
		border-left: 4px solid #2563eb;
		border-radius: 6px;
		box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
		padding: 10px 12px;
		display: flex;
		flex-direction: column;
		gap: 7px;
		font-size: 12.5px;
		color: #0f172a;
		z-index: 8;
	}
	.flow.compact {
		left: 8px;
		right: 8px;
		bottom: 8px;
		border-left-width: 1px;
		border-top: 3px solid #2563eb;
		padding: 8px 10px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.top {
		justify-content: space-between;
	}
	.left-group,
	.controls {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
	}
	.tag {
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: #2563eb;
		background: #eff6ff;
		border: 1px solid #bfdbfe;
		padding: 1px 6px;
		border-radius: 3px;
	}
	.seq-title {
		font-size: 13px;
	}
	.seq-select {
		font: inherit;
		font-weight: 600;
		padding: 2px 6px;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		background: #fff;
		color: #0f172a;
	}
	.counter {
		font-size: 11.5px;
		color: #64748b;
		font-variant-numeric: tabular-nums;
	}
	button {
		font: inherit;
		font-size: 12px;
		padding: 3px 8px;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		background: #fff;
		color: #0f172a;
		cursor: pointer;
		touch-action: manipulation;
	}
	button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.play {
		background: #2563eb;
		border-color: #2563eb;
		color: #fff;
		font-weight: 600;
		min-width: 72px;
	}
	.subtle {
		color: #475569;
	}
	.subtle.on {
		background: #eff6ff;
		border-color: #2563eb;
		color: #1d4ed8;
		font-weight: 600;
	}
	.close {
		border: 0;
		background: none;
		color: #64748b;
		font-size: 18px;
		line-height: 1;
		padding: 2px 6px;
	}
	.branches {
		gap: 10px;
	}
	.branch-group {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex-wrap: wrap;
	}
	.branch-lbl {
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.06em;
		color: #64748b;
	}
	.branch-btn {
		font-size: 11.5px;
		padding: 2px 7px;
		border-radius: 999px;
		color: #334155;
	}
	.branch-btn.on {
		background: #0f172a;
		border-color: #0f172a;
		color: #fff;
	}
	.detail {
		justify-content: space-between;
		gap: 6px;
	}
	.ctx-tags {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
	}
	.ctx {
		font-size: 10.5px;
		font-weight: 600;
		padding: 1px 6px;
		border-radius: 3px;
		background: #f1f5f9;
		color: #334155;
		border: 1px solid #e2e8f0;
	}
	.hop-line {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.multi {
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.route {
		color: #475569;
		font-size: 12px;
	}
	.data {
		background: #f1f5f9;
		border: 1px solid #cbd5e1;
		border-radius: 3px;
		padding: 1px 6px;
		font-size: 11.5px;
		color: #334155;
	}
	.enf {
		font-size: 11px;
		font-weight: 600;
		color: var(--ec);
		border: 1px solid color-mix(in srgb, var(--ec) 40%, white);
		background: color-mix(in srgb, var(--ec) 8%, white);
		border-radius: 3px;
		padding: 1px 6px;
	}
	.note-line {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.note-kind {
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: #b45309;
		background: #fffbeb;
		border: 1px solid #fde68a;
		padding: 1px 6px;
		border-radius: 3px;
	}
	.scrubber {
		display: flex;
		gap: 4px;
		align-items: center;
	}
	.tick {
		flex: 1;
		height: 7px;
		padding: 0;
		border: 0;
		border-radius: 999px;
		background: #e2e8f0;
	}
	.tick.done {
		background: #93c5fd;
	}
	.tick.active {
		background: #2563eb;
	}
</style>
