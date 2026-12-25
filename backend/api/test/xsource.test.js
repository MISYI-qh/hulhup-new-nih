import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xRef, xData, threadsQuote } from '../lib/xsource.js';

const tw = { user: { name: 'Budi', screen_name: 'budi', profile_image_url_https: 'https://pbs.twimg.com/profile_images/a.jpg' }, text: 'halo dunia https://t.co/abc123', created_at: '2026-01-02T03:04:05.000Z',
  mediaDetails: [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/1.jpg' }, { type: 'video', media_url_https: 'https://pbs.twimg.com/thumb/2.jpg', video_info: { variants: [
    { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/v.m3u8' }, { content_type: 'video/mp4', bitrate: 100, url: 'https://video.twimg.com/low.mp4' }, { content_type: 'video/mp4', bitrate: 900, url: 'https://video.twimg.com/high.mp4' }] } }] };

test('xRef mengenali tautan post dan tautan media', () => {
  assert.deepEqual(xRef('https://x.com/budi/status/1234567890'), { id: '1234567890', media: null });
  assert.deepEqual(xRef('https://mobile.twitter.com/budi/status/1234567890/photo/2?s=20'), { id: '1234567890', media: { type: 'photo', n: 2 } });
  assert.deepEqual(xRef('https://x.com/i/status/1234567890/video/1'), { id: '1234567890', media: { type: 'video', n: 1 } });
  assert.equal(xRef('https://x.com/budi'), null);
  assert.equal(xRef('https://contoh.com/budi/status/1234567890'), null);
});
test('tautan post menjadi kutipan berlabel X', () => {
  const d = xData(tw, { id: '1', media: null }, 'https://x.com/budi/status/1');
  assert.equal(d.quote.source, 'x'); assert.equal(d.quote.user, 'budi'); assert.equal(d.quote.text, 'halo dunia');
  assert.equal(d.video, 'https://video.twimg.com/high.mp4'); assert.deepEqual(d.quote.photos, ['https://pbs.twimg.com/media/1.jpg']);
});
test('tautan media hanya menghasilkan medianya', () => {
  assert.deepEqual(xData(tw, { id: '1', media: { type: 'photo', n: 1 } }, 'u'), { kind: 'image', url: 'https://pbs.twimg.com/media/1.jpg', host: 'x.com' });
  assert.deepEqual(xData(tw, { id: '1', media: { type: 'video', n: 1 } }, 'u'), { kind: 'video', url: 'https://video.twimg.com/high.mp4', host: 'x.com' });
  assert.equal(xData({}, { id: '1', media: null }, 'u'), null);
});
test('halaman post Threads menjadi kutipan berlabel Threads', () => {
  const m = { kind: 'page', title: 'Ani (@ani.ok) on Threads', desc: 'isi post', image: 'https://cdn/i.jpg' };
  assert.deepEqual(threadsQuote(m, 'https://www.threads.net/@ani.ok/post/Cx1').quote, { source: 'threads', name: 'Ani', user: 'ani.ok', avatar: '', text: 'isi post', photos: ['https://cdn/i.jpg'] });
  assert.equal(threadsQuote(m, 'https://www.threads.net/@ani.ok').quote, undefined);
});
