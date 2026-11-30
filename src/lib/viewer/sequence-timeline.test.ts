import { describe, expect, it } from 'vitest';
import { check } from '../api.js';
import { buildDiagram } from '../render/diagram.js';
import { buildSequenceDiagram } from '../render/sequence.js';
import { loadExample } from '../test/fixtures.js';
import { compilePlayback } from './sequence-player.js';
import { buildSequenceTimeline, computeAccordionLayout, type TimelineMessageRow } from './sequence-timeline.js';

describe('sequence-timeline', () => {
	it('builds call stack, return pairing, and branch states for versioned-wiring write-pin', async () => {
		const { model, profile } = loadExample('versioned-wiring');
		const res = check(model, profile);
		const diagram = await buildDiagram(res.model!, res.profile!, { view: 'engineering' });
		const seq = res.model!.sequences!.find((s) => s.id === 'write-pin')!;
		const seqDiag = buildSequenceDiagram(res.model!, res.profile!, { sequence: 'write-pin' });
		const compiled = compilePlayback(res.model!, res.profile!, seq, diagram, {});

		// At frame 2 (picker -> guard "set pin"): call stack is route -> frame -> picker -> guard
		const atCall = buildSequenceTimeline(seqDiag, compiled, 2, {});
		expect(atCall.callStack).toEqual(['route', 'frame', 'picker', 'guard']);
		expect([...atCall.activeParticipantIds]).toEqual(['picker', 'guard']);
		const msgRows = atCall.rows.filter((r): r is TimelineMessageRow => r.kind === 'message');
		expect(msgRows).toHaveLength(8);
		expect(msgRows[2].state).toBe('active');
		expect(msgRows[0].state).toBe('past');
		expect(msgRows[3].state).toBe('future');
		// Released branch message is marked inactive-branch when branch 0 (draft) is active
		const rejectRow = msgRows.find((r) => r.label === 'reject (frozen)')!;
		expect(rejectRow.state).toBe('inactive-branch');

		// Return message ("pin updated") pairs with its call ("set pin", step #3)
		const returnRow = msgRows.find((r) => r.label === 'pin updated')!;
		expect(returnRow.replyTo).toEqual({ stepIndex: 3, label: 'set pin' });

		// Switching to branch 1 (released) flips draft rows to inactive-branch and activates reject
		const releasedCompiled = compilePlayback(res.model!, res.profile!, seq, diagram, { 'branch-lifecycle': 1 });
		const atReject = buildSequenceTimeline(seqDiag, releasedCompiled, 4, { 'branch-lifecycle': 1 });
		const relMsgs = atReject.rows.filter((r): r is TimelineMessageRow => r.kind === 'message');
		expect(relMsgs.find((r) => r.label === 'reject (frozen)')?.state).toBe('active');
		expect(relMsgs.find((r) => r.label === 'pin updated')?.state).toBe('inactive-branch');
	});

	it('computes accordion column layout keeping active cards wide and inactive rails compact inside narrow width', async () => {
		const { model, profile } = loadExample('versioned-wiring');
		const res = check(model, profile);
		const diagram = await buildDiagram(res.model!, res.profile!, { view: 'engineering' });
		const seq = res.model!.sequences!.find((s) => s.id === 'write-pin')!;
		const seqDiag = buildSequenceDiagram(res.model!, res.profile!, { sequence: 'write-pin' });
		const compiled = compilePlayback(res.model!, res.profile!, seq, diagram, {});
		const timeline = buildSequenceTimeline(seqDiag, compiled, 2, {});

		const layout = computeAccordionLayout(
			timeline.participants,
			timeline.groups,
			timeline.activeParticipantIds,
			new Set(timeline.callStack),
			undefined,
			460
		);

		expect(layout.columns).toHaveLength(6);
		const picker = layout.columns.find((c) => c.id === 'picker')!;
		const guard = layout.columns.find((c) => c.id === 'guard')!;
		const pins = layout.columns.find((c) => c.id === 'pins')!;
		const route = layout.columns.find((c) => c.id === 'route')!;

		expect(picker.role).toBe('active');
		expect(guard.role).toBe('active');
		expect(route.role).toBe('stack');
		expect(pins.role).toBe('idle');

		// Active sender/receiver are dramatically wider than idle rails and fit cleanly inside ~460px
		expect(picker.width).toBeGreaterThanOrEqual(124);
		expect(guard.width).toBeGreaterThanOrEqual(124);
		expect(pins.width).toBeLessThanOrEqual(32);
		expect(route.width).toBeGreaterThan(pins.width);
		expect(layout.totalWidth).toBeLessThanOrEqual(480);

		// Group spans align tightly around their participant columns
		expect(layout.groups.map((g) => g.parentId)).toEqual(['web', 'api', 'db']);
		for (let i = 1; i < layout.columns.length; i++) {
			expect(layout.columns[i].x).toBeGreaterThan(layout.columns[i - 1].x + layout.columns[i - 1].width);
		}
	});
});
