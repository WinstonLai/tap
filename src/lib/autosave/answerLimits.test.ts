import { describe, expect, it } from 'vitest';
import {
  formatByteSize,
  MAX_CANDIDATE_TOTAL_BYTES,
  MAX_CODE_BYTES,
  MAX_DIAGRAM_SCENE_BYTES,
  MAX_RICH_TEXT_JSON_BYTES,
  measureAnswerBytes,
  utf8ByteLength,
  validatePatchLimits,
} from './answerLimits';
import { createEmptyAnswer } from './answerRecovery';
import type { Answer } from '../types';

describe('answerLimits client-side size validation', () => {
  it('measures UTF-8 bytes accurately for ASCII and multi-byte characters', () => {
    expect(utf8ByteLength('hello')).toBe(5);
    expect(utf8ByteLength('你好')).toBe(6);
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(210_000)).toBe('210 KB');
    expect(formatByteSize(15_400_000)).toBe('15.4 MB');
  });

  it('rejects code exceeding 200 KB UTF-8 bytes and allows code at or below the cap', () => {
    expect(validatePatchLimits('C1', { code: 'a'.repeat(MAX_CODE_BYTES) })).toBeNull();
    const err = validatePatchLimits('C1', { code: 'a'.repeat(MAX_CODE_BYTES + 1) });
    expect(err).toContain('C1');
    expect(err).toContain('200 KB');

    // Multi-byte UTF-8 characters count by bytes, not string length
    const multiByte = '你'.repeat(70_000); // 210,000 bytes > 200,000
    expect(validatePatchLimits('C1', { code: multiByte })).toContain('200 KB');
  });

  it('rejects rich_text_json exceeding 2 MB', () => {
    const hugeDoc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(MAX_RICH_TEXT_JSON_BYTES) }] }],
    };
    const err = validatePatchLimits('A1', { rich_text_json: hugeDoc });
    expect(err).toContain('A1');
    expect(err).toContain('2.0 MB');
  });

  it('rejects diagram_scene exceeding 15 MB', () => {
    const hugeScene = {
      elements: [{ id: 'img-1', type: 'image', fileId: 'f1' }],
      files: { f1: { dataURL: `data:image/png;base64,${'A'.repeat(MAX_DIAGRAM_SCENE_BYTES)}` } },
    };
    const err = validatePatchLimits('B1', { diagram_scene: hugeScene });
    expect(err).toContain('B1');
    expect(err).toContain('15.0 MB');
  });

  it('enforces 15 MB per-candidate total across multiple questions while allowing shrinking', () => {
    const b1: Answer = {
      ...createEmptyAnswer('c1', 'a1', 'B1'),
      diagram_scene: {
        elements: [{ id: 'i1' }],
        files: { f1: { dataURL: `data:image/png;base64,${'A'.repeat(9_000_000)}` } },
      },
    };
    const b2: Answer = {
      ...createEmptyAnswer('c1', 'a1', 'B2'),
      diagram_scene: {
        elements: [{ id: 'i2' }],
        files: { f2: { dataURL: `data:image/png;base64,${'B'.repeat(7_000_000)}` } },
      },
    };

    // Adding 7 MB to B2 on top of B1's 9 MB exceeds 15 MB total
    const overErr = validatePatchLimits(
      'B2',
      { diagram_scene: b2.diagram_scene },
      { B1: b1 },
    );
    expect(overErr).toContain('total saved answers');
    expect(overErr).toContain('15.0 MB');

    // If B1 + B2 are already 16 MB, shrinking B2 from 7 MB to 6.5 MB is still allowed
    const shrinkPatch = {
      diagram_scene: {
        elements: [{ id: 'i2' }],
        files: { f2: { dataURL: `data:image/png;base64,${'B'.repeat(6_500_000)}` } },
      },
    };
    expect(measureAnswerBytes(b1) + measureAnswerBytes(b2)).toBeGreaterThan(MAX_CANDIDATE_TOTAL_BYTES);
    expect(validatePatchLimits('B2', shrinkPatch, { B1: b1, B2: b2 })).toBeNull();
  });
});
