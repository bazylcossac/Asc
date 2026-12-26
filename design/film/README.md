# The Asc film

The source of `videos/asc-demo.mp4`. It plays the real interface from `apps/desktop/ui` with a stand-in for the Rust side, frame by frame, so every run gives the same film.

- `film.js` is the timeline, counted in beats (112.5 a minute, 32 frames each).
- `cases.js` and `mock.js` hold the threads and answers. `docs.js` draws the documents, and `node shots.mjs` saves them to `shots`.
- `music.mjs` makes the music and the sounds from scratch, so there is nothing to license.

`sh build.sh` makes everything. `node render.mjs still 12,50.5` draws single moments. You need Node, ffmpeg and Playwright's Chromium (Windows path in `lib.mjs`).
