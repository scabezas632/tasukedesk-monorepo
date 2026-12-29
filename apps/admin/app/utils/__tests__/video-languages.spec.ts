import { describe, expect, it } from 'vitest';
import { videoLanguages } from '../video-languages';

describe('the languages a video is previewed with (ADR-0179 §6)', () => {
  const video = { id: 'v1', duration: 90, coverId: null };
  const captions = (id: string, videoId = 'v1') => ({ id, videoId, lines: 3 });
  const spanish = { language: 'es' as const, captions: captions('c-es') };

  it('are the subtitles and the sound of each one made for that very video', () => {
    expect(videoLanguages(video, spanish)).toEqual({ original: 'es', audios: [], captions: [{ language: 'es', id: 'c-es' }], reads: 'es' });
    expect(videoLanguages(video, spanish, { language: 'en', captions: captions('c-en'), audio: { id: 'a-en', videoId: 'v1' } }, 'en')).toEqual({
      original: 'es',
      audios: [{ language: 'en', id: 'a-en' }],
      captions: [{ language: 'es', id: 'c-es' }, { language: 'en', id: 'c-en' }],
      reads: 'en',
    });
  });

  it('are none of what was made for another one, nor without a video', () => {
    const english = { language: 'en' as const, captions: captions('c-old', 'v0'), audio: { id: 'a-old', videoId: 'v0' } };
    expect(videoLanguages(video, spanish, english)).toMatchObject({ audios: [], captions: [{ language: 'es', id: 'c-es' }] });
    expect(videoLanguages(null, spanish, english)).toMatchObject({ audios: [], captions: [] });
  });
});
