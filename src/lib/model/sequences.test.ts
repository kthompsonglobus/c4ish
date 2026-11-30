import { describe, expect, it } from 'vitest';
import { check } from '../api.js';
import type { Model } from './types.js';
import { resolveMessage, resolveParticipants, sequenceTargetView } from './sequences.js';
import { diffModels } from './diff.js';
import { differenceModel } from './diff-tour.js';

function makeModel(overrides: Partial<Model> = {}): Model {
	return {
		schemaVersion: 1,
		id: 'seq-test',
		title: 'Sequence test',
		views: [{ id: 'engineering', kind: 'engineering', title: 'Engineering' }],
		elements: [
			{ id: 'web', kind: 'container', title: 'Web app', change: 'modified' },
			{ id: 'api', kind: 'container', title: 'Backend', change: 'modified' },
			{ id: 'db', kind: 'store', title: 'Database', change: 'modified' },
			{ id: 'page', kind: 'component', parent: 'web', title: 'Order page', pattern: 'web/page', change: 'modified' },
			{ id: 'add', kind: 'component', parent: 'api', title: 'notes.add', pattern: 'api/mutation', change: 'new' },
			{ id: 'guard', kind: 'component', parent: 'api', title: 'Access guard', pattern: 'api/guard', change: 'reused' },
			{ id: 'notes', kind: 'data', parent: 'db', title: 'orderNotes', pattern: 'data/table', change: 'new' },
			{ id: 'zod', kind: 'library', title: 'zod', change: 'reused' }
		],
		relationships: [
			{ id: 'rSubmit', from: 'page', to: 'add', kind: 'submits', change: 'new', contract: 'cAdd', label: 'submit note' },
			{ id: 'rAuth', from: 'add', to: 'guard', kind: 'authorizes', change: 'new' },
			{ id: 'rWrite', from: 'add', to: 'notes', kind: 'writes', enforcement: 'our-code', change: 'new', label: 'insert row' }
		],
		contracts: [
			{ id: 'cAdd', title: 'notes.add', change: 'new', clauses: { args: 'orderId, body', returns: 'noteId' } }
		],
		...overrides
	};
}

describe('sequences validation & lint', () => {
	it('accepts a valid sequence linked to relationships with zero warnings', () => {
		const m = makeModel({
			sequences: [
				{
					id: 'add-note',
					title: 'Add note',
					subtitle: 'Validated write path',
					view: 'engineering',
					steps: [
						{ id: 'm1', relationship: 'rSubmit', data: '{ orderId, body }' },
						{ id: 'm2', relationship: 'rAuth', label: 'check tenant' },
						{
							id: 'b1',
							type: 'alt',
							label: 'authorized',
							steps: [
								{ relationship: 'rWrite', data: 'row' },
								{ relationship: 'rSubmit', style: 'return', label: '201 Created', data: '{ noteId }' }
							],
							branches: [
								{
									label: 'denied',
									steps: [{ relationship: 'rSubmit', style: 'return', label: '403 Forbidden' }]
								}
							]
						},
						{ type: 'note', on: 'guard', kind: 'risk', text: 'Must verify tenant on every call.' }
					]
				}
			]
		});
		const res = check(m);
		expect(res.ok).toBe(true);
		expect(res.diagnostics).toEqual([]);
	});

	it('resolves message endpoints, inheritance, and reversed return direction', () => {
		const m = makeModel();
		const res = check(m);
		const rels = new Map((res.model!.relationships ?? []).map((r) => [r.id, r]));
		const fwd = resolveMessage({ relationship: 'rWrite', data: '{ row }' }, rels, res.profile!);
		expect(fwd).toMatchObject({
			from: 'add',
			to: 'notes',
			style: 'call',
			label: 'insert row',
			data: '{ row }',
			enforcement: 'our-code',
			change: 'new'
		});
		const ret = resolveMessage({ relationship: 'rSubmit', style: 'return', data: '{ noteId }' }, rels, res.profile!);
		expect(ret).toMatchObject({
			from: 'add',
			to: 'page',
			style: 'return',
			label: 'returns',
			contract: 'cAdd'
		});
	});

	it('warns with unlinked-sequence-message for cross-element non-return messages without a relationship', () => {
		const m = makeModel({
			sequences: [
				{
					id: 'draft',
					title: 'Draft flow',
					steps: [
						{ from: 'page', to: 'add', label: 'POST /notes', data: '{ body }' },
						{ from: 'add', to: 'add', label: 'validate schema' }, // self-call: no warning
						{ from: 'add', to: 'page', style: 'return', label: '201' } // return: no warning
					]
				}
			]
		});
		const res = check(m);
		expect(res.ok).toBe(true);
		expect(res.diagnostics).toHaveLength(1);
		expect(res.diagnostics[0]).toMatchObject({
			severity: 'warning',
			code: 'unlinked-sequence-message'
		});
	});

	it('respects profile rules.unlinkedSequenceMessage = off', () => {
		const m = makeModel({
			sequences: [
				{
					id: 'draft',
					title: 'Draft flow',
					steps: [{ from: 'page', to: 'add', label: 'POST /notes' }]
				}
			]
		});
		const res = check(m, {
			profileVersion: 0,
			id: 'custom',
			title: 'Custom',
			extends: 'default',
			rules: { unlinkedSequenceMessage: 'off' }
		});
		expect(res.ok).toBe(true);
		expect(res.diagnostics).toEqual([]);
	});

	it('reports errors for mismatched relationship endpoints, missing refs, libraries, and invalid block branches', () => {
		const m = makeModel({
			sequences: [
				{
					id: 'bad',
					title: 'Bad',
					view: 'missing-view',
					participants: ['zod', 'page', 'page'],
					steps: [
						{ id: 'dup', relationship: 'rSubmit', from: 'notes', to: 'page' },
						{ id: 'dup', label: 'orphan' },
						{ type: 'opt', label: 'maybe', steps: [{ relationship: 'rAuth' }], branches: [{ label: 'nope', steps: [{ relationship: 'rAuth' }] }] }
					]
				}
			]
		});
		const res = check(m);
		expect(res.ok).toBe(false);
		const codes = res.diagnostics.map((d) => d.code);
		expect(codes).toContain('unknown-view');
		expect(codes).toContain('library-endpoint');
		expect(codes).toContain('duplicate-id');
		expect(codes).toContain('sequence-relationship-mismatch');
		expect(codes).toContain('incomplete-sequence-message');
		expect(codes).toContain('invalid-sequence-block');
	});

	it('infers participants in order of appearance and respects explicit participants', () => {
		const m = makeModel({
			sequences: [
				{
					id: 'flow',
					title: 'Flow',
					participants: [{ element: 'page', label: 'UI Page' }],
					steps: [
						{ relationship: 'rSubmit' },
						{ relationship: 'rAuth' },
						{ relationship: 'rWrite' }
					]
				}
			]
		});
		const res = check(m);
		const ps = resolveParticipants(res.model!.sequences![0], res.model!, res.profile!);
		expect(ps.map((p) => `${p.id}:${p.label}`)).toEqual([
			'page:UI Page',
			'add:notes.add',
			'guard:Access guard',
			'notes:orderNotes'
		]);
		expect(sequenceTargetView(res.model!, res.model!.sequences![0])).toBe('engineering');
	});

	it('diffs sequences cleanly with structure/text/presentation aspects and builds a review tour', () => {
		const before = makeModel({
			sequences: [
				{
					id: 'add-note',
					title: 'Add note',
					view: 'engineering',
					steps: [{ relationship: 'rSubmit', data: '{ body }' }]
				}
			]
		});
		const after = makeModel({
			sequences: [
				{
					id: 'add-note',
					title: 'Add note (updated)',
					view: 'engineering',
					steps: [
						{ relationship: 'rSubmit', data: '{ orderId, body }' },
						{ relationship: 'rWrite' }
					]
				}
			]
		});
		const diff = diffModels(before, after);
		expect(diff.differences).toHaveLength(1);
		expect(diff.differences[0]).toMatchObject({
			kind: 'sequence',
			id: 'add-note',
			change: 'changed',
			aspects: ['structure', 'text']
		});
		const profile = check(after).profile!;
		const review = differenceModel(before, after, profile, diff);
		expect(check(review).ok).toBe(true);
		expect(review.tours![0].steps.some((s) => s.id === 'sequence:add-note')).toBe(true);
	});
});
