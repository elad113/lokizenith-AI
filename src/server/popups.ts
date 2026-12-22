type Popup = { title: string; article: string; video: string };
type Announcement = { type: 'admin:popup'; popup?: Popup };

// Only call after checking the session's broadcast permission.
export function publishPopup(
  body: Partial<Popup> & { launch?: boolean },
  onlineIds: Iterable<string>,
  send: (id: string, message: Announcement) => void,
) {
  const message: Announcement = { type: 'admin:popup' };
  if (body.launch !== true) {
    const title = String(body.title || '').trim();
    const article = String(body.article || '').trim();
    const video = String(body.video || '').trim();
    if (!title || title.length > 120 || !article || article.length > 12000 ||
        (video && (video.length > 2048 || !URL.canParse(video) || new URL(video).protocol !== 'https:'))) {
      return { error: 'Enter a title, article and optional HTTPS video URL.' };
    }
    message.popup = { title, article, video };
  }
  let online = 0;
  for (const id of onlineIds) {
    send(id, message);
    online++;
  }
  return { ok: true, online };
}
