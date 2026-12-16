# AaronTube

A YouTube player that sits inside a frame you control.

- The video fills the space it is given, in a window or full screen. Any approved content takes its place around the edges first. A YouTube Shorts link plays in a vertical frame; any other link in a 16:9 frame.
- Full screen applies to the whole frame, never to the bare video.
- The space around the video is a plain colour or content you approve: text, images and links.
- When paused, the video can be covered to hide YouTube's suggestions. The paused screen keeps a scrubber and the time.

It is one file, `index.html`, with no build step.

## Hosting

YouTube will not play on a page opened straight from a file, so serve it from a web address:

- **Vercel:** import this repository as a new project. Leave the framework preset as "Other" and the build settings empty.
- **On a computer:** run `python3 -m http.server 8000` in this folder and open `http://localhost:8000`.

## Setting it up

1. Open the page and press **Set up**. Choose a blank surround or approved content, and choose a default image, which fills the video frame until a video is chosen.
2. Press **Copy**, paste the result over `FP_CONFIG` near the top of `index.html`, and set `locked: true`.

Each video has its own address (`?v=` and the video ID, plus `&shape=vertical` for a Short), so it can be bookmarked or shared. In Safari, its Share button, then Add to Favorites or Add Bookmark, saves the video you are watching.

Opened without a video in its address, the page shows the default image, or a blank frame if there is none.

The **Queue** key (beside the link box) opens a list of up to five videos, kept only in this browser. Add the video that is open, or copy a link in YouTube and press Paste link to add it without stopping what is playing. Tap a video in the list to play it; when a queued video ends, the next one in the list starts. The × beside each one takes it off the list.

While the video is not playing, a **Paste link** key sits in its top-left corner. Copy a link in YouTube (Share, then Copy Link), tap the key, then tap Paste in Safari's bubble, and the video loads and plays. It is hidden while a video plays.

While a video loads, two walnut sliding doors cover the picture and the grille beside it; they slide apart once YouTube is ready, and after four seconds at most. The grain is drawn in code.

Once locked, viewers get no Set up button. They can scrub through the video, skip 30 seconds back or forward, change the speed, go full screen, and paste in any YouTube link. The lock hides controls; it does not stop anyone from reading the page's source.
