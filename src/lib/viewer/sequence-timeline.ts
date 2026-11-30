import type { SequenceBranchPath, SequenceDiagram } from '../render/sequence.js';
import type { SequenceItem } from '../model/types.js';
import { isSequenceBlock, isSequenceMessage, isSequenceNote, resolveMessage } from '../model/sequences.js';
import { clampFrame, type CompiledPlayback } from './sequence-player.js';

/**
 * Pure, DOM-free timeline & accordion layout model for animated sequence playback views
 * (`SequenceFocusView` and `SequenceFeedView`).
 */

export interface TimelineParticipant {
	id: string;
	label: string;
	shortLabel: string;
	parentId?: string;
	parentLabel?: string;
	colour?: string;
	patternLabel?: string;
	change?: string;
}

export interface TimelineGroupSpan {
	parentId: string;
	label: string;
	startIndex: number;
	endIndex: number;
}

export type TimelineItemState = 'past' | 'active' | 'future' | 'inactive-branch';

export interface TimelineBlockHeaderRow {
	kind: 'block-header';
	key: string;
	blockKey: string;
	blockType: 'alt' | 'opt' | 'loop' | 'par';
	label: string;
	depth: number;
	altBranches?: { index: number; label: string; active: boolean }[];
	inactive: boolean;
}

export interface TimelineBlockDividerRow {
	kind: 'block-divider';
	key: string;
	blockKey: string;
	blockType: 'alt' | 'par';
	branchIndex: number;
	label: string;
	depth: number;
	active: boolean;
	inactive: boolean;
}

export interface TimelineMessageRow {
	kind: 'message';
	key: string;
	stepIndex: number;
	frameIndex?: number;
	state: TimelineItemState;
	fromId: string;
	toId: string;
	fromIndex: number;
	toIndex: number;
	isSelf: boolean;
	style: 'call' | 'async' | 'return';
	label: string;
	data?: string;
	enforcement?: string;
	enforcementColour?: string;
	enforcementLabel?: string;
	contractTag?: string;
	callDepth: number;
	depth: number;
	replyTo?: { stepIndex: number; label: string };
	branchPath: SequenceBranchPath[];
}

export interface TimelineNoteRow {
	kind: 'note';
	key: string;
	frameIndex?: number;
	state: TimelineItemState;
	noteKind: string;
	text: string;
	targets: string[];
	depth: number;
	branchPath: SequenceBranchPath[];
}

export type TimelineRow =
	| TimelineBlockHeaderRow
	| TimelineBlockDividerRow
	| TimelineMessageRow
	| TimelineNoteRow;

export interface SequenceTimeline {
	participants: TimelineParticipant[];
	groups: TimelineGroupSpan[];
	rows: TimelineRow[];
	activeFrameIndex: number;
	activeParticipantIds: Set<string>;
	callStack: string[];
	activeRowKey?: string;
}

export type AccordionRole = 'active' | 'stack' | 'idle';

export interface AccordionColumn {
	id: string;
	index: number;
	role: AccordionRole;
	x: number;
	width: number;
	cx: number;
}

export interface AccordionGroupLayout {
	parentId: string;
	label: string;
	x: number;
	width: number;
}

export interface AccordionLayout {
	columns: AccordionColumn[];
	groups: AccordionGroupLayout[];
	totalWidth: number;
}

function abbreviate(label: string): string {
	const words = label.trim().split(/\s+/).filter(Boolean);
	if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
	return label.slice(0, 2).toUpperCase();
}

function isBranchActive(branchPath: SequenceBranchPath[], branchChoices: Record<string, number>): boolean {
	for (const bp of branchPath) {
		if ((branchChoices[bp.blockKey] ?? 0) !== bp.branchIndex) return false;
	}
	return true;
}

/**
 * Build a unified reading-order timeline with call-stack depth, return pairing,
 * inline `alt` branch state, and per-row playback status.
 */
export function buildSequenceTimeline(
	diagram: SequenceDiagram,
	compiled: CompiledPlayback,
	frameIndex: number,
	branchChoices: Record<string, number> = {}
): SequenceTimeline {
	const activeFrameIndex = clampFrame(frameIndex, compiled.frames.length);
	const { profile, elementsById, patterns, contractTags } = diagram;
	const relsById = new Map((diagram.model.relationships ?? []).map((r) => [r.id, r]));

	// Participants with resolved pattern colour and container info
	const participants: TimelineParticipant[] = diagram.participants.map((p) => {
		const pat = p.el.pattern ? patterns.get(p.el.pattern) : undefined;
		const fam = pat ? profile.patternFamilies[pat.family] : undefined;
		const parentEl = p.parentId ? elementsById.get(p.parentId) : undefined;
		return {
			id: p.id,
			label: p.label,
			shortLabel: abbreviate(p.label),
			parentId: p.parentId,
			parentLabel: parentEl?.title,
			colour: pat?.colour ?? fam?.colour,
			patternLabel: pat?.label ?? (p.el.bespoke !== undefined ? 'Bespoke' : undefined),
			change: p.el.change
		};
	});
	const indexOf = new Map(participants.map((p, i) => [p.id, i]));

	// Contiguous container group spans
	const groups: TimelineGroupSpan[] = [];
	for (let i = 0; i < participants.length; i++) {
		const pid = participants[i].parentId;
		if (!pid) continue;
		const prev = groups[groups.length - 1];
		if (prev && prev.parentId === pid && prev.endIndex === i - 1) {
			prev.endIndex = i;
		} else {
			groups.push({
				parentId: pid,
				label: participants[i].parentLabel ?? pid,
				startIndex: i,
				endIndex: i
			});
		}
	}

	// Build a lookup from note text/index to compiled frame index (matching compilePlayback order)
	const noteFrameByKey = new Map<string, number>();
	let noteFrameCursor = 0;
	for (const f of compiled.frames) {
		if (f.note) {
			noteFrameByKey.set(`active-note:${noteFrameCursor}`, f.index);
			noteFrameCursor++;
		}
	}

	// Walk sequence AST in reading order to build rows, call depths, and return pairings
	const rows: TimelineRow[] = [];
	let msgCounter = 0;
	let blockCounter = 0;
	let noteCounter = 0;
	let activeNoteCounter = 0;

	interface StackEntry {
		caller: string;
		callee: string;
		stepIndex: number;
		label: string;
		branchPath: SequenceBranchPath[];
	}
	const simStack: StackEntry[] = [];
	let snapshotCallStack: string[] = [];
	let activeRowKey: string | undefined;

	const stackToParticipants = (stack: StackEntry[]): string[] => {
		const list: string[] = [];
		for (const e of stack) {
			if (!list.length) list.push(e.caller);
			if (list[list.length - 1] !== e.callee) list.push(e.callee);
		}
		return list;
	};

	const walk = (items: SequenceItem[], depth: number, branchPath: SequenceBranchPath[]) => {
		const branchOn = isBranchActive(branchPath, branchChoices);
		for (const item of items) {
			if (isSequenceBlock(item)) {
				blockCounter++;
				const bKey = item.id ?? `block:${blockCounter}`;
				const isAlt = item.type === 'alt';
				const chosen = isAlt ? (branchChoices[bKey] ?? 0) : 0;
				const altBranches = isAlt
					? [
							{ index: 0, label: item.label || 'branch 1', active: chosen === 0 },
							...(item.branches ?? []).map((br, bi) => ({
								index: bi + 1,
								label: br.label || `else ${bi + 1}`,
								active: chosen === bi + 1
							}))
						]
					: undefined;

				rows.push({
					kind: 'block-header',
					key: `bh:${bKey}`,
					blockKey: bKey,
					blockType: item.type,
					label: item.label,
					depth,
					altBranches,
					inactive: !branchOn
				});

				// Snapshot stack before alt so inactive branches don't corrupt the active stack
				const savedStack = isAlt ? [...simStack] : undefined;
				walk(item.steps, depth + 1, isAlt ? [...branchPath, { blockKey: bKey, branchIndex: 0 }] : branchPath);
				const postPrimaryStack = isAlt && chosen === 0 ? [...simStack] : undefined;

				(item.branches ?? []).forEach((br, bi) => {
					const branchIdx = bi + 1;
					const divLabel = br.label ?? (isAlt ? 'else' : 'and');
					rows.push({
						kind: 'block-divider',
						key: `bd:${bKey}:${branchIdx}`,
						blockKey: bKey,
						blockType: isAlt ? 'alt' : 'par',
						branchIndex: branchIdx,
						label: divLabel,
						depth,
						active: isAlt ? chosen === branchIdx : branchOn,
						inactive: !branchOn
					});
					if (isAlt && savedStack) {
						simStack.length = 0;
						simStack.push(...savedStack);
					}
					walk(br.steps, depth + 1, isAlt ? [...branchPath, { blockKey: bKey, branchIndex: branchIdx }] : branchPath);
				});

				if (isAlt && postPrimaryStack) {
					simStack.length = 0;
					simStack.push(...postPrimaryStack);
				}
				continue;
			}

			if (isSequenceNote(item)) {
				noteCounter++;
				const nKey = item.id ?? `note:${noteCounter}`;
				const targets = item.on ? (Array.isArray(item.on) ? item.on : [item.on]) : [];
				let fIdx: number | undefined;
				if (branchOn) {
					fIdx = noteFrameByKey.get(`active-note:${activeNoteCounter}`);
					activeNoteCounter++;
				}
				const state: TimelineItemState = !branchOn
					? 'inactive-branch'
					: fIdx === undefined
						? 'future'
						: fIdx < activeFrameIndex
							? 'past'
							: fIdx === activeFrameIndex
								? 'active'
								: 'future';
				if (state === 'active' && !activeRowKey) activeRowKey = nKey;
				rows.push({
					kind: 'note',
					key: nKey,
					frameIndex: fIdx,
					state,
					noteKind: item.kind ?? 'note',
					text: item.text,
					targets,
					depth,
					branchPath: [...branchPath]
				});
				continue;
			}

			if (isSequenceMessage(item)) {
				const resolved = resolveMessage(item, relsById, profile);
				if (!resolved) continue;
				const fi = indexOf.get(resolved.from);
				const ti = indexOf.get(resolved.to);
				if (fi === undefined || ti === undefined) continue;
				msgCounter++;
				const mKey = item.id ?? `msg:${msgCounter}`;
				const fIdx = branchOn ? compiled.frameByMessageKey.get(mKey) : undefined;
				const state: TimelineItemState = !branchOn
					? 'inactive-branch'
					: fIdx === undefined
						? 'future'
						: fIdx < activeFrameIndex
							? 'past'
							: fIdx === activeFrameIndex
								? 'active'
								: 'future';

				let callDepth = simStack.length;
				let replyTo: { stepIndex: number; label: string } | undefined;

				if (resolved.style === 'return') {
					// Match the most recent open call into `from` (preferring matching caller `to`)
					let match = -1;
					for (let i = simStack.length - 1; i >= 0; i--) {
						if (simStack[i].callee === resolved.from && simStack[i].caller === resolved.to) {
							match = i;
							break;
						}
					}
					if (match < 0) {
						for (let i = simStack.length - 1; i >= 0; i--) {
							if (simStack[i].callee === resolved.from) {
								match = i;
								break;
							}
						}
					}
					if (match >= 0) {
						replyTo = { stepIndex: simStack[match].stepIndex, label: simStack[match].label };
						callDepth = match;
						if (branchOn && fIdx !== undefined && fIdx <= activeFrameIndex) {
							snapshotCallStack = stackToParticipants(simStack);
						}
						simStack.splice(match);
					}
				} else if (resolved.from !== resolved.to) {
					const entry: StackEntry = {
						caller: resolved.from,
						callee: resolved.to,
						stepIndex: msgCounter,
						label: resolved.label,
						branchPath: [...branchPath]
					};
					if (resolved.style === 'call') {
						simStack.push(entry);
					}
					if (branchOn && fIdx !== undefined && fIdx <= activeFrameIndex) {
						snapshotCallStack =
							resolved.style === 'call'
								? stackToParticipants(simStack)
								: [...stackToParticipants(simStack), resolved.to];
					}
				} else {
					// Self-call stays at current depth
					if (branchOn && fIdx !== undefined && fIdx <= activeFrameIndex) {
						snapshotCallStack = stackToParticipants(simStack);
						if (!snapshotCallStack.includes(resolved.from)) {
							snapshotCallStack = [...snapshotCallStack, resolved.from];
						}
					}
				}

				if (state === 'active' && !activeRowKey) activeRowKey = mKey;

				const enfDef = resolved.enforcement ? profile.enforcement[resolved.enforcement] : undefined;
				rows.push({
					kind: 'message',
					key: mKey,
					stepIndex: msgCounter,
					frameIndex: fIdx,
					state,
					fromId: resolved.from,
					toId: resolved.to,
					fromIndex: fi,
					toIndex: ti,
					isSelf: fi === ti,
					style: resolved.style,
					label: resolved.label,
					data: resolved.data,
					enforcement: resolved.enforcement,
					enforcementColour: enfDef?.colour,
					enforcementLabel: enfDef?.label,
					contractTag: resolved.contract ? contractTags.get(resolved.contract) : undefined,
					callDepth,
					depth,
					replyTo,
					branchPath: [...branchPath]
				});
			}
		}
	};

	walk(diagram.sequence.steps, 0, []);

	// Determine active participants for the current frame
	const activeParticipantIds = new Set<string>();
	const activeFrame = compiled.frames[activeFrameIndex];
	if (activeFrame) {
		for (const h of activeFrame.hops) {
			activeParticipantIds.add(h.sourceEl);
			activeParticipantIds.add(h.targetEl);
		}
		if (activeFrame.note) {
			// Use raw sequence note targets when available
			const activeNoteRow = rows.find((r): r is TimelineNoteRow => r.kind === 'note' && r.state === 'active');
			for (const t of activeNoteRow?.targets ?? activeFrame.note.targets) {
				if (indexOf.has(t)) activeParticipantIds.add(t);
			}
		}
	}

	return {
		participants,
		groups,
		rows,
		activeFrameIndex,
		activeParticipantIds,
		callStack: snapshotCallStack,
		activeRowKey
	};
}

/**
 * Compute smooth accordion / fisheye column positions so active sender/receiver cards
 * expand to crisp readable widths while inactive participants compress into slim rails
 * that preserve spatial orientation inside narrow docked or floating panes.
 */
export function computeAccordionLayout(
	participants: TimelineParticipant[],
	groups: TimelineGroupSpan[],
	activeIds: Set<string>,
	stackIds: Set<string>,
	hoveredId: string | undefined,
	containerWidth: number
): AccordionLayout {
	const n = participants.length;
	if (n === 0) return { columns: [], groups: [], totalWidth: Math.max(240, containerWidth) };

	const padX = 12;
	const gap = 6;
	const usableW = Math.max(280, containerWidth - padX * 2);

	const roles: AccordionRole[] = participants.map((p, i) => {
		if (activeIds.has(p.id) || p.id === hoveredId) return 'active';
		if (activeIds.size === 0 && i < 2) return 'active';
		if (stackIds.has(p.id)) return 'stack';
		return 'idle';
	});

	const nActive = roles.filter((r) => r === 'active').length;
	const nStack = roles.filter((r) => r === 'stack').length;
	const nIdle = roles.filter((r) => r === 'idle').length;
	const totalGaps = Math.max(0, n - 1) * gap;

	// Choose compact rail widths that adapt gently when there are many participants
	let idleW = n <= 6 ? 32 : n <= 9 ? 24 : 20;
	let stackW = n <= 6 ? 46 : n <= 9 ? 36 : 28;
	const minActiveW = nActive === 1 ? 164 : 124;
	const maxActiveW = nActive === 1 ? 220 : 186;

	// Compress rails slightly if active cards would otherwise fall below minActiveW
	const neededForMin = nActive * minActiveW + nStack * stackW + nIdle * idleW + totalGaps;
	if (neededForMin > usableW && (nIdle > 0 || nStack > 0)) {
		idleW = Math.max(18, idleW - 8);
		stackW = Math.max(26, stackW - 10);
	}

	const railTotal = nStack * stackW + nIdle * idleW + totalGaps;
	const remForActive = Math.max(nActive * minActiveW, usableW - railTotal);
	const activeW = nActive > 0 ? Math.min(maxActiveW, Math.max(minActiveW, Math.floor(remForActive / nActive))) : minActiveW;

	const widths = roles.map((r) => (r === 'active' ? activeW : r === 'stack' ? stackW : idleW));
	const contentW = widths.reduce((a, b) => a + b, 0) + totalGaps;
	// Center horizontally when everything easily fits inside the pane
	let cursorX = contentW < usableW ? Math.round((containerWidth - contentW) / 2) : padX;

	const columns: AccordionColumn[] = participants.map((p, index) => {
		const width = widths[index];
		const x = cursorX;
		cursorX += width + gap;
		return {
			id: p.id,
			index,
			role: roles[index],
			x,
			width,
			cx: x + width / 2
		};
	});

	const groupLayouts: AccordionGroupLayout[] = groups.map((gr) => {
		const first = columns[gr.startIndex];
		const last = columns[gr.endIndex];
		const x = first.x - 2;
		const width = last.x + last.width - first.x + 4;
		return { parentId: gr.parentId, label: gr.label, x, width };
	});

	return {
		columns,
		groups: groupLayouts,
		totalWidth: Math.max(containerWidth, Math.ceil(contentW + padX * 2))
	};
}
