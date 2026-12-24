# tikitoki

**Paste a TikTok, Instagram, or X link in Telegram — tap Download — get the media back.**

No watermarks to hunt for, no “open in browser” detours. Send the bot a post URL, confirm with the button, and it downloads or renders the media so you can save it, forward it, or share it elsewhere.

---

## Features

| Platform | What you can do |
|----------|------------------|
| **TikTok** | Download videos · turn photo slideshows into MP4s |
| **Instagram** | Download reels · download `/p/` photos and videos · **or** render a `/p/` slideshow as MP4 |
| **X (Twitter)** | Download the video · render a dark feed-card clip of the post · turn a GIF into a WhatsApp sticker |

Paste a link, then tap a confirm button. The job starts on that tap — if you're on cooldown, the bot tells you how long to wait and the button stays so you don't have to paste the URL again.

### TikTok
- **Videos** — full post video as an MP4
- **Photo slideshows** — stitched into one video with even timing and a short crossfade

### Instagram
- **Reels** (`/reel/`) — downloaded as MP4
- **Posts** (`/p/`) — pick what you want:
  - **Download media** — photos and videos in their original order, grouped into albums
  - **Render slideshow** — photos stitched into one MP4 with music when the post has it

Mixed photo and video carousels support downloading. Slideshow rendering is available for photo-only posts.

### X / Twitter
Paste an X link and pick what you want (no commands):

- **Download video** — raw post video as MP4
- **Render post** — feed-style card (avatar, name, text) with the video playing in the media area
- **WhatsApp sticker** — GIF or video as a silent 512×512 MP4 (non-square clips get black bars). Save it, then use WhatsApp's create-sticker-from-video. WhatsApp drops transparency there, so the bars stay black

---

## Self-hosting

Run your own instance with Docker Compose.

### Requirements
- Docker + Docker Compose
- A bot token from [@BotFather](https://t.me/botfather)
- Optional: Netscape-format cookies for better access to restricted posts
- Headless Chromium is included in the image (needed for X feed-card render)

### Quick start

1. Clone the repo.
2. Copy `.env.example` to `.env` and set `BOT_TOKEN`.
3. Start:

```bash
docker compose up -d --build
```

Pre-built images are published to [GHCR](https://github.com/camilopaezz/tikitoki/pkgs/container/tikitoki). Point compose at a tag instead of `build: .` when you want to pull rather than build locally:

| Tag | When |
|-----|------|
| `latest` | every push to `main` |
| `<sha>` | every image build (PR head SHA on pull requests) |
| `pr-<number>` | every pull request (same-repo) |

```yaml
services:
  tikitoki:
    image: ghcr.io/camilopaezz/tikitoki:pr-12
```

Suggested layout:

```
.
├── docker-compose.yml
├── .env
└── cookies/                 # optional
    ├── cookies.txt          # TikTok
    ├── instagram.txt
    └── twitter.txt
```

Example `docker-compose.yml` environment:

```yaml
services:
  tikitoki:
    build: .
    container_name: tikitoki
    restart: unless-stopped
    environment:
      - BOT_TOKEN=${BOT_TOKEN}
      - TIKTOKI_COOKIES_PATH=/app/cookies/cookies.txt
      - INSTAGRAM_COOKIES_PATH=/app/cookies/instagram.txt
      - TWITTER_COOKIES_PATH=/app/cookies/twitter.txt
      - OPERATOR_CHAT_ID=${OPERATOR_CHAT_ID:-}
      - CONCURRENCY=${CONCURRENCY:-2}
      - COOLDOWN_SECONDS=${COOLDOWN_SECONDS:-30}
      - HOURLY_CAP=${HOURLY_CAP:-60}
      - TARGET_SIZE_MB=${TARGET_SIZE_MB:-45}
      - CROSSFADE_SECONDS=${CROSSFADE_SECONDS:-0.4}
      - SILENT_SLIDE_SECONDS=${SILENT_SLIDE_SECONDS:-3}
      - SELF_CHECK_HOUR_UTC=${SELF_CHECK_HOUR_UTC:-12}
      - SELF_CHECK_TIKTOK_VIDEO_URL=${SELF_CHECK_TIKTOK_VIDEO_URL-https://vt.tiktok.com/ZSx57aSxC/}
      - SELF_CHECK_TIKTOK_SLIDESHOW_URL=${SELF_CHECK_TIKTOK_SLIDESHOW_URL-https://www.tiktok.com/@chriskuvacyt/photo/7560013468020034848}
      - SELF_CHECK_INSTAGRAM_REEL_URL=${SELF_CHECK_INSTAGRAM_REEL_URL-https://www.instagram.com/reel/DYXQG03PTPI/}
      - SELF_CHECK_X_VIDEO_URL=${SELF_CHECK_X_VIDEO_URL-https://x.com/i/status/2084391060336259405}
      - SELF_CHECK_X_RENDER_URL=${SELF_CHECK_X_RENDER_URL-https://x.com/i/status/2084391060336259405}
    init: true
    shm_size: '1gb'
    volumes:
      - ./cookies:/app/cookies:ro
```

### Cookies (optional but recommended)

Platforms often block anonymous downloads. Export Netscape `cookies.txt` from a browser (e.g. “Get cookies.txt LOCALLY”) while logged into a throwaway account:

| Platform | File | Env var |
|----------|------|---------|
| TikTok | `cookies/cookies.txt` | `TIKTOKI_COOKIES_PATH` |
| Instagram | `cookies/instagram.txt` | `INSTAGRAM_COOKIES_PATH` |
| X | `cookies/twitter.txt` | `TWITTER_COOKIES_PATH` |

Without cookies the bot still works for many public posts, but more links will fail.

### Daily self-check

Set `OPERATOR_CHAT_ID` and the bot downloads one known link per platform every day at `SELF_CHECK_HOUR_UTC` (default 12:00 UTC). If any fails, that chat gets one alert with the platform, the step and the error. Send `/selfcheck` from the operator chat to run it now; that also reports when everything passes.

The links come from the `SELF_CHECK_*_URL` variables. Replace one if its post gets deleted, or set it to an empty value to skip that check.

## Development

```bash
pnpm install   # or npm install
pnpm dev       # local bot (needs .env)
pnpm test
pnpm run test:integration
pnpm typecheck
pnpm lint
pnpm bench:render   # offline render benchmark (run in the Docker image for libx264 + Chromium)
```

Needs Node 20+, `ffmpeg`, `yt-dlp`, and Chromium/Chrome for X feed-card renders.

---

## Troubleshooting

| Message / issue | What to try |
|-----------------|-------------|
| “Couldn’t fetch that post right now” | Auth challenge — refresh platform cookies and restart |
| Mixed photos + videos cannot render a slideshow | Tap Download media to get the photos and videos |
| Large video downloads | Videos over `TARGET_SIZE_MB` (default 45 MB) are compressed to H.264/AAC, up to 720p, with a bitrate chosen to fit the full video. Smaller downloads keep their original quality. |
| Long slideshows look 720p | Automatic downscale to stay under size limits — expected |
| X render stuck on “Rendering” | Headless Chromium hung — bot now times out (~20s) and kills it. Needs `init: true` and `shm_size: "1gb"` in compose |
| X render screenshots misbehave | Renders reuse one headless Chromium (restarted on hang/crash, closed after 5 min idle). Set `TIKITOKI_CHROME_ONESHOT=1` to spawn a browser per screenshot instead |

---

## Thanks

This project relies on:

- **[yt-dlp](https://github.com/yt-dlp/yt-dlp)** — downloading video from TikTok, Instagram, and X
- **[FFmpeg](https://ffmpeg.org/)** — slideshows, feed-card composites, and encoding

Huge thanks to the maintainers and contributors of both.

---

## License

MIT
