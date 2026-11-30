import { XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import { check } from '../api.js';
import type { Model } from '../model/types.js';
import { loadExample } from '../test/fixtures.js';
import { buildSequenceDiagram, renderSequence } from './sequence.js';

describe('sequence renderer', () => {
	it('renders well-formed, deterministic SVG for all sequences in versioned-wiring', () => {
		const { model, profile } = loadExample('versioned-wiring');
		const res = check(model, profile);
		expect(res.ok).toBe(true);
		expect(res.diagnostics).toEqual([]);
		expect(res.model!.sequences?.length).toBeGreaterThanOrEqual(2);

		for (const seq of res.model!.sequences!) {
			const a = renderSequence(res.model!, res.profile!, { sequence: seq.id, appendix: true });
			const b = renderSequence(res.model!, res.profile!, { sequence: seq.id, appendix: true });
			expect(XMLValidator.validate(a.svg)).toBe(true);
			expect(a.svg).toBe(b.svg);
			expect(a.svg).not.toMatch(/NaN|undefined/);
			expect(a.svg).toContain('SEQUENCE VIEW');
			expect(a.width).toBeGreaterThan(400);
			expect(a.height).toBeGreaterThan(200);
			expect(a.appendix).toContain(`# ${seq.title} — appendix`);
		}
	});

	it('groups contiguous participants by parent container and renders blocks, self-calls, data pills and contracts', () => {
		const { model, profile } = loadExample('versioned-wiring');
		const res = check(model, profile);
		const d = buildSequenceDiagram(res.model!, res.profile!, { sequence: 'write-pin' });

		// 3 container groups: web (route, frame, picker), api (guard), db (pins, contractVersions)
		expect(d.groups.map((g) => g.parentId)).toEqual(['web', 'api', 'db']);
		expect(d.participants.map((p) => p.id)).toEqual(['route', 'frame', 'picker', 'guard', 'pins', 'contractVersions']);
		expect(d.blocks).toHaveLength(1);
		expect(d.blocks[0].block.type).toBe('alt');
		expect(d.blocks[0].branchHeaders).toHaveLength(2);
		expect(d.notes).toHaveLength(1);
		expect(d.messages.length).toBe(8);
		expect(d.activations.length).toBeGreaterThan(0);
		expect(d.contractTags.get('setPin')).toBe('C1');
		// alt branch messages carry exact branchPath for playback sync and branch dimming
		const draftMsgs = d.messages.filter((m) => m.branchPath.some((b) => b.blockKey === 'branch-lifecycle' && b.branchIndex === 0));
		const releasedMsgs = d.messages.filter((m) => m.branchPath.some((b) => b.blockKey === 'branch-lifecycle' && b.branchIndex === 1));
		expect(draftMsgs).toHaveLength(3);
		expect(releasedMsgs).toHaveLength(1);
		// data payload pills use monospace typography and container lanes extend down the lifeline
		const rendered = renderSequence(res.model!, res.profile!, { sequence: 'write-pin' });
		expect(rendered.svg).toContain('ui-monospace');
		expect(rendered.svg).toContain('data-activation=');
		expect(d.groups[0].rect.height).toBeGreaterThan(200);
		// participant headers do not overlap horizontally
		for (let i = 1; i < d.participants.length; i++) {
			const prev = d.participants[i - 1].headerRect;
			const cur = d.participants[i].headerRect;
			expect(cur.x).toBeGreaterThan(prev.x + prev.width);
		}
		// messages advance monotonically top-to-bottom
		for (let i = 1; i < d.messages.length; i++) {
			expect(d.messages[i].y).toBeGreaterThan(d.messages[i - 1].y);
		}
	});

	it('handles opt, loop, par blocks, async messages and explicit unlinked messages', () => {
		const model: Model = {
			schemaVersion: 1,
			title: 'Blocks',
			views: [{ id: 'eng', kind: 'engineering', title: 'Eng' }],
			elements: [
				{ id: 'a', kind: 'component', title: 'Alpha', pattern: 'web/page', change: 'new' },
				{ id: 'b', kind: 'component', title: 'Beta', pattern: 'api/mutation', change: 'new' },
				{ id: 'c', kind: 'data', title: 'Store', pattern: 'data/table', change: 'reused' }
			],
			relationships: [
				{ id: 'ab', from: 'a', to: 'b', kind: 'calls', change: 'new' },
				{ id: 'bc', from: 'b', to: 'c', kind: 'writes', enforcement: 'platform', change: 'new' }
			],
			sequences: [
				{
					id: 'all-blocks',
					title: 'All control blocks',
					steps: [
						{ relationship: 'ab', style: 'async', label: 'dispatch', data: '{ id }' },
						{
							type: 'loop',
							label: 'each item',
							steps: [
								{
									type: 'par',
									label: 'fan-out',
									steps: [{ relationship: 'bc', label: 'write primary', data: 'row' }],
									branches: [{ label: 'audit', steps: [{ from: 'b', to: 'b', label: 'log audit' }] }]
								}
							]
						},
						{
							type: 'opt',
							label: 'has callback',
							steps: [{ relationship: 'ab', style: 'return', label: 'ack' }]
						}
					]
				}
			]
		};
		const res = check(model);
		expect(res.ok).toBe(true);
		const rendered = renderSequence(res.model!, res.profile!, { sequence: 'all-blocks' });
		expect(XMLValidator.validate(rendered.svg)).toBe(true);
		expect(rendered.diagram.blocks.map((b) => b.block.type)).toEqual(['par', 'loop', 'opt']);
		expect(rendered.svg).toContain('LOOP');
		expect(rendered.svg).toContain('PAR');
		expect(rendered.svg).toContain('OPT');
	});
});
