import { describe, expect, it } from 'vitest';
import { splitNewsVideo, withNewsVideo } from '@trackt/shared';
import { youtubeEmbed, crunchyrollVideo } from '../src/sources/youtube.js';

const iframe =
  '<iframe src="https://www.youtube-nocookie.com/embed/FN42T38Ok4k?si=tracking"></iframe>';

describe('source videos', () => {
  it('only accepts YouTube embeds inside the article', () => {
    expect(youtubeEmbed(iframe)).toBe('FN42T38Ok4k');
    expect(youtubeEmbed(iframe.replace('.com/', '.com.example.org/'))).toBeUndefined();
    expect(youtubeEmbed(iframe + '<article>Other news</article>')).toBeUndefined();
  });

  it('matches Crunchyroll story blocks to the requested slug', async () => {
    const web = {
      allowed: async () => true,
      get: async () => ({
        status: 200,
        headers: new Headers(),
        text: JSON.stringify({
          story: {
            slug: 'latest/example',
            content: { body: [{ component: 'youtubeembed', youtube: iframe }] },
          },
        }),
      }),
    };
    const url = new URL('https://crunchyroll.com/news/latest/example');
    expect(await crunchyrollVideo(web, url)).toBe('FN42T38Ok4k');
    expect(await crunchyrollVideo(web, new URL('other', url))).toBeUndefined();
    expect(await crunchyrollVideo({ ...web, allowed: async () => false }, url)).toBeUndefined();
  });

  it('keeps a single portable link and leaves ordinary prose alone', () => {
    const body = withNewsVideo('Story.', 'FN42T38Ok4k');
    expect(splitNewsVideo(body)).toEqual({ body: 'Story.', videoId: 'FN42T38Ok4k' });
    expect(withNewsVideo(body, 'FN42T38Ok4k')).toBe(body);
    expect(withNewsVideo('Story.', '../bad')).toBe('Story.');
    expect(splitNewsVideo(body + ' extra').videoId).toBeUndefined();
  });
});
