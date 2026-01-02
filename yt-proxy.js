
import express from 'express';
import cors from 'cors';
import { Innertube, UniversalCache } from 'youtubei.js';
import fs from 'fs';
import { Readable } from 'stream';
import { exec } from 'child_process';
import { promisify } from 'util';
import fetch from 'node-fetch';

const execAsync = promisify(exec);
const YTDLP_PATH = '/opt/homebrew/bin/yt-dlp';

const app = express();
app.use(cors());

let yt;
async function init() {
    try {
        yt = await Innertube.create({
            cache: new UniversalCache(true),
            generate_session_locally: true
        });
        console.log("[PROXY] Search Engine initialized (YouTube.js)");
    } catch (err) {
        console.error("[PROXY] Search Engine Init failed:", err);
    }
}
init();

app.get('/health', (req, res) => res.json({ status: yt ? 'healthy' : 'init' }));

app.get('/search', async (req, res) => {
    if (!yt) return res.status(503).json({ error: "Initializing..." });
    const { q } = req.query;
    try {
        const search = await yt.search(q, { type: 'video' });
        const items = search.results.filter(i => i.type === 'Video').map(v => ({
            title: v.title?.text || "Unknown",
            id: v.video_id || v.id,
            thumbnail: v.thumbnails?.[0]?.url || "",
            uploaderName: v.author?.name || "Unknown",
            durationString: v.duration?.text || "Music"
        }));
        res.json({ items });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/stream', async (req, res) => {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: "Missing video ID" });

    console.log(`[STREAM] Fetching direct URL for ${id} via yt-dlp...`);

    try {
        // Use yt-dlp to get the direct audio URL
        const { stdout, stderr } = await execAsync(`"${YTDLP_PATH}" -g -f "bestaudio" --no-playlist --no-warnings --quiet "https://www.youtube.com/watch?v=${id}"`);

        const streamUrl = stdout.trim();
        if (!streamUrl) {
            throw new Error(`yt-dlp failed to get URL: ${stderr}`);
        }

        console.log(`[STREAM] URL Resolved (Length: ${streamUrl.length}). Piping to client...`);

        // Fetch the stream from the resolved URL
        const streamResponse = await fetch(streamUrl);
        if (!streamResponse.ok) {
            throw new Error(`YouTube source returned ${streamResponse.status}`);
        }

        // Forward headers
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Accept-Ranges', 'bytes');

        const contentLength = streamResponse.headers.get('content-length');
        if (contentLength) res.setHeader('Content-Length', contentLength);

        // Pipe the stream
        streamResponse.body.pipe(res);

        res.on('finish', () => {
            console.log(`[STREAM] Completed successfully for ${id}`);
        });

    } catch (err) {
        console.error(`[STREAM FATAL] ${id}:`, err.message);
        if (!res.headersSent) {
            res.status(500).json({ error: "Streaming failed", details: err.message });
        }
    }
});

app.get('/lyrics', async (req, res) => {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: "Missing ID" });
    try {
        const info = await yt.getInfo(id);
        const captions = info.captions;
        if (!captions || !captions.caption_tracks || !captions.caption_tracks.length) {
            console.log(`[LYRICS] No captions found for ${id}`);
            return res.json([]);
        }

        // Try to find English, then fallback to first available
        const track = captions.caption_tracks.find(t => t.language_code === 'en') || captions.caption_tracks[0];
        if (!track || !track.base_url) return res.json([]);

        console.log(`[LYRICS] Fetching transcript for ${id} (${track.name.text})`);

        // Fetch from base_url with json3 format
        const transcriptResponse = await fetch(track.base_url + "&fmt=json3");
        const data = await transcriptResponse.json();

        if (!data.events) return res.json([]);

        // Map events to { start, duration, text }
        const simplified = data.events
            .filter(e => e.segs)
            .map(e => ({
                start: e.tStartMs / 1000,
                duration: e.dDurationMs / 1000,
                text: e.segs.map(s => s.utf8).join('').replace(/\n/g, ' ').trim()
            }))
            .filter(e => e.text.length > 0);

        res.json(simplified);
    } catch (err) {
        console.warn("[LYRICS] Error:", err.message);
        res.json([]);
    }
});

app.listen(3001, '0.0.0.0', () => console.log("YT Proxy (yt-dlp powered) on :3001"));
