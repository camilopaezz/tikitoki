# Vocabulary

Shared terms used across the tikitoki codebase, docs, and conversations.
Use these exact words in code identifiers, log messages, and commit messages
so searchability stays one-to-one.

## TikTok domain

- **TikTok post** — any shareable item on TikTok. Has a unique URL and an
  `id`. Two kinds matter to us: *video posts* and *slideshow posts*.
- **Video post** — a TikTok that is already a single encoded video file.
  We download the MP4 and use *passthrough* when it fits the upload size
  target. Oversized standalone downloads use the *video transcode fallback*.
- **Slideshow post** (a.k.a. **image post**, **photo post**) — a TikTok made
  of an ordered list of images plus one background audio track. TikTok plays
  it as a timed image sequence; the platform does **not** ship a real video
  file for these. This project's reason for existing.
- **Slide** — a single image inside a slideshow, with a position (0-indexed)
  in the sequence.
- **ImagePost** — TikTok's internal metadata structure describing a
  slideshow. yt-dlp surfaces pieces of it via `--dump-json`. We do not rely
  on its per-slide fields (we use *even split* instead).
- **Background audio** — the single audio track attached to a slideshow.
  Drives the rendered video's total duration when present.
- **Burner cookies** — a `cookies.txt` (Netscape format) exported from a
  dedicated throwaway TikTok account, used to authenticate yt-dlp against
  TikTok's anti-bot. Path provided via env, gitignored. When absent, the bot
  degrades to public-only content.
- **Passthrough** — send downloaded media as-is, no rendering. Video
  passthrough is `yt-dlp -o out.mp4 <url>` then `sendVideo` when the file fits
  the upload size target. Larger standalone videos use the *video transcode
  fallback* before sending. **Image
  passthrough** downloads the photo over HTTP and `sendPhoto`.
- **Slideshow render** — the code path for slideshow posts: fetch images +
  audio, build an ffmpeg filtergraph, produce an MP4.

## Instagram domain

- **Instagram reel** — a `/reel/` or `/reels/` URL. Always a video download
  (`downloadVideo`), with the transcode fallback when oversized. Cover stills in page dumps are ignored so
  reels are not misclassified as photos.
- **Instagram carousel** — a `/p/` post with two or more photos or videos.
  Download mode sends them in order as Telegram albums; *slideshow* mode
  renders photo-only posts as an MP4.
- **Single-image post** — a `/p/` post with one photo (top-level
  `image_versions2`, no `carousel_media`). *Image passthrough* or *slideshow*
  render, chosen by the confirm button. Only `/p/` URLs use the image dump
  path.
- **Image passthrough** — download the largest image candidate via HTTP
  (Instagram Referer) and send it as a photo or album. No ffmpeg.
- **Mixed carousel** — photos and videos in one post. Download mode sends the
  original media in order. Slideshow rendering rejects video entries
  (`MixedCarouselError`) and directs the user to Download media.

## Fetch layer (yt-dlp)

- **yt-dlp** — the external CLI we shell out to for all TikTok fetching.
  Pinned version in the Docker image.
- **`--dump-json` / `-j`** — yt-dlp mode that prints the post's metadata as
  one JSON object to stdout without downloading media. We use it first to
  branch on slideshow-vs-video and to read image/audio URLs + durations.
- **Fetch** — the stage of a *job* where we run yt-dlp to pull metadata and
  download raw assets (images, audio, or a passthrough MP4). Standalone video
  downloads also complete the transcode fallback during this stage if needed.
- **Auth failure** — yt-dlp exit / stderr indicating TikTok blocked us
  (notably the "Sign in to confirm you're not a bot" string). Surfaced to the
  operator as a re-export-cookies alert, not a generic crash.

## Render layer (ffmpeg)

- **Canvas** — the output video's frame dimensions. For a slideshow, set to
  the *largest slide's* exact width x height (by pixel area), rounded up to
  even numbers. Every other slide is *contained* inside it.
- **Contain + letterbox** — fitting a slide into the canvas preserving its
  aspect ratio, filling empty space with black bars. (We chose black bars,
  not blurred-backdrop, for v1.)
- **Even split** — timing strategy: each slide displays for
  `audio_duration / slide_count`. Guarantees rendered video length equals
  audio length.
- **Silent-track fallback** — when a slideshow has no audio, each slide shows
  for a fixed default (`3s`) and we add a silent AAC track so every output is
  structurally a normal video.
- **Crossfade** — the only transition we apply: a short
  (default `0.4s`) fade between consecutive slides via ffmpeg's `xfade`
  filter. Hard cuts and TikTok-transition replication are out of scope for v1.
- **Filtergraph** — the single ffmpeg `-filter_complex` string that wires
  per-slide `scale`+`pad`, `concat`, and `xfade` into one video stream.
  Built by small, testable builder functions.
- **concat demuxer** — ffmpeg's image-sequence concatenation input. We write
  a `concat.txt` listing the slide files in the *per-job temp dir*.
- **Bitrate budget** — before encoding, compute video bitrate as
  `min(target_size / duration − audio, max_video_bitrate)` where target is
  ~45 MB (under Telegram's 50 MB upload cap) and `max_video_bitrate` is a
  quality ceiling (~4 Mbps) so short clips stay small instead of filling the
  size target (better for WhatsApp/forward re-encodes). **xrender** canvas is
  **720** wide and at most **1280** tall (WhatsApp HD video is 720p). Feed
  tokens scale from the 390 CSS-px column so chrome is not a 1080-zoom crop.
  Slideshows always run a
  **two-pass** H.264 encode. **xrender** caps video at **1.1 Mbps** (the
  *WhatsApp pass-through* limit) and always encodes two-pass with preset
  `medium`.
- **WhatsApp pass-through** — WhatsApp forwards a video byte-for-byte when
  its total bitrate is low enough (a 1.34 Mbps card arrived untouched; ~2 Mbps
  and up were re-encoded on the phone, smearing text, and without HD halved
  to ~368 px wide). xrender output targets ~1.25 Mbps total to stay under it.
- **Two-pass encode** — ffmpeg `-pass 1` then `-pass 2` at the budgeted
  bitrate. Slideshows and the video transcode fallback always use it.
  **xrender** always uses it so the average bitrate reliably stays under the
  WhatsApp pass-through limit (1-pass ABR overshot ~20% on short clips).
- **720p downscale retry** — if the budget at full resolution would drop
  below a quality floor, re-encode downscaled to 1280x720 (preserving aspect)
  to stay under the cap.
- **Video transcode fallback** — re-encode an oversized standalone video
  download to H.264/AAC before upload, preserving the full duration. Small
  downloads pass through unchanged. This uses its own bitrate budget: reserve
  5% of the size target for overhead, allocate 15% of the bitrate to audio
  bounded to 16–128 kbps, and cap video at 4 Mbps. Resolution is at most
  1280x720 or 720x1280, with further downscaling when the bitrate budget calls
  for fewer pixels at 30 fps. Verify output size and retry once at a lower
  bitrate if necessary. This policy is separate from slideshow and xrender
  encoding. Instagram carousel videos retain their existing size check.
- **`yuv420p`** — the pixel format we force, required for broad player /
  Telegram compatibility.
- **`+faststart`** — MP4 muxer flag (`-movflags +faststart`) putting the
  `moov` atom at the front so Telegram can stream/preview immediately.
- **`runFfmpeg(args)`** — our thin `child_process` wrapper that spawns
  ffmpeg with a `string[]` of args, returns a Promise, rejects on non-zero
  exit, and logs the full command + tail of stderr on failure.
- **`fluent-ffmpeg`** — explicitly *not* used; our filtergraph is too custom
  for its convenience layer.

## Job lifecycle

- **Job** — one end-to-end user request: receive URL -> fetch -> (render |
  passthrough) -> send. Identified by a `jobId` (UUID).
- **Job slot** — a unit of concurrency. Fetch and render share the same slot,
  so "concurrency 2" means at most 2 yt-dlp *or* ffmpeg processes at once.
- **Per-job temp dir** — `os.tmpdir()/tikitoki/<jobId>/` holding `images/`,
  `audio.*`, `out.mp4`, and `concat.txt`. Deleted on successful send.
- **Startup sweep** — on boot, delete any `os.tmpdir()/tikitoki/*` dir older
  than 1 hour to recover from past crashes.
- **Stage** — a labeled phase of a job shown to the user via *stage updates*:
  `Fetching`, `Rendering` (slideshow only), `Uploading`.
- **Stage update** — progress UX: send a placeholder message, edit it as
  stages change, then send the final video as a new message. Edits capped at
  <=1/sec to respect Telegram's limits.

## Concurrency & limits

- **Bounded concurrency** — at most 2 jobs running simultaneously, enforced
  via `p-queue`.
- **Per-user cooldown** — a single user may start at most 1 job per 30s. Checked on the confirm-button tap, not on URL paste. A miss answers the callback with seconds remaining and leaves the button in place.
- **Global hourly cap** — at most 60 jobs/hour across all users, to protect
  the bot's IP from TikTok bans.
- **Cloud Bot API** — Telegram's hosted API, 50 MB upload cap. What we
  target by default.
- **Local Bot API** — a self-hosted `telegram-bot-api` binary that lifts the
  upload cap to 2 GB. Explicitly *deferred*; revisit if the 720p retry bites
  too often.

## Telegram / bot surface

- **grammY** — the Telegram bot framework we use (native TypeScript, polling
  by default). Its `session` and `conversations` plugins back per-user
  cooldown state.
- **Confirm button** — after a URL paste, the bot replies with inline
  button(s) (`Download video`, and `Render post` on X). The job starts only
  when the user taps; cooldown/hourly-cap failures toast remaining time and
  keep the button so the URL does not need to be re-sent.
- **Pending choice** — in-memory token (10 min TTL) tying a pasted URL to
  those buttons. Consumed when a tap passes limits; left in place on a
  cooldown miss.
- **Placeholder message** — the "Processing…" text a job edits through
  *stages*. For a confirmed tap this is the choice message rewritten in
  place (keyboard removed).
- **Final media message** — the `sendVideo`, `sendPhoto`, or photo album
  (`sendMediaGroup`) sent as a new message when the job succeeds; the
  placeholder is then edited to done or deleted.
- **Bot token** — `BOT_TOKEN` env var. The only mandatory secret.
- **Cookies path** — `TIKTOKI_COOKIES_PATH` env var pointing at
  `cookies.txt`. Optional; when unset we run public-only.
- **Job mode** — how a job should process a URL: *passthrough* (default
  download/send), *slideshow* (Instagram images rendered as an MP4), or
  *xrender* (Twitter/X feed-card composite). Chosen by the confirm button
  (`dl` → passthrough, `ss` → slideshow, `xr` → xrender) and carried on
  `Job.mode` into the pipeline.

## X / xrender domain

- **xrender** — feature/mode that composites an X mobile **feed card** around
  a post’s primary video (ffmpeg overlay), started by the **Render post**
  confirm button.
- **Feed card** — dark-mode post chrome only (avatar, name, badge, handle,
  text, media, optional quote card). No phone bezel, status bar, or tab bar.
- **Media hole / media slot** — rectangle in the feed card where the primary
  video is overlaid by ffmpeg.
- **Quote card** — nested bordered block for a quoted post (text and/or static
  images; may hold the video in the *quote-of-video* layout).
- **Chrome metadata** — authors, texts, avatars, quote tree, layout kind from
  syndication/FxTwitter (not yt-dlp alone). Distinct from **video bytes**.
- **Chirp / TwitterChirp** — X’s UI typeface. Feed body is Regular 400, names
  are Bold 700. xrender fetches the latin woff2 subsets from `abs.twimg.com`
  into `assets/fonts/` (gitignored; hashed filenames) and inlines them as
  data URIs in chrome HTML. If the fetch fails, chrome falls back to the
  system stack so text still paints.

## Deployment

- **Docker image** — `node:20-alpine` base + `apk add ffmpeg` + a pinned
  `yt-dlp` binary. One reproducible artifact.
- **compose** — `docker-compose.yml` mounting `cookies.txt` and a `data/`
  volume, passing `BOT_TOKEN` / `TIKTOKI_COOKIES_PATH` / concurrency limits
  as env. The intended way to run the bot on a VPS.
