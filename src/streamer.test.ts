import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isWebmOpusFormat } from './streamer';

test('solo los itags Opus en webm se mandan sin re-codificar', () => {
    for (const id of ['249', '250', '251', '251-drc', '251-1']) assert.equal(isWebmOpusFormat(id), true, id);
    // 774 = Opus 256 kbps: directo daba micro-cortes. 18 = mp4 del video 360p, 140 = AAC; 2510 no es 251
    for (const id of ['774', '18', '140', '2510', '', undefined]) assert.equal(isWebmOpusFormat(id), false, String(id));
});
